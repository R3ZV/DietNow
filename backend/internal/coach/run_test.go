package coach_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/dietnow/backend/internal/coach"
)

// scripted replies with the next message of its script and records each request.
type scripted struct {
	script []coach.Message
	sent   [][]coach.Message
	tools  [][]coach.Tool
	err    error
}

func (s *scripted) Stream(_ context.Context, msgs []coach.Message, tools []coach.Tool, onDelta func(string) error) (coach.Message, error) {
	s.sent = append(s.sent, append([]coach.Message(nil), msgs...))
	s.tools = append(s.tools, tools)
	if s.err != nil {
		return coach.Message{}, s.err
	}
	reply := s.script[0]
	if len(s.script) > 1 {
		s.script = s.script[1:]
	}
	if len(tools) == 0 && len(reply.ToolCalls) > 0 {
		reply = coach.Message{Role: "assistant", Content: "answer without tools"}
	}
	if reply.Content != "" {
		if err := onDelta(reply.Content); err != nil {
			return coach.Message{}, err
		}
	}
	return reply, nil
}

var searchTool = []coach.Tool{{Name: "search_foods"}}

func wantsSearch(id string) coach.Message {
	return coach.Message{Role: "assistant", ToolCalls: []coach.ToolCall{coach.NewToolCall(id, "search_foods", `{"query":"oats"}`)}}
}

func say(s string) coach.Message { return coach.Message{Role: "assistant", Content: s} }

func question() []coach.Message { return []coach.Message{{Role: "user", Content: "breakfast?"}} }

func TestRunAnswersWithoutTools(t *testing.T) {
	m := &scripted{script: []coach.Message{say("Eat oats.")}}
	var streamed strings.Builder
	got, err := coach.Run(context.Background(), m, question(), searchTool,
		func(context.Context, coach.ToolCall) string { t.Fatal("no tool was asked for"); return "" },
		func(s string) error { streamed.WriteString(s); return nil })
	if err != nil {
		t.Fatal(err)
	}
	if got != "Eat oats." || streamed.String() != got || len(m.sent) != 1 || len(m.tools[0]) != 1 {
		t.Fatalf("got %q, streamed %q, %d requests", got, streamed.String(), len(m.sent))
	}
}

func TestRunSendsToolResultsBack(t *testing.T) {
	checking := wantsSearch("call_1")
	checking.Content = "Let me check. " // text and a tool call in one reply
	m := &scripted{script: []coach.Message{checking, say("Oats, 80 g.")}}
	var ran []coach.ToolCall
	var streamed strings.Builder
	got, err := coach.Run(context.Background(), m, question(), searchTool,
		func(_ context.Context, c coach.ToolCall) string { ran = append(ran, c); return "id 7: Rolled Oats" },
		func(s string) error { streamed.WriteString(s); return nil })
	if err != nil {
		t.Fatal(err)
	}
	if len(ran) != 1 || ran[0].ID != "call_1" {
		t.Fatalf("tool calls run: %+v", ran)
	}
	if got != "Let me check. Oats, 80 g." || streamed.String() != got {
		t.Fatalf("got %q, streamed %q: the answer is all text, as streamed", got, streamed.String())
	}
	second := m.sent[1]
	if len(second) != 3 || len(second[1].ToolCalls) != 1 || second[2].Role != "tool" ||
		second[2].ToolCallID != "call_1" || second[2].Content != "id 7: Rolled Oats" {
		t.Fatalf("second request must carry the call and its result: %+v", second)
	}
}

func TestRunStopsAfterMaxRounds(t *testing.T) {
	m := &scripted{script: []coach.Message{wantsSearch("call_n")}} // always asks for a tool
	got, err := coach.Run(context.Background(), m, question(), searchTool,
		func(context.Context, coach.ToolCall) string { return "nothing" }, func(string) error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	if len(m.sent) != coach.MaxRounds || got != "answer without tools" {
		t.Fatalf("%d requests, got %q", len(m.sent), got)
	}
	if m.tools[coach.MaxRounds-1] != nil {
		t.Fatal("the last round must offer no tools, so the model has to answer")
	}
	last := m.sent[coach.MaxRounds-1]
	if note := last[len(last)-1]; note.Role != "system" || note.Content != coach.LastRoundNote {
		t.Fatalf("the last round must tell the model to answer in text: %+v", note)
	}
}

func TestRunReturnsModelErrors(t *testing.T) {
	down := errors.New("groq down")
	_, err := coach.Run(context.Background(), &scripted{err: down}, question(), searchTool,
		func(context.Context, coach.ToolCall) string { return "" }, func(string) error { return nil })
	if !errors.Is(err, down) {
		t.Fatalf("err = %v", err)
	}
}

// modelFunc is a Model made of one function, for failure cases.
type modelFunc func(onDelta func(string) error) (coach.Message, error)

func (f modelFunc) Stream(_ context.Context, _ []coach.Message, _ []coach.Tool, onDelta func(string) error) (coach.Message, error) {
	return f(onDelta)
}

// Groq rejects a garbled tool call now and then; asked again, the model gets it right.
func TestRunRetriesAFailedCallOnce(t *testing.T) {
	calls := 0
	m := modelFunc(func(onDelta func(string) error) (coach.Message, error) {
		if calls++; calls == 1 {
			return coach.Message{}, errors.New("Failed to call a function")
		}
		return say("Eat oats."), onDelta("Eat oats.")
	})
	got, err := coach.Run(context.Background(), m, question(), searchTool,
		func(context.Context, coach.ToolCall) string { return "" }, func(string) error { return nil })
	if err != nil || got != "Eat oats." || calls != 2 {
		t.Fatalf("got %q, err %v after %d calls", got, err, calls)
	}
}

func TestRunDoesNotRetryAfterText(t *testing.T) {
	calls := 0
	m := modelFunc(func(onDelta func(string) error) (coach.Message, error) {
		calls++
		_ = onDelta("Eat ")
		return coach.Message{}, errors.New("connection lost")
	})
	var streamed strings.Builder
	_, err := coach.Run(context.Background(), m, question(), searchTool,
		func(context.Context, coach.ToolCall) string { return "" }, func(s string) error { streamed.WriteString(s); return nil })
	if err == nil || calls != 1 || streamed.String() != "Eat " {
		t.Fatalf("err %v after %d calls, streamed %q: a retry would repeat the text", err, calls, streamed.String())
	}
}
