package httpapi

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/dietnow/backend/internal/auth"
	"github.com/dietnow/backend/internal/coach"
	"github.com/dietnow/backend/internal/models"
)

// How many stored messages the chat screen loads. The model sees fewer
// (coach.HistoryLimit) to save tokens.
const chatPageSize = 100

// GET /api/coach/messages — the caller's conversation, oldest first (US-14).
func (s *server) listCoachMessages(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())
	msgs, err := s.chats.Recent(r.Context(), user.ID, chatPageSize)
	if err != nil {
		s.internalError(w, "list coach messages", err)
		return
	}
	if msgs == nil {
		msgs = []models.ChatMessage{}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"messages": msgs})
}

// POST /api/coach/messages {"message": "..."} — asks the Coach and streams
// the answer back as plain text while the model writes it (US-14).
//
// Errors before the first word are normal JSON errors. The exchange is saved
// only once the full answer has arrived, so a failed or cut-off answer leaves
// nothing behind.
func (s *server) askCoach(w http.ResponseWriter, r *http.Request) {
	if s.coach == nil {
		WriteError(w, http.StatusServiceUnavailable, "coach_unavailable", "the Coach is not configured")
		return
	}
	ctx := r.Context()
	user, _ := auth.UserFrom(ctx)
	var in struct {
		Message string `json:"message"`
	}
	if !decodeJSON(w, r, &in) {
		return
	}
	question := strings.TrimSpace(in.Message)
	if n := utf8.RuneCountInString(question); n == 0 || n > coach.MaxMessageChars {
		WriteValidationError(w, map[string]string{"message": fmt.Sprintf("must be 1-%d characters", coach.MaxMessageChars)})
		return
	}

	asked, err := s.chats.CountQuestionsSince(ctx, user.ID, time.Now().Add(-24*time.Hour))
	if err != nil {
		s.internalError(w, "count coach questions", err)
		return
	}
	if asked >= coach.DailyLimit {
		WriteError(w, http.StatusTooManyRequests, "coach_limit", fmt.Sprintf("the Coach answers %d questions per 24 hours", coach.DailyLimit))
		return
	}

	day, err := s.loadSummary(ctx, user, "")
	if err != nil {
		s.internalError(w, "coach day summary", err)
		return
	}
	history, err := s.chats.Recent(ctx, user.ID, coach.HistoryLimit)
	if err != nil {
		s.internalError(w, "coach history", err)
		return
	}
	msgs := make([]coach.Message, 0, len(history)+2)
	msgs = append(msgs, coach.Message{Role: "system", Content: coach.SystemPrompt + "\n" + dayContext(day)})
	for _, m := range history {
		msgs = append(msgs, coach.Message{Role: m.Role, Content: m.Content})
	}
	msgs = append(msgs, coach.Message{Role: "user", Content: question})

	// An answer can outlast the server's 30 s write timeout; extend it for
	// this request only.
	rc := http.NewResponseController(w)
	if err := rc.SetWriteDeadline(time.Now().Add(2 * time.Minute)); err != nil {
		s.internalError(w, "extend write deadline", err)
		return
	}
	started := false
	reply, err := s.coach.Stream(ctx, msgs, nil, func(text string) error {
		if !started {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			w.Header().Set("Cache-Control", "no-store")
			w.WriteHeader(http.StatusOK)
			started = true
		}
		if _, err := io.WriteString(w, text); err != nil {
			return err
		}
		return rc.Flush()
	})
	if err == nil && !started {
		err = errors.New("empty reply")
	}
	if err != nil {
		s.log.Warn("coach reply failed", "err", err, "started", started)
		if !started {
			WriteError(w, http.StatusBadGateway, "coach_failed", "the Coach could not answer, try again")
		}
		return
	}
	if err := s.chats.SaveExchange(ctx, user.ID, question, reply.Content); err != nil {
		s.log.Error("save coach exchange", "err", err) // the answer was already delivered
	}
}

// dayContext describes the user's day in one short line for the model:
// the same facts as the dashboard JSON for a fraction of the tokens.
func dayContext(d dailySummary) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Today is %s. ", d.Date)
	if r := d.Remaining; r != nil {
		fmt.Fprintf(&b, "Remaining today (negative = over target): %.0f kcal, protein %.0f g, carbs %.0f g, fat %.0f g. ",
			r.CaloriesKcal, r.ProteinG, r.CarbsG, r.FatG)
	} else {
		b.WriteString("No calorie targets set yet. ")
	}
	// Naming the meal costs a few tokens and stops the model from taking
	// lunch's food for tonight's ingredients.
	var meals []string
	for _, m := range d.Meals {
		var foods []string
		for _, e := range m.Entries {
			foods = append(foods, fmt.Sprintf("%s %.0f g", e.FoodName, e.PortionGrams))
		}
		if len(foods) > 0 {
			meals = append(meals, fmt.Sprintf("%s: %s", m.MealType, strings.Join(foods, ", ")))
		}
	}
	if len(meals) == 0 {
		b.WriteString("Nothing logged yet.")
	} else {
		b.WriteString("Eaten: " + strings.Join(meals, "; ") + ".")
	}
	return b.String()
}
