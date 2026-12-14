package coach

import (
	"context"
	"strings"
)

// MaxRounds caps the model calls for one question. Each tool round re-sends
// the whole conversation, so this also caps its token cost. A recipe usually
// takes three; the rest leaves room for a search that has to be retried.
const MaxRounds = 6

// LastRoundNote is added before the last round, which offers no tools.
const LastRoundNote = "No more tool calls are possible. Answer the user now in plain text with what you have; do not write a tool call."

// Run is the agent loop (the "harness"). It streams the model's reply; while
// the model asks for tools, it runs each one with exec, appends the results
// and asks again. The last round offers no tools, so the model must answer;
// it is told so, or it may write a tool call out as text.
// It returns all text the model wrote, exactly as streamed to onDelta.
//
// exec never fails: a bad call returns an error message as its result, so
// the model can read it and correct itself. A model call that fails before
// any text is tried once more.
func Run(ctx context.Context, m Model, msgs []Message, tools []Tool, exec func(context.Context, ToolCall) string, onDelta func(string) error) (string, error) {
	var text strings.Builder
	for round := 1; ; round++ {
		if round == MaxRounds {
			tools = nil
			msgs = append(msgs, Message{Role: "system", Content: LastRoundNote})
		}
		streamed := false
		reply, err := m.Stream(ctx, msgs, tools, func(s string) error { streamed = true; return onDelta(s) })
		if err != nil && !streamed && ctx.Err() == nil {
			// Models now and then garble a tool call (Groq rejects it); asked
			// again they get it right. Only before any text, or it would repeat.
			reply, err = m.Stream(ctx, msgs, tools, onDelta)
		}
		if err != nil {
			return "", err
		}
		text.WriteString(reply.Content)
		if len(reply.ToolCalls) == 0 {
			return text.String(), nil
		}
		msgs = append(msgs, reply)
		for _, call := range reply.ToolCalls {
			msgs = append(msgs, Message{Role: "tool", ToolCallID: call.ID, Content: exec(ctx, call)})
		}
	}
}
