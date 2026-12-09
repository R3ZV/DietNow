package coach_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/dietnow/backend/internal/coach"
)

// fakeOpenAI answers like the chat completions endpoint and records the request.
func fakeOpenAI(t *testing.T, status int, events ...string) (*coach.OpenAI, *map[string]any) {
	t.Helper()
	got := map[string]any{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got["auth"] = r.Header.Get("Authorization")
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Errorf("request body is not JSON: %v", err)
		}
		got["body"] = body
		w.WriteHeader(status)
		for _, e := range events {
			fmt.Fprintf(w, "data: %s\n\n", e)
		}
	}))
	t.Cleanup(srv.Close)
	m := coach.NewOpenAI("test-key")
	m.URL = srv.URL
	return m, &got
}

func event(delta map[string]any) string {
	b, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"delta": delta}}})
	return string(b)
}

func text(s string) string { return event(map[string]any{"content": s}) }

// toolPiece is one streamed fragment of a tool call; id and name come only in the first.
func toolPiece(index int, id, name, args string) string {
	call := map[string]any{"index": index, "function": map[string]any{"arguments": args}}
	if id != "" {
		call["id"], call["type"] = id, "function"
		call["function"].(map[string]any)["name"] = name
	}
	return event(map[string]any{"tool_calls": []any{call}})
}

func noText(string) error { return nil }

func TestOpenAIStreamsTheReply(t *testing.T) {
	m, got := fakeOpenAI(t, http.StatusOK, text("Hel"), text("lo"), "[DONE]")
	var pieces []string
	reply, err := m.Stream(context.Background(), []coach.Message{{Role: "user", Content: "hi"}}, nil, func(s string) error {
		pieces = append(pieces, s)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if reply.Content != "Hello" || reply.Role != "assistant" || len(pieces) != 2 || pieces[0] != "Hel" {
		t.Fatalf("reply %+v, pieces %q", reply, pieces)
	}

	body := (*got)["body"].(map[string]any)
	if (*got)["auth"] != "Bearer test-key" {
		t.Errorf("authorization header = %q", (*got)["auth"])
	}
	if body["model"] != "gpt-4o-mini" || body["stream"] != true || body["max_completion_tokens"] != float64(coach.MaxReplyTokens) {
		t.Errorf("unexpected request: %v", body)
	}
	// At the default temperature (1) the model answered English questions in
	// Dutch or Croatian about one time in four.
	if body["temperature"] != 0.2 {
		t.Errorf("temperature = %v, want 0.2", body["temperature"])
	}
	if _, sent := body["tools"]; sent {
		t.Error("no tools must be sent when none are given")
	}
	msgs := body["messages"].([]any)
	if len(msgs) != 1 || msgs[0].(map[string]any)["content"] != "hi" {
		t.Errorf("messages not forwarded: %v", msgs)
	}
}

func TestOpenAIStreamsToolCalls(t *testing.T) {
	m, got := fakeOpenAI(t, http.StatusOK,
		toolPiece(0, "call_1", "search_foods", `{"que`),
		toolPiece(0, "", "", `ry":"oats"}`),
		toolPiece(1, "call_2", "search_foods", `{"query":"milk"}`),
		"[DONE]")
	tools := []coach.Tool{{Name: "search_foods", Description: "find foods", Parameters: json.RawMessage(`{"type":"object"}`)}}
	history := []coach.Message{
		{Role: "user", Content: "breakfast?"},
		{Role: "assistant", ToolCalls: []coach.ToolCall{coach.NewToolCall("call_0", "search_foods", `{"query":"egg"}`)}},
		{Role: "tool", ToolCallID: "call_0", Content: "no foods found"},
	}

	reply, err := m.Stream(context.Background(), history, tools, noText)
	if err != nil {
		t.Fatal(err)
	}
	if len(reply.ToolCalls) != 2 {
		t.Fatalf("want 2 tool calls, got %+v", reply.ToolCalls)
	}
	first := reply.ToolCalls[0]
	if first.ID != "call_1" || first.Function.Name != "search_foods" || first.Function.Arguments != `{"query":"oats"}` {
		t.Errorf("fragments not joined: %+v", first)
	}
	if reply.ToolCalls[1].ID != "call_2" {
		t.Errorf("second call: %+v", reply.ToolCalls[1])
	}

	body := (*got)["body"].(map[string]any)
	fn := body["tools"].([]any)[0].(map[string]any)["function"].(map[string]any)
	if fn["name"] != "search_foods" || fn["strict"] != true {
		t.Errorf("tool not sent as a strict function: %v", fn)
	}
	msgs := body["messages"].([]any)
	call := msgs[1].(map[string]any)["tool_calls"].([]any)[0].(map[string]any)
	if call["id"] != "call_0" || call["type"] != "function" || call["function"].(map[string]any)["name"] != "search_foods" {
		t.Errorf("assistant tool call not sent back in OpenAI's shape: %v", call)
	}
	if msgs[2].(map[string]any)["tool_call_id"] != "call_0" {
		t.Errorf("tool result not linked to its call: %v", msgs[2])
	}
}

func TestOpenAIReportsTokenUsage(t *testing.T) {
	m, got := fakeOpenAI(t, http.StatusOK, text("ok"), `{"choices":[],"usage":{"prompt_tokens":120,"completion_tokens":7}}`, "[DONE]")
	var in, out int
	m.OnUsage = func(prompt, completion int) { in, out = prompt, completion }
	if _, err := m.Stream(context.Background(), nil, nil, noText); err != nil {
		t.Fatal(err)
	}
	if in != 120 || out != 7 {
		t.Fatalf("usage %d/%d, want 120/7", in, out)
	}
	opts, _ := (*got)["body"].(map[string]any)["stream_options"].(map[string]any)
	if opts["include_usage"] != true {
		t.Error("usage must be requested with stream_options.include_usage")
	}
}

func TestOpenAIErrorStatusFails(t *testing.T) {
	m, _ := fakeOpenAI(t, http.StatusUnauthorized)
	called := false
	_, err := m.Stream(context.Background(), nil, nil, func(string) error { called = true; return nil })
	if err == nil || called {
		t.Fatalf("expected an error and no text, got err=%v called=%v", err, called)
	}
}

func TestOpenAICutOffStreamFails(t *testing.T) {
	m, _ := fakeOpenAI(t, http.StatusOK, text("Hal"))
	if _, err := m.Stream(context.Background(), nil, nil, noText); err == nil {
		t.Fatal("a stream without [DONE] must not count as a full reply")
	}
}
