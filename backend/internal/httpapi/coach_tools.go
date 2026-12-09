package httpapi

// The Coach's tools (US-16): the model looks up real foods, then shows one
// recipe card. Both only read data. The model's arguments are untrusted input,
// so every one is checked here; a bad call gets an "Error: ..." result the
// model can read and correct.

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/dietnow/backend/internal/coach"
	"github.com/dietnow/backend/internal/models"
	"github.com/dietnow/backend/internal/nutrition"
)

// coachTools are offered on every question; the model decides if it needs them.
var coachTools = []coach.Tool{
	{
		Name:        "search_foods",
		Description: "Search the USDA food database for one food. Returns up to 8 close matches with id and nutrition per 100 g; they may include other foods with similar words. If none fits, search again with other words.",
		Parameters: json.RawMessage(`{"type":"object","additionalProperties":false,"required":["query"],"properties":{
			"query":{"type":"string","description":"one specific food in English, food first then details, e.g. rice white long grain, chicken breast cooked, egg whole (not a group like vegetables)"}}}`),
	},
	{
		Name:        "show_recipe",
		Description: "Show the user one recipe card they can log or save. Use only food ids from search_foods; the app computes the nutrition.",
		Parameters: json.RawMessage(`{"type":"object","additionalProperties":false,"required":["name","mealType","minutes","ingredients","steps"],"properties":{
			"name":{"type":"string"},
			"mealType":{"type":"string","enum":["breakfast","lunch","dinner","snack"]},
			"minutes":{"type":"integer","description":"total time to make it"},
			"ingredients":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["foodId","grams"],"properties":{
				"foodId":{"type":"integer"},"grams":{"type":"number"}}}},
			"steps":{"type":"array","items":{"type":"string"}}}}`),
	},
}

// Few results keep the tool reply, and so the next request, small.
const foodSearchLimit = 8

// coachTurn runs the tools for one question. It remembers the foods its
// searches returned, since a recipe may only use those: left free, the model
// invents food ids. Search applies the user's food visibility, so found foods
// are always ones the user may see.
type coachTurn struct {
	s      *server
	userID uint
	// kcalLeft is what is left of today's calories. Zero or less turns the
	// size check off: no targets yet, or the day is already over them.
	kcalLeft float64
	found    map[uint]models.Food
	recipe   *models.Recipe
}

// run executes one tool call and returns its result for the model.
func (t *coachTurn) run(ctx context.Context, call coach.ToolCall) string {
	switch call.Function.Name {
	case "search_foods":
		return t.searchFoods(ctx, call.Function.Arguments)
	case "show_recipe":
		out := t.showRecipe(call.Function.Arguments)
		if t.recipe == nil { // without this nudge the model often gives up and answers without a card
			out += " Fix it and call show_recipe again."
		}
		return out
	}
	return "Error: unknown tool " + call.Function.Name
}

func (t *coachTurn) searchFoods(ctx context.Context, args string) string {
	var in struct {
		Query string `json:"query"`
	}
	if err := json.Unmarshal([]byte(args), &in); err != nil || strings.TrimSpace(in.Query) == "" {
		return "Error: query is required."
	}
	// The typo-tolerant search always returns its closest foods, related or
	// not, and the model takes beef for berries. So fetch extra and keep only
	// names with the queried food in them.
	foods, err := t.s.foods.Search(ctx, t.userID, in.Query, 3*foodSearchLimit)
	if err != nil {
		t.s.log.Error("coach search foods", "err", err)
		return "Error: the food search failed."
	}
	key := foodKey(in.Query)
	if t.found == nil {
		t.found = map[uint]models.Food{}
	}
	var b strings.Builder
	shown := 0
	for _, f := range foods {
		if shown == foodSearchLimit {
			break
		}
		if !strings.Contains(strings.ToLower(f.Name), key) {
			continue
		}
		shown++
		t.found[f.ID] = f
		n := f.Nutrition
		fmt.Fprintf(&b, "id %d: %s, per 100 g: %.0f kcal, protein %.1f g, carbs %.1f g, fat %.1f g\n",
			f.ID, f.Name, n.CaloriesKcal, n.ProteinG, n.CarbsG, n.FatG)
	}
	if shown == 0 {
		return fmt.Sprintf("No foods found for %q. Try another English name.", in.Query)
	}
	return b.String()
}

// foodKey is the food a query names: its first word in lower case, without a
// plural ending ("berries" -> "berr", "tomatoes" -> "tomato", "eggs" -> "egg"),
// so it matches the singular too.
func foodKey(query string) string {
	words := strings.FieldsFunc(strings.ToLower(query), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) })
	if len(words) == 0 {
		return ""
	}
	w := words[0]
	switch {
	case strings.HasSuffix(w, "ies"):
		return strings.TrimSuffix(w, "ies")
	case strings.HasSuffix(w, "oes"):
		return strings.TrimSuffix(w, "es")
	case strings.HasSuffix(w, "s") && !strings.HasSuffix(w, "ss"):
		return strings.TrimSuffix(w, "s")
	}
	return w
}

// Recipe card limits: enough for a home meal, small enough for a card.
const (
	maxRecipeName    = 100
	maxRecipeMinutes = 240
	maxRecipeItems   = 15
)

func (t *coachTurn) showRecipe(args string) string {
	if t.recipe != nil {
		return "Error: only one recipe per answer, and one is already shown."
	}
	var in struct {
		Name        string          `json:"name"`
		MealType    models.MealType `json:"mealType"`
		Minutes     int             `json:"minutes"`
		Ingredients []struct {
			FoodID uint    `json:"foodId"`
			Grams  float64 `json:"grams"`
		} `json:"ingredients"`
		Steps []string `json:"steps"`
	}
	if err := json.Unmarshal([]byte(args), &in); err != nil {
		return "Error: arguments do not match show_recipe."
	}
	name := strings.TrimSpace(in.Name)
	switch {
	case name == "" || utf8.RuneCountInString(name) > maxRecipeName:
		return fmt.Sprintf("Error: name must be 1-%d characters.", maxRecipeName)
	case !in.MealType.Valid():
		return "Error: mealType must be breakfast, lunch, dinner or snack."
	case in.Minutes < 1 || in.Minutes > maxRecipeMinutes:
		return fmt.Sprintf("Error: minutes must be 1-%d.", maxRecipeMinutes)
	case len(in.Ingredients) == 0 || len(in.Ingredients) > maxRecipeItems:
		return fmt.Sprintf("Error: give 1-%d ingredients.", maxRecipeItems)
	case len(in.Steps) == 0 || len(in.Steps) > maxRecipeItems:
		return fmt.Sprintf("Error: give 1-%d steps.", maxRecipeItems)
	}

	recipe := models.Recipe{Name: name, MealType: in.MealType, Minutes: in.Minutes, Steps: in.Steps}
	var total Totals
	for _, item := range in.Ingredients {
		if !nutrition.ValidPortion(item.Grams) {
			return fmt.Sprintf("Error: grams of food %d must be more than 0 and at most %.0f.", item.FoodID, nutrition.MaxPortionG)
		}
		food, ok := t.found[item.FoodID]
		if !ok {
			return fmt.Sprintf("Error: food %d not found in this answer's search_foods results; search for it first.", item.FoodID)
		}
		recipe.Ingredients = append(recipe.Ingredients, models.RecipeIngredient{FoodID: food.ID, Name: food.Name, Grams: item.Grams})
		total.add(nutrition.Scale(food.Nutrition, item.Grams))
	}
	recipe.Total = models.NutritionSnapshot(total.rounded())
	// 10% slack: portions in round grams rarely land exactly on the budget.
	if t.kcalLeft > 0 && recipe.Total.CaloriesKcal > t.kcalLeft*1.1 {
		return fmt.Sprintf("Error: this recipe is %.0f kcal, but only %.0f kcal are left today; use smaller portions.",
			recipe.Total.CaloriesKcal, t.kcalLeft)
	}
	t.recipe = &recipe
	// The model writes its text after this, so it quotes our numbers, not its own guess.
	return fmt.Sprintf("Shown: %s, %.0f kcal, protein %.0f g, carbs %.0f g, fat %.0f g. Now reply in the language of the user's latest message.",
		name, recipe.Total.CaloriesKcal, recipe.Total.ProteinG, recipe.Total.CarbsG, recipe.Total.FatG)
}

// recipeNote sums up a stored recipe card in one line for the model, so a
// follow-up like "make it without chicken" knows what was shown.
func recipeNote(r models.Recipe) string {
	items := make([]string, len(r.Ingredients))
	for i, in := range r.Ingredients {
		items[i] = fmt.Sprintf("%s %.0f g", in.Name, in.Grams)
	}
	return fmt.Sprintf("%s (%s, %.0f kcal): %s", r.Name, r.MealType, r.Total.CaloriesKcal, strings.Join(items, ", "))
}
