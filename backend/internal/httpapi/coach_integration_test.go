package httpapi_test

// Coach chat (US-14, #74) against a fake model: no network, no key, nothing billed.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/dietnow/backend/internal/coach"
	"github.com/dietnow/backend/internal/httpapi"
	"github.com/dietnow/backend/internal/models"
)

// fakeModel replies with a fixed text, word by word, and records every
// conversation it was sent.
type fakeModel struct {
	reply string
	err   error
	calls [][]coach.Message
}

func (f *fakeModel) Stream(_ context.Context, msgs []coach.Message, _ []coach.Tool, onDelta func(string) error) (coach.Message, error) {
	f.calls = append(f.calls, msgs)
	if f.err != nil {
		return coach.Message{}, f.err
	}
	for _, word := range strings.SplitAfter(f.reply, " ") {
		if err := onDelta(word); err != nil {
			return coach.Message{}, err
		}
	}
	return coach.Message{Role: "assistant", Content: f.reply}, nil
}

func withCoach(m coach.Model) func(*httpapi.Deps) {
	return func(d *httpapi.Deps) { d.Coach = m }
}

// ask posts a question and returns the status and the raw streamed body.
func (c *client) ask(message string) (int, string) {
	c.e.t.Helper()
	b, _ := json.Marshal(map[string]string{"message": message})
	res, err := c.http.Post(c.e.srv.URL+"/api/coach/messages", "application/json", bytes.NewReader(b))
	if err != nil {
		c.e.t.Fatal(err)
	}
	defer res.Body.Close()
	text, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(text)
}

func (c *client) history() []any {
	c.e.t.Helper()
	res, body := c.do("GET", "/api/coach/messages", nil)
	expectStatus(c.e.t, res, http.StatusOK, body)
	return body["messages"].([]any)
}

// seedChat stores n alternating messages for a user, oldest first.
func (e *env) seedChat(userID uint, n int) {
	e.t.Helper()
	for i := 0; i < n; i++ {
		role := "user"
		if i%2 == 1 {
			role = "assistant"
		}
		msg := models.ChatMessage{UserID: userID, Role: role, Content: fmt.Sprintf("old %d", i)}
		if err := e.db.Create(&msg).Error; err != nil {
			e.t.Fatal(err)
		}
	}
}

func TestCoachIsOffWithoutAKey(t *testing.T) {
	e := setup(t)
	c := e.newClient()
	c.register(e.uniqueEmail("coach-off"))
	if status, _ := c.ask("hi"); status != http.StatusServiceUnavailable {
		t.Fatalf("status %d, want 503 when OPENAI_API_KEY is not set", status)
	}
}

func TestCoachConversation(t *testing.T) {
	model := &fakeModel{reply: "Try grilled chicken with rice."}
	e := setup(t, withCoach(model))
	alice, bob := e.newClient(), e.newClient()
	if status, _ := alice.ask("hi"); status != http.StatusUnauthorized {
		t.Fatalf("status %d, want 401 without a session", status)
	}
	alice.register(e.uniqueEmail("coach-a"))
	bob.register(e.uniqueEmail("coach-b"))

	res, body := alice.do("PUT", "/api/profile", validProfile())
	expectStatus(t, res, http.StatusOK, body)
	res, body = alice.do("GET", "/api/daily-summary", nil)
	expectStatus(t, res, http.StatusOK, body)
	today := body["date"].(string)
	alice.logMeal(today, "breakfast", alice.catalogFood("Rolled Oats")["id"], 80)
	left := num(alice.summary(today), "remaining", "caloriesKcal")

	for _, bad := range []string{"", "   ", strings.Repeat("a", coach.MaxMessageChars+1)} {
		if status, _ := alice.ask(bad); status != http.StatusBadRequest {
			t.Errorf("message of %d chars: status %d, want 400", len(bad), status)
		}
	}
	if len(model.calls) != 0 {
		t.Fatal("invalid messages must not reach the model")
	}

	status, text := alice.ask("What should I eat tonight?")
	if status != http.StatusOK || text != model.reply {
		t.Fatalf("status %d, text %q", status, text)
	}
	sent := model.calls[0]
	system := sent[0]
	if system.Role != "system" || !strings.HasPrefix(system.Content, coach.SystemPrompt) {
		t.Fatalf("first message must be the system prompt: %+v", system)
	}
	for _, fact := range []string{today, fmt.Sprintf("%.0f kcal", left), "breakfast: Rolled Oats 80 g"} {
		if !strings.Contains(system.Content, fact) {
			t.Errorf("day context %q is missing %q", system.Content, fact)
		}
	}
	if last := sent[len(sent)-1]; last.Role != "user" || last.Content != "What should I eat tonight?" {
		t.Errorf("last message must be the question: %+v", last)
	}

	alice.ask("And for dessert?")
	if second := model.calls[1]; len(second) != 4 || second[1].Content != "What should I eat tonight?" || second[2].Content != model.reply {
		t.Fatalf("the earlier exchange must be sent as history: %+v", second)
	}

	got := alice.history()
	if len(got) != 4 || got[0].(map[string]any)["role"] != "user" || got[3].(map[string]any)["content"] != model.reply {
		t.Fatalf("history: %v", got)
	}
	if len(bob.history()) != 0 {
		t.Fatal("bob must not see alice's conversation")
	}
}

func TestCoachSendsOnlyRecentHistory(t *testing.T) {
	model := &fakeModel{reply: "ok"}
	e := setup(t, withCoach(model))
	c := e.newClient()
	id := c.register(e.uniqueEmail("coach-cap"))
	e.seedChat(id, 30)

	c.ask("new question")
	sent := model.calls[0]
	if len(sent) != 1+coach.HistoryLimit+1 {
		t.Fatalf("sent %d messages, want system + %d history + question", len(sent), coach.HistoryLimit)
	}
	if sent[1].Content != "old 20" || sent[coach.HistoryLimit].Content != "old 29" {
		t.Fatalf("history must be the most recent messages, oldest first: %+v", sent[1:])
	}
}

func TestCoachDailyLimit(t *testing.T) {
	model := &fakeModel{reply: "ok"}
	e := setup(t, withCoach(model))
	c := e.newClient()
	id := c.register(e.uniqueEmail("coach-limit"))
	e.seedChat(id, 2*coach.DailyLimit) // DailyLimit questions, each with its answer

	if status, _ := c.ask("one more"); status != http.StatusTooManyRequests {
		t.Fatalf("status %d, want 429 after %d questions", status, coach.DailyLimit)
	}
	if len(model.calls) != 0 {
		t.Fatal("a refused question must not reach the model")
	}
}

func TestCoachModelFailureSavesNothing(t *testing.T) {
	e := setup(t, withCoach(&fakeModel{err: errors.New("openai down")}))
	c := e.newClient()
	c.register(e.uniqueEmail("coach-fail"))

	if status, _ := c.ask("hi"); status != http.StatusBadGateway {
		t.Fatalf("status %d, want 502", status)
	}
	if len(c.history()) != 0 {
		t.Fatal("a failed exchange must not be saved")
	}
}
