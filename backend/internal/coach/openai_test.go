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

func delta(text string) string {
	b, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"delta": map[string]any{"content": text}}}})
	return string(b)
}

func TestOpenAIStreamsTheReply(t *testing.T) {
	m, got := fakeOpenAI(t, http.StatusOK, delta("Hel"), delta("lo"), "[DONE]")
	var pieces []string
	reply, err := m.Stream(context.Background(), []coach.Message{{Role: "user", Content: "hi"}}, func(s string) error {
		pieces = append(pieces, s)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if reply != "Hello" || len(pieces) != 2 || pieces[0] != "Hel" {
		t.Fatalf("reply %q, pieces %q", reply, pieces)
	}

	body := (*got)["body"].(map[string]any)
	if (*got)["auth"] != "Bearer test-key" {
		t.Errorf("authorization header = %q", (*got)["auth"])
	}
	if body["model"] != "gpt-4o-mini" || body["stream"] != true || body["max_completion_tokens"] != float64(coach.MaxReplyTokens) {
		t.Errorf("unexpected request: %v", body)
	}
	msgs := body["messages"].([]any)
	if len(msgs) != 1 || msgs[0].(map[string]any)["content"] != "hi" {
		t.Errorf("messages not forwarded: %v", msgs)
	}
}

func TestOpenAIErrorStatusFails(t *testing.T) {
	m, _ := fakeOpenAI(t, http.StatusUnauthorized)
	called := false
	_, err := m.Stream(context.Background(), nil, func(string) error { called = true; return nil })
	if err == nil || called {
		t.Fatalf("expected an error and no text, got err=%v called=%v", err, called)
	}
}

func TestOpenAICutOffStreamFails(t *testing.T) {
	m, _ := fakeOpenAI(t, http.StatusOK, delta("Hal"))
	if _, err := m.Stream(context.Background(), nil, func(string) error { return nil }); err == nil {
		t.Fatal("a stream without [DONE] must not count as a full reply")
	}
}
