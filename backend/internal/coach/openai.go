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
// lines "data: {json}" with a piece of text each, ended by "data: [DONE]".
func (o *OpenAI) Stream(ctx context.Context, messages []Message, onDelta func(string) error) (string, error) {
	body, err := json.Marshal(map[string]any{
		"model":                 openAIModel,
		"messages":              messages,
		"max_completion_tokens": MaxReplyTokens,
		"stream":                true,
	})
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, o.URL, bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+o.key)
	req.Header.Set("Content-Type", "application/json")

	res, err := o.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("openai: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		detail, _ := io.ReadAll(io.LimitReader(res.Body, 512))
		return "", fmt.Errorf("openai: %s: %s", res.Status, detail)
	}

	var reply strings.Builder
	lines := bufio.NewScanner(res.Body)
	for lines.Scan() {
		data, ok := strings.CutPrefix(lines.Text(), "data: ")
		if !ok {
			continue // blank separator lines
		}
		if data == "[DONE]" {
			return reply.String(), nil
		}
		var chunk struct {
			Choices []struct {
				Delta struct {
					Content string `json:"content"`
				} `json:"delta"`
			} `json:"choices"`
		}
		if err := json.Unmarshal([]byte(data), &chunk); err != nil {
			return "", fmt.Errorf("openai: unreadable event: %w", err)
		}
		for _, c := range chunk.Choices {
			if c.Delta.Content == "" {
				continue
			}
			reply.WriteString(c.Delta.Content)
			if err := onDelta(c.Delta.Content); err != nil {
				return "", err
			}
		}
	}
	if err := lines.Err(); err != nil {
		return "", fmt.Errorf("openai: %w", err)
	}
	return "", errors.New("openai: reply was cut off before [DONE]")
}
