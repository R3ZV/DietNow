// Package coach talks to the language model behind the Coach chat (US-14).
//
// Token budget. Groq's free tier allows a limited number of tokens per minute
// and per day, in and out, so the conversation sent to the model is kept
// small on purpose:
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
//   - Tools (US-16) are offered on every question, and each tool round
//     re-sends the conversation. Run stops after MaxRounds; search results are
//     short lines, at most 8 foods; earlier recipe cards go back to the model
//     as one-line notes, not as JSON. A recipe question takes about three
//     rounds, around 3,000 prompt tokens in all.
//   - Fridge recipes (US-17) add one onHand list to show_recipe; the server
//     checks it against the question.
//   - Groq.OnUsage reports the tokens of every request; the API logs them,
//     so the use of Groq's free daily token allowance can be checked.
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
The user's day is below. Keep a meal or snack within 20% of the size it gives, never above what is left, and favor the macros still missing.
Reply in the language of the user's latest message; if unsure, English. Plain text, no markdown. Be brief: at most 120 words.
To suggest a meal or recipe (also when the user only lists foods they have), call the tools first, writing no text: look up each food with its own search_foods call (in English, all at once), then call show_recipe once with grams for each food. Use only results that are truly the food the dish needs, in their plain everyday form (not flour, puffed, dried, juice or rind unless the dish needs it); if one is not found, change the dish, never put another food in its place. Steps may also use water, salt, herbs and spices.
When the user lists foods they have: use only those, plus salt, spices, oil, water or vinegar if needed; use every one unless it does not suit the meal, then say which you left out. Pass them to show_recipe as onHand, in the user's own words. If they ask for a recipe from their fridge but list no foods, ask what they have and call no tool. If what they have cannot make the meal, call no tool and name one to three foods to add.
When longevity gaps are listed below, build the recipe around foods that close them and say which gap it closes. Quote only the longevity score show_recipe returns; never invent a score.
The app shows the recipe as a card with ingredients, steps and exact nutrition, so do not repeat them. Write your reply only after show_recipe: one or two sentences on why it fits, with its kcal and protein.
For medical conditions, recommend a professional.`

// Message is one turn of the conversation, in the OpenAI format Groq uses.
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
