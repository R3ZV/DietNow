package httpapi_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/dietnow/backend/internal/coach"
	"github.com/dietnow/backend/internal/models"
)

// setRemaining sets the caller's targets so that today leaves exactly these.
func (c *client) setRemaining(userID uint, kcal, protein, carbs, fat float64) {
	c.e.t.Helper()
	res, body := c.do("GET", "/api/daily-summary", nil)
	expectStatus(c.e.t, res, http.StatusOK, body)
	err := c.e.db.Model(&models.UserProfile{}).Where("user_id = ?", userID).Updates(map[string]any{
		"target_calories":  num(body, "consumed", "caloriesKcal") + kcal,
		"target_protein_g": num(body, "consumed", "proteinG") + protein,
		"target_carbs_g":   num(body, "consumed", "carbsG") + carbs,
		"target_fat_g":     num(body, "consumed", "fatG") + fat,
	}).Error
	if err != nil {
		c.e.t.Fatal(err)
	}
}

func (c *client) today() string {
	c.e.t.Helper()
	res, body := c.do("GET", "/api/daily-summary", nil)
	expectStatus(c.e.t, res, http.StatusOK, body)
	return body["date"].(string)
}

// refinedEater registers a user whose day so far is bread, rice and chicken.
func refinedEater(e *env, name string) (*client, uint) {
	c := e.newClient()
	id := c.register(e.uniqueEmail(name))
	res, body := c.do("PUT", "/api/profile", validProfile())
	expectStatus(e.t, res, http.StatusOK, body)
	today := c.today()
	c.logMeal(today, "breakfast", c.catalogFood("White Bread")["id"], 150)
	c.logMeal(today, "lunch", c.catalogFood("White Rice, cooked")["id"], 300)
	c.logMeal(today, "lunch", c.catalogFood("Chicken Breast, cooked")["id"], 250)
	return c, id
}

func mealSectionOf(summary map[string]any, meal string) map[string]any {
	for _, s := range summary["meals"].([]any) {
		if m := s.(map[string]any); m["mealType"] == meal {
			return m
		}
	}
	return nil
}

func mealScoreOf(c *client, ingredients []any) float64 {
	c.e.t.Helper()
	items := []any{}
	for _, in := range ingredients {
		m := in.(map[string]any)
		items = append(items, map[string]any{"foodId": m["foodId"], "grams": m["grams"]})
	}
	res, body := c.do("POST", "/api/meal-scores", map[string]any{"items": items})
	expectStatus(c.e.t, res, http.StatusOK, body)
	return num(body, "score")
}

// US-22 without a language model: gaps in, recipes out, all computed here.
func TestGapRecipes(t *testing.T) {
	e := setup(t) // no GROQ_API_KEY
	alice, id := refinedEater(e, "gap-recipes")
	alice.setRemaining(id, 910, 79, 110, 35)

	res, body := alice.do("POST", "/api/coach/gap-recipes", nil)
	expectStatus(t, res, http.StatusCreated, body)
	msgs := body["messages"].([]any)
	if len(msgs) < 2 || msgs[0].(map[string]any)["role"] != "user" {
		t.Fatalf("messages %v", msgs)
	}
	if first := msgs[1].(map[string]any)["content"].(string); !strings.Contains(first, "910 kcal") || !strings.Contains(first, "79 g protein") {
		t.Errorf("the answer must name what is left: %q", first)
	}
	closed := map[string]bool{}
	for _, m := range msgs[1:] {
		if text := m.(map[string]any)["content"].(string); !strings.Contains(text, " raises ") {
			t.Errorf("a recipe may cover only part of a gap, so say raises: %q", text)
		}
		recipe := m.(map[string]any)["recipe"].(map[string]any)
		if num(recipe, "total", "caloriesKcal") > 910 || num(recipe, "total", "proteinG") > 79 ||
			num(recipe, "total", "carbsG") > 110 || num(recipe, "total", "fatG") > 35 {
			t.Errorf("%v is over budget: %v", recipe["name"], recipe["total"])
		}
		for _, c := range recipe["closes"].([]any) {
			closed[c.(map[string]any)["key"].(string)] = true
		}
		if got, want := num(recipe, "longevityScore"), mealScoreOf(alice, recipe["ingredients"].([]any)); got != want {
			t.Errorf("%v scores %v, POST /api/meal-scores says %v", recipe["name"], got, want)
		}
	}
	if !closed["polyphenols"] || !closed["omega3"] {
		t.Errorf("closed %v, want polyphenols and omega-3", closed)
	}
	if got := alice.history(); len(got) != len(msgs) {
		t.Fatalf("the suggestions must stay in the chat: %v", got)
	}

	// Logged, the meal and its foods show the scores the card and the search show.
	card := msgs[1].(map[string]any)
	recipe := card["recipe"].(map[string]any)
	meal := recipe["mealType"].(string)
	if len(mealSectionOf(alice.summary(alice.today()), meal)["entries"].([]any)) != 0 {
		// Other foods in the same meal would change its combined score.
		if err := e.db.Where("user_id = ?", id).Delete(&models.MealEntry{}).Error; err != nil {
			t.Fatal(err)
		}
	}
	res, body = alice.do("POST", fmt.Sprintf("/api/coach/messages/%.0f/log", card["id"]), nil)
	expectStatus(t, res, http.StatusCreated, body)
	section := mealSectionOf(alice.summary(alice.today()), meal)
	if section["longevityScore"] != recipe["longevityScore"] {
		t.Errorf("logged %s scores %v, the card said %v", meal, section["longevityScore"], recipe["longevityScore"])
	}
	for _, en := range section["entries"].([]any) {
		entry := en.(map[string]any)
		if _, leaked := entry["food"]; leaked {
			t.Error("the summary must not carry the whole food")
		}
		if want := alice.catalogFood(entry["foodName"].(string))["longevityScore"]; entry["longevityScore"] != want {
			t.Errorf("%v scores %v when logged, %v in search", entry["foodName"], entry["longevityScore"], want)
		}
	}
}

func TestGapRecipesEdges(t *testing.T) {
	e := setup(t)
	alice := e.newClient()
	res, body := alice.do("POST", "/api/coach/gap-recipes", nil)
	expectStatus(t, res, http.StatusUnauthorized, body)

	id := alice.register(e.uniqueEmail("gap-empty"))
	res, body = alice.do("POST", "/api/coach/gap-recipes", nil)
	expectStatus(t, res, http.StatusConflict, body)
	if len(alice.history()) != 0 {
		t.Error("a refused request must save nothing")
	}

	full, fullID := refinedEater(e, "gap-full")
	full.setRemaining(fullID, 40, 5, 5, 2)
	res, body = full.do("POST", "/api/coach/gap-recipes", nil)
	expectStatus(t, res, http.StatusCreated, body)
	msgs := body["messages"].([]any)
	if len(msgs) != 2 || msgs[1].(map[string]any)["recipe"] != nil || !strings.Contains(msgs[1].(map[string]any)["content"].(string), "40 kcal") {
		t.Errorf("40 kcal left: say that nothing fits: %v", msgs)
	}

	e.seedChat(id, 2*coach.DailyLimit)
	alice.logMeal(alice.today(), "lunch", alice.catalogFood("White Bread")["id"], 100)
	res, body = alice.do("POST", "/api/coach/gap-recipes", nil)
	expectStatus(t, res, http.StatusTooManyRequests, body)
}

// The chat Coach: the model is told the gaps, and its card is scored, checked
// against the budget and given its verdicts by the server.
func TestCoachCardClosesGaps(t *testing.T) {
	model := &fakeModel{}
	e := setup(t, withCoach(model))
	alice, id := refinedEater(e, "gap-chat")
	alice.setRemaining(id, 910, 79, 110, 35)
	salmon, broccoli, oil := alice.catalogFood("Salmon, baked")["id"], alice.catalogFood("Broccoli, steamed")["id"], alice.catalogFood("Extra Virgin Olive Oil")["id"]
	card := func(salmonG, oilG float64) map[string]any {
		return map[string]any{"name": "Salmon and broccoli", "mealType": "dinner", "minutes": 20, "language": "English", "steps": []string{"Bake."}, "onHand": []any{},
			"ingredients": []any{map[string]any{"foodId": salmon, "grams": salmonG}, map[string]any{"foodId": broccoli, "grams": 250}, map[string]any{"foodId": oil, "grams": oilG}}}
	}
	model.script = []coach.Message{
		calls("search_foods", map[string]any{"query": "Salmon, baked"}, "search_foods", map[string]any{"query": "Broccoli, steamed"}, "search_foods", map[string]any{"query": "Extra Virgin Olive Oil"}),
		calls("show_recipe", card(150, 40)), // 59 g fat
		calls("show_recipe", card(150, 10)),
		{Role: "assistant", Content: "It closes your gaps."},
	}
	a := alice.ask("What should I eat for my gaps?")
	if a.status != http.StatusOK || a.done == nil {
		t.Fatalf("answer %+v", a)
	}
	for _, fact := range []string{"Longevity gaps today", "Polyphenols", "Omega-3", "extra virgin olive oil", "blueberries"} {
		if !strings.Contains(model.calls[0][0].Content, fact) {
			t.Errorf("the model must be told %q", fact)
		}
	}
	if rejected := toolResults(model.calls[2])[3]; !strings.Contains(rejected, "35 g fat is left") {
		t.Errorf("over the fat left: %q", rejected)
	}
	recipe := a.done["recipe"].(map[string]any)
	if want := mealScoreOf(alice, recipe["ingredients"].([]any)); num(recipe, "longevityScore") != want {
		t.Errorf("score %v, want %v", recipe["longevityScore"], want)
	}
	shown := toolResults(model.calls[3])[4]
	if !strings.Contains(shown, fmt.Sprintf("Longevity score %v/100", recipe["longevityScore"])) || !strings.Contains(shown, "Polyphenols") {
		t.Errorf("the model must quote the server's numbers: %q", shown)
	}
	if len(recipe["closes"].([]any)) == 0 || recipe["budget"] == nil {
		t.Errorf("card %v", recipe)
	}
}

// Cards stored before scores existed, or scored by an older catalog, show
// today's score, so they always agree with search.
func TestStoredCardsAreRescored(t *testing.T) {
	e := setup(t)
	alice := e.newClient()
	id := alice.register(e.uniqueEmail("rescore"))
	oats := alice.catalogFood("Rolled Oats")
	stale := models.ChatMessage{UserID: id, Role: "assistant", Content: "Here.",
		Recipe: []byte(fmt.Sprintf(`{"name":"Oats","mealType":"breakfast","longevityScore":3,"ingredients":[{"foodId":%.0f,"name":"Rolled Oats","grams":50}]}`, oats["id"]))}
	gone := models.ChatMessage{UserID: id, Role: "assistant", Content: "Gone.",
		Recipe: []byte(`{"name":"Gone","mealType":"breakfast","longevityScore":55,"ingredients":[{"foodId":999999999,"name":"x","grams":50}]}`)}
	for _, m := range []*models.ChatMessage{&stale, &gone} {
		if err := e.db.Create(m).Error; err != nil {
			t.Fatal(err)
		}
	}
	res, body := alice.do("PUT", fmt.Sprintf("/api/coach/messages/%d/saved", stale.ID), nil)
	expectStatus(t, res, http.StatusNoContent, body)
	res, body = alice.do("GET", "/api/coach/saved", nil)
	expectStatus(t, res, http.StatusOK, body)
	for _, m := range []any{alice.history()[0], body["messages"].([]any)[0]} {
		if got := m.(map[string]any)["recipe"].(map[string]any)["longevityScore"]; got != oats["longevityScore"] {
			t.Errorf("stored card scores %v, search says %v", got, oats["longevityScore"])
		}
	}
	if got := alice.history()[1].(map[string]any)["recipe"].(map[string]any)["longevityScore"]; got != 55.0 {
		t.Errorf("a card whose food is gone keeps its score, got %v", got)
	}
}
