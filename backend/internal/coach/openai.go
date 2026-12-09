package coach

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// OpenAI is the Model backed by OpenAI's chat completions API. It uses plain
// net/http instead of an SDK: one POST and a line reader are all it needs.
type OpenAI struct {
	key    string
	URL    string // the endpoint; tests point it at a fake server
	client *http.Client

	// OnUsage, if set, gets the tokens billed for each request.
	OnUsage func(prompt, completion int)
}

// gpt-4o-mini: good answers for chat at a very low price per token.
const openAIModel = "gpt-4o-mini"

// NewOpenAI returns a client that authenticates with key (OPENAI_API_KEY).
func NewOpenAI(key string) *OpenAI {
	return &OpenAI{
		key:    key,
		URL:    "https://api.openai.com/v1/chat/completions",
		client: &http.Client{Timeout: time.Minute},
	}
}

// Stream sends the conversation and reads the reply as server-sent events:
// lines "data: {json}" with a piece of the reply each, ended by "data: [DONE]".
// A tool call arrives in fragments keyed by index: the first carries its id
// and name, the rest only more of the arguments.
func (o *OpenAI) Stream(ctx context.Context, messages []Message, tools []Tool, onDelta func(string) error) (Message, error) {
	req, err := o.request(ctx, messages, tools)
	if err != nil {
		return Message{}, err
	}
	res, err := o.client.Do(req)
	if err != nil {
		return Message{}, fmt.Errorf("openai: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		detail, _ := io.ReadAll(io.LimitReader(res.Body, 512))
		return Message{}, fmt.Errorf("openai: %s: %s", res.Status, detail)
	}

	var text strings.Builder
	var calls []ToolCall
	lines := bufio.NewScanner(res.Body)
	for lines.Scan() {
		data, ok := strings.CutPrefix(lines.Text(), "data: ")
		if !ok {
			continue // blank separator lines
		}
		if data == "[DONE]" {
			return Message{Role: "assistant", Content: text.String(), ToolCalls: calls}, nil
		}
		var chunk struct {
			Choices []struct {
				Delta struct {
					Content   string `json:"content"`
					ToolCalls []struct {
						Index int `json:"index"`
						ToolCall
					} `json:"tool_calls"`
				} `json:"delta"`
			} `json:"choices"`
			Usage *struct {
				Prompt     int `json:"prompt_tokens"`
				Completion int `json:"completion_tokens"`
			} `json:"usage"`
		}
		if err := json.Unmarshal([]byte(data), &chunk); err != nil {
			return Message{}, fmt.Errorf("openai: unreadable event: %w", err)
		}
		if chunk.Usage != nil && o.OnUsage != nil {
			o.OnUsage(chunk.Usage.Prompt, chunk.Usage.Completion)
		}
		for _, c := range chunk.Choices {
			for _, piece := range c.Delta.ToolCalls {
				if piece.Index == len(calls) {
					calls = append(calls, piece.ToolCall)
					continue
				}
				if piece.Index < 0 || piece.Index > len(calls) {
					return Message{}, fmt.Errorf("openai: tool call index %d out of order", piece.Index)
				}
				calls[piece.Index].Function.Arguments += piece.Function.Arguments
			}
			if c.Delta.Content == "" {
				continue
			}
			text.WriteString(c.Delta.Content)
			if err := onDelta(c.Delta.Content); err != nil {
				return Message{}, err
			}
		}
	}
	if err := lines.Err(); err != nil {
		return Message{}, fmt.Errorf("openai: %w", err)
	}
	return Message{}, errors.New("openai: reply was cut off before [DONE]")
}

// request builds the POST. Tools are sent only when there are some, as strict
// functions so the arguments always match their schema.
func (o *OpenAI) request(ctx context.Context, messages []Message, tools []Tool) (*http.Request, error) {
	payload := map[string]any{
		"model":                 openAIModel,
		"messages":              messages,
		"max_completion_tokens": MaxReplyTokens,
		// Low, so it stays on the user's language and the tool results; at the
		// default of 1 it sometimes answered English questions in Dutch.
		"temperature":    0.2,
		"stream":         true,
		"stream_options": map[string]any{"include_usage": true},
	}
	if len(tools) > 0 {
		fns := make([]map[string]any, len(tools))
		for i, t := range tools {
			fns[i] = map[string]any{"type": "function", "function": map[string]any{
				"name": t.Name, "description": t.Description, "parameters": t.Parameters, "strict": true,
			}}
		}
		payload["tools"] = fns
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, o.URL, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+o.key)
	req.Header.Set("Content-Type", "application/json")
	return req, nil
}
