package httpapi

// Recipes for today's longevity gaps (US-22). Everything here is computed from
// the food catalog; no language model takes part, so it works without a
// GROQ_API_KEY.

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/dietnow/backend/internal/auth"
	"github.com/dietnow/backend/internal/coach"
	"github.com/dietnow/backend/internal/longevity"
	"github.com/dietnow/backend/internal/models"
	"github.com/dietnow/backend/internal/recipes"
)

const gapQuestion = "Suggest recipes for my gaps."

// POST /api/coach/gap-recipes — up to three curated recipes that fit what is
// left today and close the day's longevity gaps. They are stored in the chat
// like any answer, one card each, so they can be logged and saved. Counts as
// one question of the daily limit.
func (s *server) suggestGapRecipes(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	user, _ := auth.UserFrom(ctx)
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
		s.internalError(w, "gap recipes day", err)
		return
	}
	if day.intake == nil {
		WriteError(w, http.StatusConflict, "nothing_logged", "log a meal first, so the Coach can see what your day is missing")
		return
	}

	foods, err := s.foods.ListCatalog(ctx, recipeFDCIDs, recipeFoodNames)
	if err != nil {
		s.internalError(w, "load recipe foods", err)
		return
	}
	var budget *recipes.Budget
	if day.Remaining != nil {
		budget = &recipes.Budget{
			Remaining: models.Macros(*day.Remaining),
			MealKcal:  usualKcal(day.Targets.CaloriesKcal, models.MealDinner),
			SnackKcal: usualKcal(day.Targets.CaloriesKcal, models.MealSnack),
		}
	}
	found := recipes.Suggest(foods, day.intake, budget, day.dietPreference == "vegetarian")
	saved, err := s.chats.SaveAnswers(ctx, user.ID, gapQuestion, gapAnswers(day, found))
	if err != nil {
		s.internalError(w, "save gap recipes", err)
		return
	}
	s.writeMessages(w, r, http.StatusCreated, user.ID, saved)
}

var recipeFDCIDs, recipeFoodNames = recipes.FoodKeys()

// gapAnswers words the suggestions: one message per recipe, the first led by
// the gaps and what is left today.
func gapAnswers(day dailySummary, found []models.Recipe) []models.ChatMessage {
	gaps := longevity.Analyze(day.intake).Gaps
	if len(gaps) == 0 {
		return []models.ChatMessage{{Content: "You have no longevity gaps today: every nutrient we track is at 70% of its target or more."}}
	}
	left := ""
	if day.Remaining != nil {
		left = fmt.Sprintf("You have %.0f kcal and %.0f g protein left today. ", max(day.Remaining.CaloriesKcal, 0), max(day.Remaining.ProteinG, 0))
	}
	if len(found) == 0 {
		return []models.ChatMessage{{Content: left + "None of our longevity recipes fits what is left of your calories, protein, carbs and fat, even as half a serving."}}
	}
	out := make([]models.ChatMessage, len(found))
	for i, recipe := range found {
		text := fmt.Sprintf("%s raises %s.", recipe.Name, closesText(recipe.Closes))
		if i == 0 {
			text = left + "Each of these recipes targets your gaps" + map[bool]string{true: " and fits on its own", false: ""}[left != ""] + ". " + text
		}
		card, _ := json.Marshal(recipe) // plain struct, cannot fail
		out[i] = models.ChatMessage{Content: text, Recipe: card}
	}
	return out
}

// closesText is "Polyphenols from 3% to 72% of the daily target with
// blueberries; ...", for the first three gaps on the card.
func closesText(closes []models.GapClosure) string {
	var parts []string
	for _, c := range closes[:min(len(closes), 3)] {
		parts = append(parts, fmt.Sprintf("%s from %.0f%% to %.0f%% of the daily target with %s", c.Label, c.BeforePercent, c.AfterPercent, strings.Join(c.Foods, " and ")))
	}
	return strings.Join(parts, "; ")
}

// maxContextGaps keeps the model's context short: the widest gaps only.
const maxContextGaps = 4

// gapContext tells the chat model today's gaps and the foods that close them.
// The longevity compounds come first when missing.
func gapContext(intake longevity.Intake) string {
	if intake == nil {
		return ""
	}
	report := longevity.Analyze(intake)
	byKey := map[string]longevity.Metric{}
	for _, m := range report.Metrics {
		byKey[m.Key] = m
	}
	var first, rest []string
	for _, key := range report.Gaps {
		m := byKey[key]
		text := fmt.Sprintf("%s %.0f%% of target (%s)", m.Label, m.Percent, strings.Join(m.Foods, ", "))
		if longevity.Compound(key) {
			first = append(first, text)
		} else {
			rest = append(rest, text)
		}
	}
	all := append(first, rest...)
	if len(all) == 0 {
		return ""
	}
	return " Longevity gaps today, with foods that close them: " + strings.Join(all[:min(len(all), maxContextGaps)], "; ") + "."
}

// writeMessages answers with chat messages. Each recipe card is scored again
// from today's catalog, so a card shows the score its foods have in search now,
// also when it was stored before scores existed. A card with a food that is
// gone keeps what it had.
func (s *server) writeMessages(w http.ResponseWriter, r *http.Request, status int, userID uint, msgs []models.ChatMessage) {
	cards := map[int]*models.Recipe{}
	var ids []uint
	for i, m := range msgs {
		var card *models.Recipe // stays nil without a card
		if json.Unmarshal(m.Recipe, &card) != nil || card == nil {
			continue
		}
		cards[i] = card
		for _, in := range card.Ingredients {
			ids = append(ids, in.FoodID)
		}
	}
	foods, err := s.visibleFoods(r, userID, ids)
	if err != nil {
		s.internalError(w, "load recipe card foods", err)
		return
	}
	for i, card := range cards {
		items := make([]recipes.Item, 0, len(card.Ingredients))
		for _, in := range card.Ingredients {
			if food, ok := foods[in.FoodID]; ok {
				items = append(items, recipes.Item{Food: food, Grams: in.Grams})
			}
		}
		if len(items) == 0 || len(items) != len(card.Ingredients) {
			continue
		}
		closes := card.Closes // what it closed on the day it was suggested
		recipes.Assess(card, items, nil)
		card.Closes = closes
		if b, err := json.Marshal(card); err == nil {
			msgs[i].Recipe = b
		}
	}
	WriteJSON(w, status, map[string]any{"messages": nonNil(msgs)})
}
