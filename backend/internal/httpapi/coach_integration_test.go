package httpapi_test

// Coach chat (US-14, #74) against a fake model: no network, no key, nothing billed.

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/dietnow/backend/internal/coach"
	"github.com/dietnow/backend/internal/httpapi"
	"github.com/dietnow/backend/internal/models"
)

// fakeModel plays its script of replies in order, then answers with reply
// (or fails with err). Text is streamed word by word. It records every
// conversation and tool list it was sent.
type fakeModel struct {
	script []coach.Message
	reply  string
	err    error
	calls  [][]coach.Message
	tools  [][]coach.Tool
}

func (f *fakeModel) Stream(_ context.Context, msgs []coach.Message, tools []coach.Tool, onDelta func(string) error) (coach.Message, error) {
	f.calls = append(f.calls, append([]coach.Message(nil), msgs...))
	f.tools = append(f.tools, tools)
	next := coach.Message{Role: "assistant", Content: f.reply}
	switch {
	case len(f.script) > 0:
		next, f.script = f.script[0], f.script[1:]
	case f.err != nil:
		return coach.Message{}, f.err
	}
	if next.Content != "" {
		for _, word := range strings.SplitAfter(next.Content, " ") {
			if err := onDelta(word); err != nil {
				return coach.Message{}, err
			}
		}
	}
	return next, nil
}

func withCoach(m coach.Model) func(*httpapi.Deps) {
	return func(d *httpapi.Deps) { d.Coach = m }
}

// calls builds an assistant reply asking for tools; each pair is name, args.
func calls(nameArgs ...any) coach.Message {
	m := coach.Message{Role: "assistant"}
	for i := 0; i+1 < len(nameArgs); i += 2 {
		args, _ := json.Marshal(nameArgs[i+1])
		m.ToolCalls = append(m.ToolCalls, coach.NewToolCall(fmt.Sprintf("call_%d", i), nameArgs[i].(string), string(args)))
	}
	return m
}

// toolResults returns the tool messages of one request, in order.
func toolResults(sent []coach.Message) []string {
	var out []string
	for _, m := range sent {
		if m.Role == "tool" {
			out = append(out, m.Content)
		}
	}
	return out
}

// answer is a streamed Coach reply: the text events joined, the "tool" events
// in order, the saved message from the final "done" event, and the "error"
// event if one came.
type answer struct {
	status int
	text   string
	steps  []map[string]any
	done   map[string]any
	err    string
}

// ask posts a question and reads the server-sent events of the answer.
func (c *client) ask(message string) answer {
	c.e.t.Helper()
	b, _ := json.Marshal(map[string]string{"message": message})
	res, err := c.http.Post(c.e.srv.URL+"/api/coach/messages", "application/json", bytes.NewReader(b))
	if err != nil {
		c.e.t.Fatal(err)
	}
	defer res.Body.Close()
	out := answer{status: res.StatusCode}
	if res.StatusCode != http.StatusOK {
		return out
	}
	if ct := res.Header.Get("Content-Type"); ct != "text/event-stream" {
		c.e.t.Fatalf("content type %q", ct)
	}
	var text strings.Builder
	event := ""
	lines := bufio.NewScanner(res.Body)
	for lines.Scan() {
		if name, ok := strings.CutPrefix(lines.Text(), "event: "); ok {
			event = name
			continue
		}
		data, ok := strings.CutPrefix(lines.Text(), "data: ")
		if !ok {
			continue // the blank line that ends an event
		}
		var payload map[string]any
		if err := json.Unmarshal([]byte(data), &payload); err != nil {
			c.e.t.Fatalf("bad %s event %q: %v", event, data, err)
		}
		switch event {
		case "text":
			text.WriteString(payload["text"].(string))
		case "tool":
			out.steps = append(out.steps, payload)
		case "done":
			out.done = payload
		case "error":
			out.err = payload["error"].(string)
		default:
			c.e.t.Fatalf("unknown event %q", event)
		}
	}
	out.text = text.String()
	return out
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
	if a := c.ask("hi"); a.status != http.StatusServiceUnavailable {
		t.Fatalf("status %d, want 503 when GROQ_API_KEY is not set", a.status)
	}
}

func TestCoachConversation(t *testing.T) {
	model := &fakeModel{reply: "Try grilled chicken with rice."}
	e := setup(t, withCoach(model))
	alice, bob := e.newClient(), e.newClient()
	if a := alice.ask("hi"); a.status != http.StatusUnauthorized {
		t.Fatalf("status %d, want 401 without a session", a.status)
	}
	alice.register(e.uniqueEmail("coach-a"))
	bob.register(e.uniqueEmail("coach-b"))

	res, body := alice.do("PUT", "/api/profile", validProfile())
	expectStatus(t, res, http.StatusOK, body)
	res, body = alice.do("GET", "/api/daily-summary", nil)
	expectStatus(t, res, http.StatusOK, body)
	today := body["date"].(string)
	alice.logMeal(today, "breakfast", alice.catalogFood("Rolled Oats")["id"], 80)
	day := alice.summary(today)
	left, target := num(day, "remaining", "caloriesKcal"), num(day, "targets", "caloriesKcal")

	for _, bad := range []string{"", "   ", strings.Repeat("a", coach.MaxMessageChars+1)} {
		if a := alice.ask(bad); a.status != http.StatusBadRequest {
			t.Errorf("message of %d chars: status %d, want 400", len(bad), a.status)
		}
	}
	if len(model.calls) != 0 {
		t.Fatal("invalid messages must not reach the model")
	}

	a := alice.ask("What should I eat tonight?")
	if a.status != http.StatusOK || a.text != model.reply || a.err != "" {
		t.Fatalf("answer %+v", a)
	}
	if a.done["role"] != "assistant" || a.done["content"] != model.reply || a.done["id"] == nil {
		t.Fatalf("the done event must carry the saved answer: %v", a.done)
	}
	sent := model.calls[0]
	system := sent[0]
	if system.Role != "system" || !strings.HasPrefix(system.Content, coach.SystemPrompt) {
		t.Fatalf("first message must be the system prompt: %+v", system)
	}
	for _, fact := range []string{today, fmt.Sprintf("Daily target %.0f kcal: a main meal about %.0f kcal, a snack about %.0f kcal", target, target/3, target/10), fmt.Sprintf("%.0f kcal", left), "breakfast: Rolled Oats 80 g"} {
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
	if recipe, has := got[3].(map[string]any)["recipe"]; has {
		t.Fatalf("an answer without a card must not carry a recipe: %v", recipe)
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

	if a := c.ask("one more"); a.status != http.StatusTooManyRequests {
		t.Fatalf("status %d, want 429 after %d questions", a.status, coach.DailyLimit)
	}
	if len(model.calls) != 0 {
		t.Fatal("a refused question must not reach the model")
	}
}

// New chat: the chat screen and the model start empty. Saved recipes stay in
// Favorites, and the daily limit still counts the earlier questions.
func TestCoachNewChat(t *testing.T) {
	model := &fakeModel{reply: "ok"}
	e := setup(t, withCoach(model))
	alice, bob := e.newClient(), e.newClient()
	aliceID := alice.register(e.uniqueEmail("newchat-a"))
	bobID := bob.register(e.uniqueEmail("newchat-b"))
	e.seedChat(aliceID, 2*coach.DailyLimit-2) // one question left today
	e.seedChat(bobID, 2)
	now := time.Now()
	card := models.ChatMessage{UserID: aliceID, Role: "assistant", Content: "Here.", Recipe: []byte(`{"name":"Kept"}`), SavedAt: &now}
	if err := e.db.Create(&card).Error; err != nil {
		t.Fatal(err)
	}

	res, body := alice.do("DELETE", "/api/coach/messages", nil)
	expectStatus(t, res, http.StatusNoContent, body)
	if got := alice.history(); len(got) != 0 {
		t.Fatalf("the chat must start empty: %v", got)
	}
	if len(bob.history()) != 2 {
		t.Fatal("bob's conversation must stay")
	}
	res, body = alice.do("GET", "/api/coach/saved", nil)
	expectStatus(t, res, http.StatusOK, body)
	if list := body["messages"].([]any); len(list) != 1 {
		t.Fatalf("saved recipes must stay in Favorites: %v", list)
	}

	if a := alice.ask("hi"); a.status != http.StatusOK {
		t.Fatalf("answer %+v", a)
	}
	if sent := model.calls[0]; len(sent) != 2 || strings.Contains(sent[0].Content, "Recipe cards shown earlier") {
		t.Fatalf("the model must see only the system prompt and the new question: %+v", sent)
	}
	if len(alice.history()) != 2 {
		t.Fatal("the new exchange must show in the chat")
	}
	if a := alice.ask("again"); a.status != http.StatusTooManyRequests {
		t.Fatalf("status %d: a new chat must not reset the daily limit", a.status)
	}
}

func TestCoachModelFailureSavesNothing(t *testing.T) {
	e := setup(t, withCoach(&fakeModel{err: errors.New("groq down")}))
	c := e.newClient()
	c.register(e.uniqueEmail("coach-fail"))

	if a := c.ask("hi"); a.status != http.StatusBadGateway {
		t.Fatalf("status %d, want 502", a.status)
	}
	if len(c.history()) != 0 {
		t.Fatal("a failed exchange must not be saved")
	}
}

// recipeArgs is a show_recipe call for one food.
func recipeArgs(name string, foodID any, grams float64, meal string) map[string]any {
	return map[string]any{"name": name, "mealType": meal, "minutes": 10, "language": "Romanian",
		"ingredients": []any{map[string]any{"foodId": foodID, "grams": grams}},
		"steps":       []string{"Cook it."}}
}

func TestCoachFailureMidAnswerSavesNothing(t *testing.T) {
	checking := calls("search_foods", map[string]any{"query": "oats"})
	checking.Content = "Let me check. "
	e := setup(t, withCoach(&fakeModel{script: []coach.Message{checking}, err: errors.New("groq down")}))
	c := e.newClient()
	c.register(e.uniqueEmail("coach-midfail"))

	a := c.ask("hi")
	if a.status != http.StatusOK || a.text != "Let me check. " || a.err == "" || a.done != nil {
		t.Fatalf("a failure after the first words must end the stream with an error event: %+v", a)
	}
	if len(c.history()) != 0 {
		t.Fatal("a failed exchange must not be saved")
	}
}

func TestCoachRecipeCard(t *testing.T) {
	model := &fakeModel{}
	e := setup(t, withCoach(model))
	alice, bob := e.newClient(), e.newClient()
	alice.register(e.uniqueEmail("recipe-a"))
	bob.register(e.uniqueEmail("recipe-b"))
	res, body := alice.do("PUT", "/api/profile", validProfile())
	expectStatus(t, res, http.StatusOK, body)

	oats, chicken := alice.catalogFood("Rolled Oats"), alice.catalogFood("Chicken Breast, cooked")
	kcal := num(oats, "nutrition", "caloriesKcal")*0.8 + num(chicken, "nutrition", "caloriesKcal")*1.5
	model.script = []coach.Message{
		calls("search_foods", map[string]any{"query": "Rolled Oats"}, "search_foods", map[string]any{"query": "Chicken Breast, cooked"}),
		calls("show_recipe", map[string]any{"name": "Oat and chicken bowl", "mealType": "dinner", "minutes": 15, "language": "English",
			"ingredients": []any{map[string]any{"foodId": oats["id"], "grams": 80}, map[string]any{"foodId": chicken["id"], "grams": 150}},
			"steps":       []string{"Cook the oats.", "Slice the chicken on top."}}),
		{Role: "assistant", Content: "A filling dinner that fits your day."},
	}
	a := alice.ask("Dinner idea?")
	if a.status != http.StatusOK || a.err != "" || a.text != "A filling dinner that fits your day." {
		t.Fatalf("answer %+v", a)
	}

	// Each tool call shows in the chat while it runs: a "tool" event when it
	// starts, the same id again with its result when it is done.
	if len(a.steps) != 6 {
		t.Fatalf("want a start and a result for each of the 3 tool calls: %v", a.steps)
	}
	for i, input := range []string{"Rolled Oats", "Chicken Breast, cooked", "Oat and chicken bowl"} {
		start, end := a.steps[2*i], a.steps[2*i+1]
		if start["input"] != input || start["done"] != false || end["id"] != start["id"] || end["done"] != true || end["ok"] != true {
			t.Errorf("tool call %d: start %v, end %v", i, start, end)
		}
	}
	if a.steps[0]["name"] != "search_foods" || !regexp.MustCompile(`^\d+ foods?$`).MatchString(a.steps[1]["result"].(string)) {
		t.Errorf("a search shows how many foods it found: %v", a.steps[1])
	}
	if a.steps[4]["name"] != "show_recipe" || a.steps[5]["result"] != fmt.Sprintf("%.0f kcal", kcal) {
		t.Errorf("the card shows its calories: %v", a.steps[5])
	}

	var offered []string
	for _, tool := range model.tools[0] {
		offered = append(offered, tool.Name)
	}
	if strings.Join(offered, ",") != "search_foods,show_recipe" {
		t.Fatalf("tools offered: %v", offered)
	}
	if found := toolResults(model.calls[1]); len(found) != 2 || !strings.Contains(found[0], fmt.Sprintf("id %.0f: Rolled Oats", oats["id"])) {
		t.Fatalf("search_foods must list matching foods with their ids: %q", found)
	}
	if shown := toolResults(model.calls[2]); len(shown) != 3 || !strings.Contains(shown[2], fmt.Sprintf("%.0f kcal", kcal)) {
		t.Fatalf("show_recipe must report the totals the app computed: %q", shown)
	}

	// The card: computed by the server from the catalog, not taken from the model.
	recipe, _ := a.done["recipe"].(map[string]any)
	ingredients, _ := recipe["ingredients"].([]any)
	if recipe["name"] != "Oat and chicken bowl" || recipe["mealType"] != "dinner" || recipe["minutes"] != float64(15) ||
		len(ingredients) != 2 || len(recipe["steps"].([]any)) != 2 || a.done["savedAt"] != nil {
		t.Fatalf("recipe card: %v", a.done)
	}
	if first := ingredients[0].(map[string]any); first["name"] != "Rolled Oats" || first["grams"] != float64(80) {
		t.Errorf("ingredient: %v", first)
	}
	if got := num(recipe, "total", "caloriesKcal"); math.Abs(got-kcal) > 0.2 {
		t.Errorf("total %.1f kcal, want %.1f", got, kcal)
	}
	stored := alice.history()
	if stored[1].(map[string]any)["recipe"] == nil {
		t.Fatal("the recipe must be stored with the answer")
	}

	// A follow-up question sees what the card held, in the system context: a
	// note inside the answer's own text would be copied by the model.
	model.reply = "Sure."
	alice.ask("Make it without chicken")
	last := model.calls[len(model.calls)-1]
	if system := last[0].Content; !strings.Contains(system, "Oat and chicken bowl") || !strings.Contains(system, "Rolled Oats 80 g") {
		t.Fatalf("the system context must summarize earlier recipe cards: %q", system)
	}
	if last[2].Content != a.text {
		t.Fatalf("the answer must be sent back as written: %q", last[2].Content)
	}

	// Add to today: every ingredient lands in the recipe's meal, today.
	msgID := fmt.Sprintf("%.0f", a.done["id"])
	questionID := fmt.Sprintf("%.0f", stored[0].(map[string]any)["id"])
	res, body = alice.do("GET", "/api/daily-summary", nil)
	expectStatus(t, res, http.StatusOK, body)
	today := body["date"].(string)
	before := mealSubtotal(body, "dinner")
	res, body = alice.do("POST", "/api/coach/messages/"+msgID+"/log", nil)
	expectStatus(t, res, http.StatusCreated, body)
	if entries := body["entries"].([]any); len(entries) != 2 {
		t.Fatalf("logged %v", entries)
	}
	if added := mealSubtotal(alice.summary(today), "dinner") - before; math.Abs(added-kcal) > 0.2 {
		t.Errorf("dinner grew by %.1f kcal, want %.1f", added, kcal)
	}
	for _, path := range []string{"/api/coach/messages/" + questionID + "/log", "/api/coach/messages/x/log"} {
		res, body = alice.do("POST", path, nil)
		expectStatus(t, res, http.StatusNotFound, body)
	}
	res, body = bob.do("POST", "/api/coach/messages/"+msgID+"/log", nil)
	expectStatus(t, res, http.StatusNotFound, body)

	// Save, list in Favorites, unsave. Only the owner, only answers with a recipe.
	saved := func(c *client) []any {
		res, body := c.do("GET", "/api/coach/saved", nil)
		expectStatus(t, res, http.StatusOK, body)
		return body["messages"].([]any)
	}
	res, body = bob.do("PUT", "/api/coach/messages/"+msgID+"/saved", nil)
	expectStatus(t, res, http.StatusNotFound, body)
	res, body = alice.do("PUT", "/api/coach/messages/"+questionID+"/saved", nil)
	expectStatus(t, res, http.StatusNotFound, body)
	res, body = alice.do("PUT", "/api/coach/messages/"+msgID+"/saved", nil)
	expectStatus(t, res, http.StatusNoContent, body)
	if list := saved(alice); len(list) != 1 || list[0].(map[string]any)["savedAt"] == nil ||
		list[0].(map[string]any)["recipe"].(map[string]any)["name"] != "Oat and chicken bowl" {
		t.Fatalf("saved: %v", list)
	}
	if len(saved(bob)) != 0 {
		t.Fatal("bob must not see alice's saved recipes")
	}
	res, body = alice.do("DELETE", "/api/coach/messages/"+msgID+"/saved", nil)
	expectStatus(t, res, http.StatusNoContent, body)
	if len(saved(alice)) != 0 {
		t.Fatal("unsaved recipe still listed")
	}
}

// US-17: a recipe from the foods the user has, plus pantry staples.
func TestCoachFridgeRecipe(t *testing.T) {
	model := &fakeModel{}
	e := setup(t, withCoach(model))
	alice := e.newClient()
	aliceID := alice.register(e.uniqueEmail("fridge-a"))
	res, body := alice.do("PUT", "/api/profile", validProfile())
	expectStatus(t, res, http.StatusOK, body)

	n := time.Now().UnixNano()
	fridge := []models.Food{
		{Name: fmt.Sprintf("Egg whole %d", n), Nutrition: models.Macros{CaloriesKcal: 143, ProteinG: 12.6, CarbsG: 0.7, FatG: 9.5}},
		{Name: fmt.Sprintf("Cottage cheese %d", n), Nutrition: models.Macros{CaloriesKcal: 98, ProteinG: 11.1, CarbsG: 3.4, FatG: 4.3}},
		{Name: fmt.Sprintf("Spinach raw %d", n), Nutrition: models.Macros{CaloriesKcal: 23, ProteinG: 2.9, CarbsG: 3.6, FatG: 0.4}},
		{Name: fmt.Sprintf("Bread whole wheat toast %d", n), Nutrition: models.Macros{CaloriesKcal: 252, ProteinG: 12.4, CarbsG: 42.7, FatG: 3.5}},
	}
	for i := range fridge {
		fridge[i].OwnerUserID = &aliceID
		if err := e.db.Create(&fridge[i]).Error; err != nil {
			t.Fatal(err)
		}
	}
	oil, chicken := alice.catalogFood("Extra Virgin Olive Oil"), alice.catalogFood("Chicken Breast, cooked")
	kcal := 143 + 98 + 23*0.6 + 252*0.6 + num(oil, "nutrition", "caloriesKcal")*0.05

	onHand := []any{
		map[string]any{"item": "eggs", "foodId": fridge[0].ID}, map[string]any{"item": "cottage cheese", "foodId": fridge[1].ID},
		map[string]any{"item": "spinach", "foodId": fridge[2].ID}, map[string]any{"item": "whole-wheat toast", "foodId": fridge[3].ID},
	}
	card := func(extra map[string]any) map[string]any {
		return map[string]any{"name": "Spinach cottage cheese scramble on toast", "mealType": "breakfast", "minutes": 12, "language": "English",
			"ingredients": []any{map[string]any{"foodId": fridge[0].ID, "grams": 100}, map[string]any{"foodId": fridge[1].ID, "grams": 100},
				map[string]any{"foodId": fridge[2].ID, "grams": 60}, map[string]any{"foodId": fridge[3].ID, "grams": 60}, extra},
			"steps":  []string{"Toast the bread.", "Scramble the eggs with the spinach and cottage cheese in the oil."},
			"onHand": onHand}
	}
	searches := []any{}
	for _, f := range fridge {
		searches = append(searches, "search_foods", map[string]any{"query": f.Name})
	}
	model.script = []coach.Message{
		calls(append(searches, "search_foods", map[string]any{"query": "Extra Virgin Olive Oil"},
			"search_foods", map[string]any{"query": "Chicken Breast, cooked"})...),
		calls("show_recipe", card(map[string]any{"foodId": chicken["id"], "grams": 50})),
		calls("show_recipe", card(map[string]any{"foodId": oil["id"], "grams": 5})),
		{Role: "assistant", Content: "A protein-rich breakfast from what you have."},
	}
	a := alice.ask("I have eggs, cottage cheese, spinach, and whole-wheat toast. Give me a breakfast recipe.")
	if a.status != http.StatusOK || a.err != "" {
		t.Fatalf("answer %+v", a)
	}
	if rejected := toolResults(model.calls[2])[6]; !strings.Contains(rejected, "is not one the user has") || !strings.Contains(rejected, "call show_recipe again") {
		t.Errorf("chicken is not in the fridge: %q", rejected)
	}
	if shown := toolResults(model.calls[3])[7]; !strings.Contains(shown, "It uses the user's eggs, cottage cheese, spinach, whole-wheat toast;") {
		t.Errorf("the result must name the foods used: %q", shown)
	}
	var recipeSteps []any
	for _, s := range a.steps {
		if s["name"] == "show_recipe" && s["done"] == true {
			recipeSteps = append(recipeSteps, s["ok"])
		}
	}
	if fmt.Sprint(recipeSteps) != "[false true]" {
		t.Errorf("show_recipe steps ok: %v", recipeSteps)
	}

	recipe, _ := a.done["recipe"].(map[string]any)
	ingredients, _ := recipe["ingredients"].([]any)
	if recipe["mealType"] != "breakfast" || fmt.Sprint(recipe["onHand"]) != "[eggs cottage cheese spinach whole-wheat toast]" ||
		len(ingredients) != 5 || len(recipe["steps"].([]any)) != 2 {
		t.Fatalf("recipe card: %v", recipe)
	}
	for i, in := range ingredients {
		pantry, has := in.(map[string]any)["pantry"]
		if want := i == 4; (want && pantry != true) || (!want && has) {
			t.Errorf("ingredient %d: %v", i, in)
		}
	}
	if got := num(recipe, "total", "caloriesKcal"); math.Abs(got-kcal) > 0.2 {
		t.Errorf("total %.1f kcal, want %.1f", got, kcal)
	}
	stored := alice.history()[1].(map[string]any)["recipe"].(map[string]any)
	if len(stored["onHand"].([]any)) != 4 {
		t.Fatalf("stored recipe: %v", stored)
	}

	// Add to today logs every ingredient, the pantry oil too.
	res, body = alice.do("GET", "/api/daily-summary", nil)
	expectStatus(t, res, http.StatusOK, body)
	today := body["date"].(string)
	before := mealSubtotal(body, "breakfast")
	res, body = alice.do("POST", fmt.Sprintf("/api/coach/messages/%.0f/log", a.done["id"]), nil)
	expectStatus(t, res, http.StatusCreated, body)
	if entries := body["entries"].([]any); len(entries) != 5 {
		t.Fatalf("logged %v", entries)
	}
	if added := mealSubtotal(alice.summary(today), "breakfast") - before; math.Abs(added-kcal) > 0.2 {
		t.Errorf("breakfast grew by %.1f kcal, want %.1f", added, kcal)
	}
}

func TestCoachChecksToolCalls(t *testing.T) {
	model := &fakeModel{}
	e := setup(t, withCoach(model))
	alice, bob := e.newClient(), e.newClient()
	alice.register(e.uniqueEmail("tools-a"))
	bobID := bob.register(e.uniqueEmail("tools-b"))
	res, body := alice.do("PUT", "/api/profile", validProfile())
	expectStatus(t, res, http.StatusOK, body)
	// On an empty day, lunch can exceed one third of the daily target by 30%.
	lunchLimit := num(body, "profile", "targetCalories") / 3 * 1.3
	secret := models.Food{Name: fmt.Sprintf("Bob secret %d", time.Now().UnixNano()), OwnerUserID: &bobID,
		Nutrition: models.Macros{CaloriesKcal: 100}}
	if err := e.db.Create(&secret).Error; err != nil {
		t.Fatal(err)
	}
	oats := alice.catalogFood("Rolled Oats")["id"]
	chicken := alice.catalogFood("Chicken Breast, cooked")["id"]

	noLanguage := recipeArgs("No language", oats, 80, "lunch")
	noLanguage["language"] = " "
	model.script = []coach.Message{
		calls("search_foods", map[string]any{"query": "Rolled Oats"}, "search_foods", map[string]any{"query": " "},
			"search_foods", map[string]any{"query": "zzqx"}, "search_foods", map[string]any{"query": "oats rolled"}),
		calls(
			"show_recipe", recipeArgs("Ghost", 999999999, 80, "lunch"),
			"show_recipe", recipeArgs("Unsearched", chicken, 80, "lunch"),
			"show_recipe", recipeArgs("Stolen", secret.ID, 80, "lunch"),
			"show_recipe", recipeArgs("Huge", oats, 5000, "lunch"),
			"show_recipe", recipeArgs("Big lunch", oats, 400, "lunch"), // 1556 kcal
			"show_recipe", map[string]any{"name": "Twice", "mealType": "lunch", "minutes": 5, "language": "Romanian", "steps": []string{"Mix."},
				"ingredients": []any{map[string]any{"foodId": oats, "grams": 50}, map[string]any{"foodId": oats, "grams": 10}}},
			"show_recipe", recipeArgs("Brunch", oats, 80, "brunch"),
			"show_recipe", noLanguage,
			"show_recipe", map[string]any{"name": "Broken"},
			"order_pizza", map[string]any{},
			"show_recipe", recipeArgs("Oats", oats, 80, "lunch"),
			"show_recipe", recipeArgs("Second", oats, 80, "lunch"),
		),
		{Role: "assistant", Content: "Here you go."},
	}
	a := alice.ask("Ce mănânc la prânz?")
	if a.status != http.StatusOK || a.err != "" {
		t.Fatalf("answer %+v", a)
	}
	searched := toolResults(model.calls[1])
	if !strings.Contains(searched[1], "query is required") {
		t.Errorf("empty search: %q", searched[1])
	}
	// The fuzzy search always finds something; only foods named like the
	// query's first word are offered, or the model takes beef for berries.
	if !strings.HasPrefix(searched[2], "No foods found") {
		t.Errorf("unrelated foods offered: %q", searched[2])
	}
	for _, line := range strings.Split(strings.TrimSpace(searched[3]), "\n") {
		if !strings.Contains(strings.ToLower(line), "oat") {
			t.Errorf("search for oats offered %q", line)
		}
	}
	results := toolResults(model.calls[2])[4:] // after the four search results
	if len(results) != 12 {
		t.Fatalf("every call needs a result: %q", results)
	}
	// Only foods this question's searches returned may go on the card: the
	// model invents ids otherwise.
	for i, want := range []string{"food 999999999 not found", fmt.Sprintf("food %.0f not found", chicken), "not found", "grams", fmt.Sprintf("keep a lunch under %.0f kcal", lunchLimit), "listed twice", "mealType", "language", "Error", "unknown tool", "Shown", "one recipe"} {
		if !strings.Contains(results[i], want) {
			t.Errorf("result %d = %q, want it to mention %q", i, results[i], want)
		}
	}
	if !strings.Contains(results[0], "call show_recipe again.") {
		t.Errorf("errors must ask for a retry: %q", results[0])
	}
	// The text comes right after this result. Told "reply in the language of
	// the user's message", the model answered English questions in Dutch;
	// naming the language it gave keeps it.
	if !strings.Contains(results[10], "do not list") || !strings.HasSuffix(results[10], "Reply in Romanian.") {
		t.Errorf("success must say the card lists the ingredients, then name the reply language: %q", results[10])
	}
	// Failed calls show as such in the chat; the model is retrying them.
	ended := map[string]any{}
	for _, s := range a.steps {
		if s["done"] == true {
			ended[fmt.Sprint(s["input"])] = s
		}
	}
	for input, ok := range map[string]bool{"zzqx": false, "Ghost": false, "Oats": true, "Second": false} {
		if step, _ := ended[input].(map[string]any); step == nil || step["ok"] != ok {
			t.Errorf("step %q: %v, want ok=%v", input, step, ok)
		}
	}
	if step, _ := ended["zzqx"].(map[string]any); step == nil || step["result"] != "no match" {
		t.Errorf("an empty search shows no match: %v", step)
	}

	if recipe, _ := a.done["recipe"].(map[string]any); recipe["name"] != "Oats" {
		t.Fatalf("only the valid recipe may reach the card: %v", a.done)
	}
}
