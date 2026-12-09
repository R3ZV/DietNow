package httpapi

// The Coach's tools (US-16): the model looks up real foods, then shows one
// recipe card. Both only read data. The model's arguments are untrusted input,
// so every one is checked here; a bad call gets an "Error: ..." result the
// model can read and correct.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/dietnow/backend/internal/coach"
	"github.com/dietnow/backend/internal/models"
	"github.com/dietnow/backend/internal/nutrition"
	"github.com/dietnow/backend/internal/repository"
)

// coachTools are offered on every question; the model decides if it needs them.
var coachTools = []coach.Tool{
	{
		Name:        "search_foods",
		Description: "Search the food database by English name. Returns up to 8 foods with id and nutrition per 100 g.",
		Parameters: json.RawMessage(`{"type":"object","additionalProperties":false,"required":["query"],"properties":{
			"query":{"type":"string","description":"English food name, e.g. chicken breast"}}}`),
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

// coachTurn runs the tools for one question and keeps the recipe it showed.
type coachTurn struct {
	s      *server
	userID uint
	recipe *models.Recipe
}

// run executes one tool call and returns its result for the model.
func (t *coachTurn) run(ctx context.Context, call coach.ToolCall) string {
	switch call.Function.Name {
	case "search_foods":
		return t.searchFoods(ctx, call.Function.Arguments)
	case "show_recipe":
		return t.showRecipe(ctx, call.Function.Arguments)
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
	foods, err := t.s.foods.Search(ctx, t.userID, in.Query, foodSearchLimit)
	if err != nil {
		t.s.log.Error("coach search foods", "err", err)
		return "Error: the food search failed."
	}
	if len(foods) == 0 {
		return fmt.Sprintf("No foods found for %q. Try a simpler English name.", in.Query)
	}
	var b strings.Builder
	for _, f := range foods {
		n := f.Nutrition
		fmt.Fprintf(&b, "id %d: %s, per 100 g: %.0f kcal, protein %.1f g, carbs %.1f g, fat %.1f g\n",
			f.ID, f.Name, n.CaloriesKcal, n.ProteinG, n.CarbsG, n.FatG)
	}
	return b.String()
}

// Recipe card limits: enough for a home meal, small enough for a card.
const (
	maxRecipeName    = 100
	maxRecipeMinutes = 240
	maxRecipeItems   = 15
)

func (t *coachTurn) showRecipe(ctx context.Context, args string) string {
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
		food, err := t.s.foods.GetVisible(ctx, t.userID, item.FoodID)
		if errors.Is(err, repository.ErrNotFound) {
			return fmt.Sprintf("Error: food %d not found; use ids from search_foods.", item.FoodID)
		}
		if err != nil {
			t.s.log.Error("coach load food", "err", err)
			return "Error: could not load the foods."
		}
		recipe.Ingredients = append(recipe.Ingredients, models.RecipeIngredient{FoodID: food.ID, Name: food.Name, Grams: item.Grams})
		total.add(nutrition.Scale(food.Nutrition, item.Grams))
	}
	recipe.Total = models.NutritionSnapshot(total.rounded())
	t.recipe = &recipe
	// The model writes its text after this, so it quotes our numbers, not its own guess.
	return fmt.Sprintf("Shown: %s, %.0f kcal, protein %.0f g, carbs %.0f g, fat %.0f g.",
		name, recipe.Total.CaloriesKcal, recipe.Total.ProteinG, recipe.Total.CarbsG, recipe.Total.FatG)
}

// recipeNote sums up a stored recipe card in one line for the model's history,
// so a follow-up like "make it without chicken" knows what was shown.
func recipeNote(r models.Recipe) string {
	items := make([]string, len(r.Ingredients))
	for i, in := range r.Ingredients {
		items[i] = fmt.Sprintf("%s %.0f g", in.Name, in.Grams)
	}
	return fmt.Sprintf("[Recipe card shown: %s (%s, %.0f kcal): %s]", r.Name, r.MealType, r.Total.CaloriesKcal, strings.Join(items, ", "))
}
