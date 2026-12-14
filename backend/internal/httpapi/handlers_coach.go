package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/dietnow/backend/internal/auth"
	"github.com/dietnow/backend/internal/coach"
	"github.com/dietnow/backend/internal/models"
	"github.com/dietnow/backend/internal/nutrition"
	"github.com/dietnow/backend/internal/repository"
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

// DELETE /api/coach/messages — New chat: the conversation so far leaves the
// chat and the model's memory (US-14). Saved recipes stay in Favorites.
func (s *server) newCoachChat(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())
	if err := s.chats.HideAll(r.Context(), user.ID); err != nil {
		s.internalError(w, "new coach chat", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// POST /api/coach/messages {"message": "..."} — asks the Coach (US-14, US-16)
// and streams the answer as server-sent events, each a name and one JSON line:
//
//	text   {"text": "..."}   a piece of the answer, as the model writes it
//	tool   {step}            a tool call started, or (done) its result is in
//	done   {message}         the saved answer, with its id and recipe card
//	error  {"error": "..."}  the answer failed after it started; nothing was saved
//
// Errors before the first event are normal JSON errors. The exchange is saved
// only once the full answer has arrived, so a failed answer leaves nothing.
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
	system := coach.SystemPrompt + "\n" + dayContext(day)
	if day.dietPreference == "vegetarian" {
		system += "\nThe user is vegetarian. All food and recipe recommendations must exclude meat and fish."
	}
	msgs := make([]coach.Message, 1, len(history)+2) // [0] is the system message, set below
	var cards []string
	for _, m := range history {
		var card *models.Recipe // stays nil for answers without a card (no column or JSON null)
		if json.Unmarshal(m.Recipe, &card) == nil && card != nil {
			cards = append(cards, recipeNote(*card))
		}
		msgs = append(msgs, coach.Message{Role: m.Role, Content: m.Content})
	}
	if len(cards) > 0 {
		// Here, not appended to the answers: the model copies notes it finds in its own past text.
		system += "\nRecipe cards shown earlier, oldest first: " + strings.Join(cards, "; ") + "."
	}
	msgs[0] = coach.Message{Role: "system", Content: system}
	msgs = append(msgs, coach.Message{Role: "user", Content: question})

	// An answer can outlast the server's 30 s write timeout; extend it for
	// this request only.
	rc := http.NewResponseController(w)
	if err := rc.SetWriteDeadline(time.Now().Add(2 * time.Minute)); err != nil {
		s.internalError(w, "extend write deadline", err)
		return
	}
	started := false
	send := func(event string, data any) error {
		if !started {
			w.Header().Set("Content-Type", "text/event-stream")
			w.Header().Set("Cache-Control", "no-store")
			w.WriteHeader(http.StatusOK)
			started = true
		}
		b, err := json.Marshal(data)
		if err != nil {
			return err
		}
		if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, b); err != nil {
			return err
		}
		return rc.Flush()
	}

	// A step that cannot be sent is dropped: a gone client fails the next text.
	turn := &coachTurn{s: s, userID: user.ID, question: question, onStep: func(st step) { _ = send("tool", st) }}
	if day.dietPreference == "vegetarian" {
		turn.foodFilter.Tags = []repository.DietTag{repository.TagVegetarian}
	}
	if day.Remaining != nil {
		turn.kcalTarget, turn.kcalLeft = day.Targets.CaloriesKcal, day.Remaining.CaloriesKcal
	}
	text, err := coach.Run(ctx, s.coach, msgs, coachTools, turn.run, func(piece string) error {
		return send("text", map[string]string{"text": piece})
	})
	if err == nil && strings.TrimSpace(text) == "" && turn.recipe == nil {
		err = errors.New("empty reply")
	}
	var saved models.ChatMessage
	if err == nil {
		var recipe []byte
		if turn.recipe != nil {
			recipe, _ = json.Marshal(turn.recipe) // plain struct, cannot fail
		}
		saved, err = s.chats.SaveExchange(ctx, user.ID, question, text, recipe)
	}
	if err != nil {
		s.log.Warn("coach reply failed", "err", err, "started", started)
		if !started {
			WriteError(w, http.StatusBadGateway, "coach_failed", "the Coach could not answer, try again")
		} else {
			_ = send("error", map[string]string{"error": "the Coach could not finish, try again"})
		}
		return
	}
	_ = send("done", saved)
}

// recipeMessage loads the caller's answer named in the path, if it has a
// recipe card; otherwise it writes 404.
func (s *server) recipeMessage(w http.ResponseWriter, r *http.Request) (models.ChatMessage, bool) {
	user, _ := auth.UserFrom(r.Context())
	id, err := strconv.ParseUint(r.PathValue("id"), 10, 64)
	if err != nil {
		WriteError(w, http.StatusNotFound, "not_found", "recipe not found")
		return models.ChatMessage{}, false
	}
	msg, err := s.chats.WithRecipe(r.Context(), user.ID, uint(id))
	if errors.Is(err, repository.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "not_found", "recipe not found")
		return msg, false
	}
	if err != nil {
		s.internalError(w, "load recipe", err)
		return msg, false
	}
	return msg, true
}

// POST /api/coach/messages/{id}/log — "Add to today": logs every food of the
// recipe card into today's meal of its type, in one INSERT (US-16).
func (s *server) logCoachRecipe(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	user, _ := auth.UserFrom(ctx)
	msg, ok := s.recipeMessage(w, r)
	if !ok {
		return
	}
	var recipe models.Recipe
	if err := json.Unmarshal(msg.Recipe, &recipe); err != nil {
		s.internalError(w, "read recipe", err)
		return
	}
	// The dashboard's own "today" (profile time zone), so the entries show up there.
	day, err := s.loadSummary(ctx, user, "")
	if err != nil {
		s.internalError(w, "coach log day", err)
		return
	}
	entries := make([]models.MealEntry, len(recipe.Ingredients))
	for i, item := range recipe.Ingredients {
		food, err := s.foods.GetVisible(ctx, user.ID, item.FoodID)
		if errors.Is(err, repository.ErrNotFound) {
			WriteError(w, http.StatusConflict, "recipe_outdated", "a food in this recipe is no longer available")
			return
		}
		if err != nil {
			s.internalError(w, "load recipe food", err)
			return
		}
		entries[i] = models.NewMealEntry(user.ID, day.Date, recipe.MealType, food, item.Grams)
		entries[i].Nutrition = nutrition.Scale(food.Nutrition, item.Grams)
	}
	if err := s.meals.CreateAll(ctx, entries); err != nil {
		s.internalError(w, "log recipe", err)
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"entries": entries})
}

// PUT and DELETE /api/coach/messages/{id}/saved — keep a recipe card in
// Favorites, or take it out (US-16).
func (s *server) saveCoachRecipe(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())
	msg, ok := s.recipeMessage(w, r)
	if !ok {
		return
	}
	var at *time.Time
	if r.Method == http.MethodPut {
		now := time.Now()
		at = &now
	}
	if err := s.chats.SetSavedAt(r.Context(), user.ID, msg.ID, at); err != nil {
		s.internalError(w, "save recipe", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// GET /api/coach/saved — the caller's saved recipe cards, newest first (US-16).
func (s *server) listSavedRecipes(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())
	msgs, err := s.chats.Saved(r.Context(), user.ID)
	if err != nil {
		s.internalError(w, "list saved recipes", err)
		return
	}
	if msgs == nil {
		msgs = []models.ChatMessage{}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"messages": msgs})
}

// dayContext describes the user's day in one short line for the model:
// the same facts as the dashboard JSON for a fraction of the tokens.
func dayContext(d dailySummary) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Today is %s. ", d.Date)
	if r := d.Remaining; r != nil {
		// Meal sizes are worked out here: the model does not divide reliably.
		t := d.Targets.CaloriesKcal
		fmt.Fprintf(&b, "Daily target %.0f kcal: a main meal about %.0f kcal, a snack about %.0f kcal. ", t, t*mainMealShare, t*snackShare)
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
