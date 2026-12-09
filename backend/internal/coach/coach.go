// Package coach talks to the language model behind the Coach chat (US-14).
//
// Token budget. Every request is billed per token, in and out, so the
// conversation sent to the model is kept small on purpose:
//
//   - SystemPrompt is short and in English (fewer tokens than Romanian); the
//     model is told to reply in the language of the latest message (a vague
//     "user's language" made it pick Dutch or Polish when the day was empty).
//   - The user's day goes in as one line of text (see httpapi.dayContext), not
//     as JSON: same facts, a fraction of the tokens.
//   - Only the last HistoryLimit messages are re-sent. Older ones stay in the
//     database for the chat screen, but the model no longer sees them.
//   - A user message is capped at MaxMessageChars and a reply at
//     MaxReplyTokens, so one exchange costs at most a few thousand tokens.
//   - DailyLimit caps how many questions one user can ask per day.
//
// OpenAI caches prompts automatically only from 1024 tokens up; ours stay
// below that, so no caching setup is needed.
package coach

import (
	"context"
	"encoding/json"
)

// Limits of one conversation. See the package comment for why.
const (
	HistoryLimit    = 10
	MaxMessageChars = 1000
	MaxReplyTokens  = 400
	DailyLimit      = 50
)

// SystemPrompt tells the model who it is and how to answer. The day's numbers
// are appended after it on every request.
const SystemPrompt = `You are DietNow Coach, a nutrition assistant.
The user's day is below. Size each suggestion to the remaining calories and macros: a main meal takes a fair share of what is left (most of it at dinner). End with the meal's total kcal and protein.
Reply in the language of the user's latest message; if unsure, English. Plain text, no markdown.
Be brief: at most 120 words, unless asked for a recipe. A recipe lists ingredients with grams, short steps, and estimated kcal, protein, carbs and fat.
For medical conditions, recommend a professional.`

// Message is one turn of the conversation, in the shape OpenAI expects.
type Message struct {
	Role       string     `json:"role"` // "system", "user", "assistant" or "tool"
	Content    string     `json:"content,omitempty"`
	ToolCalls  []ToolCall `json:"tool_calls,omitempty"`   // assistant asks to run tools
	ToolCallID string     `json:"tool_call_id,omitempty"` // tool answers that call
}

// Tool is a function the model may ask the server to run. Parameters is its
// JSON Schema.
type Tool struct {
	Name, Description string
	Parameters        json.RawMessage
}

// ToolCall is the model asking to run one tool with JSON arguments.
type ToolCall struct {
	ID       string       `json:"id"`
	Type     string       `json:"type"` // always "function"
	Function FunctionCall `json:"function"`
}

// FunctionCall names the tool and carries its arguments as a JSON string.
type FunctionCall struct {
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

// NewToolCall builds a ToolCall with the fixed "function" type filled in.
func NewToolCall(id, name, args string) ToolCall {
	return ToolCall{ID: id, Type: "function", Function: FunctionCall{Name: name, Arguments: args}}
}

// Model streams one reply to a conversation: onDelta gets each piece of text as
// it arrives, and the whole assistant message (text or tool calls) is returned
// at the end. Tests use a fake.
type Model interface {
	Stream(ctx context.Context, messages []Message, tools []Tool, onDelta func(string) error) (Message, error)
}
