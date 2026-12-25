package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/dietnow/backend/internal/coach"
	"github.com/dietnow/backend/internal/models"
)

func TestNameMatches(t *testing.T) {
	for _, c := range []struct {
		name, query string
		want        bool
	}{
		{"Rice, white, long grain, unenriched, raw", "rice white long grain", true},
		{"Yogurt, Greek, plain, nonfat", "Greek yogurt", true}, // any order
		{"Tomatoes, canned, red, ripe, diced", "tomato", true},
		{"Tomato sauce", "tomatoes", true}, // plural endings dropped
		{"Blueberries", "berries", true},
		{"Strawberry, raw", "berries", true},
		{"Eggs, Grade A, Large, egg whole", "eggs", true},
		{"Bass, striped", "bass", true},
		// Every word must be in the name: "cooked rice" used to match cooked chicken.
		{"Chicken Breast, cooked", "cooked rice", false},
		{"Beans, baked, canned, vegetarian", "vegetables", false},
		{"Green onion, raw", "greek yogurt", false},
		{"Anything", "  ", true},
	} {
		if got := nameMatches(c.name, c.query); got != c.want {
			t.Errorf("nameMatches(%q, %q) = %v, want %v", c.name, c.query, got, c.want)
		}
	}
}

func TestWithoutAmount(t *testing.T) {
	for item, want := range map[string]string{
		" 3 eggs ":           "eggs",
		"some potatoes":      "potatoes",
		"a can of tuna":      "tuna",
		"2 cans of tomatoes": "tomatoes",
		"200g rice":          "rice",
		"3 ouă":              "ouă",
		"chicken breast":     "chicken breast",
		"olive oil":          "olive oil",
		"a":                  "a", // only an amount: kept
		"some":               "some",
	} {
		if got := withoutAmount(item); got != want {
			t.Errorf("withoutAmount(%q) = %q, want %q", item, got, want)
		}
	}
}

func TestIsPantryStaple(t *testing.T) {
	for name, want := range map[string]bool{
		"Salt, table":                     true,
		"Spices, pepper, black":           true,
		"Oil, olive, salad or cooking":    true,
		"Extra Virgin Olive Oil":          true,
		"Water, tap, drinking":            true,
		"Vinegar, cider":                  true,
		"Tuna, light, canned in oil":      false, // a staple word after the first comma
		"Peanuts, all types, oil-roasted": false,
		"Watermelon, raw":                 false, // not a whole word
		"Butter, salted":                  false,
		"Peppers, sweet, red, raw":        false,
		"Egg, whole, raw":                 false,
		"Cheese, cottage":                 false,
	} {
		if got := isPantryStaple(name); got != want {
			t.Errorf("isPantryStaple(%q) = %v, want %v", name, got, want)
		}
	}
}

const fridgeQuestion = "I have eggs, cottage cheese, spinach, and whole-wheat toast. Give me a breakfast recipe."

// fridgeTurn is a turn whose searches found the fridge foods, two staples and
// chicken. Without a calorie target the size check is off.
func fridgeTurn(question string) *coachTurn {
	found := map[uint]models.Food{}
	for id, name := range map[uint]string{1: "Egg, whole, raw", 2: "Cheese, cottage", 3: "Spinach, raw", 4: "Bread, whole-wheat",
		5: "Oil, olive, salad or cooking", 6: "Salt, table", 7: "Chicken Breast, cooked"} {
		found[id] = models.Food{ID: id, Name: name, Nutrition: models.Macros{CaloriesKcal: 100, ProteinG: 10, CarbsG: 10, FatG: 5}}
	}
	return &coachTurn{question: question, found: found, onStep: func(step) {}}
}

// fridgeArgs is a show_recipe call: ingredients as food id -> grams pairs,
// onHand as item -> food id pairs (left out when empty).
func fridgeArgs(ingredients [][2]float64, onHand ...any) string {
	items := []map[string]any{}
	for _, in := range ingredients {
		items = append(items, map[string]any{"foodId": in[0], "grams": in[1]})
	}
	args := map[string]any{"language": "English", "name": "Scramble", "mealType": "breakfast", "minutes": 12,
		"ingredients": items, "steps": []string{"Cook."}}
	if len(onHand) > 0 {
		var list []map[string]any
		for i := 0; i+1 < len(onHand); i += 2 {
			list = append(list, map[string]any{"item": onHand[i], "foodId": onHand[i+1]})
		}
		args["onHand"] = list
	}
	b, _ := json.Marshal(args)
	return string(b)
}

var fridgeCard = [][2]float64{{1, 100}, {2, 100}, {3, 60}, {4, 60}, {5, 5}, {6, 1}}

func TestShowRecipeOnHand(t *testing.T) {
	all4 := []any{"eggs", 1, "cottage cheese", 2, "spinach", 3, "whole-wheat toast", 4}
	sixteen := []any{}
	for i := 0; i < 16; i++ {
		sixteen = append(sixteen, "eggs", 1)
	}
	for _, c := range []struct {
		name, question, args, want string
	}{
		{"bacon is not in the message", fridgeQuestion, fridgeArgs(fridgeCard, append([]any{"bacon", 1}, all4[2:]...)...),
			`Error: "bacon" is not in the user's message; in onHand give only foods the user said they have, in their own words.`},
		{"onHand food not on the card", fridgeQuestion, fridgeArgs([][2]float64{{1, 100}, {2, 100}, {4, 60}}, all4...),
			"Error: onHand food 3 is not on the card; give the id of the card food that uses \"spinach\"."},
		{"unlisted food", fridgeQuestion, fridgeArgs(append(fridgeCard, [2]float64{7, 50}), all4...),
			"Error: food 7 (Chicken Breast, cooked) is not one the user has; use only the foods they listed, plus salt, spices, oil, water or vinegar."},
		{"only staples", "I have olive oil and salt. Breakfast?", fridgeArgs([][2]float64{{5, 5}, {6, 1}}, "olive oil", 5, "salt", 6),
			errTooLittleOnHand},
		{"twice", fridgeQuestion, fridgeArgs(fridgeCard, "eggs", 1, "Eggs", 2), `Error: "Eggs" is in onHand twice.`},
		{"blank item", fridgeQuestion, fridgeArgs(fridgeCard, "  ", 1), "Error: each onHand item must be 1-40 characters."},
		{"long item", fridgeQuestion, fridgeArgs(fridgeCard, strings.Repeat("e", 41), 1), "Error: each onHand item must be 1-40 characters."},
		{"too many", fridgeQuestion, fridgeArgs(fridgeCard, sixteen...), "Error: give at most 15 onHand foods."},
	} {
		turn := fridgeTurn(c.question)
		if got := turn.showRecipe(c.args); got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
		if turn.recipe != nil {
			t.Errorf("%s: a rejected call must show no card", c.name)
		}
	}
}

func TestShowRecipeFridgeCard(t *testing.T) {
	turn := fridgeTurn(fridgeQuestion)
	got := turn.showRecipe(fridgeArgs(fridgeCard, "eggs", 1, "cottage cheese", 2, "spinach", 3, "whole-wheat toast", 4))
	if !strings.HasPrefix(got, "Shown:") || !strings.HasSuffix(got, "Reply in English.") ||
		!strings.Contains(got, "It uses the user's eggs, cottage cheese, spinach, whole-wheat toast;") {
		t.Fatalf("result %q", got)
	}
	r := turn.recipe
	if r == nil || strings.Join(r.OnHand, "|") != "eggs|cottage cheese|spinach|whole-wheat toast" {
		t.Fatalf("recipe %+v", r)
	}
	for _, in := range r.Ingredients {
		if want := in.FoodID >= 5; in.Pantry != want {
			t.Errorf("food %d pantry %v, want %v", in.FoodID, in.Pantry, want)
		}
	}
}

func TestShowRecipeOnHandAccepts(t *testing.T) {
	for _, c := range []struct{ name, question, args string }{
		// The model names the language; the card does not detect it.
		{"Romanian", "Am ouă și spanac. Vreau un mic dejun.", fridgeArgs([][2]float64{{1, 100}, {3, 60}}, "ouă", 1, "spanac", 3)},
		{"singular of a plural", fridgeQuestion, fridgeArgs([][2]float64{{1, 100}}, "egg", 1)},
		{"amount left in", "I have 3 eggs. Give me a breakfast recipe.", fridgeArgs([][2]float64{{1, 100}}, "3 eggs", 1)},
	} {
		if got := fridgeTurn(c.question).showRecipe(c.args); !strings.HasPrefix(got, "Shown:") {
			t.Errorf("%s: %q", c.name, got)
		}
	}
}

// Without onHand a card is as before: no fridge keys in its JSON.
func TestShowRecipeWithoutOnHand(t *testing.T) {
	turn := fridgeTurn("Breakfast idea?")
	if got := turn.showRecipe(fridgeArgs(append(fridgeCard, [2]float64{7, 50}))); !strings.HasPrefix(got, "Shown:") ||
		strings.Contains(got, "It uses the user's") {
		t.Fatalf("result %q", got)
	}
	if turn.recipe.OnHand != nil {
		t.Errorf("onHand %v", turn.recipe.OnHand)
	}
	b, _ := json.Marshal(turn.recipe)
	if strings.Contains(string(b), "onHand") || strings.Contains(string(b), "pantry") {
		t.Errorf("json %s", b)
	}
}

func TestCoachTurnRunNudge(t *testing.T) {
	run := func(question, args string) string {
		return fridgeTurn(question).run(context.Background(), coach.NewToolCall("c1", "show_recipe", args))
	}
	// Too little for a meal: the model must ask for more foods, not retry.
	if got := run("I have olive oil and salt. Breakfast?", fridgeArgs([][2]float64{{5, 5}, {6, 1}}, "olive oil", 5, "salt", 6)); got != errTooLittleOnHand {
		t.Errorf("only staples: %q", got)
	}
	if got := run(fridgeQuestion, fridgeArgs(append(fridgeCard, [2]float64{7, 50}), "eggs", 1)); !strings.HasSuffix(got, "Fix it and call show_recipe again.") {
		t.Errorf("unlisted food: %q", got)
	}
}

func TestShowRecipeSchemaOnHand(t *testing.T) {
	for _, tool := range coachTools {
		if tool.Name != "show_recipe" {
			continue
		}
		var schema struct {
			Required   []string                   `json:"required"`
			Properties map[string]json.RawMessage `json:"properties"`
		}
		if err := json.Unmarshal(tool.Parameters, &schema); err != nil {
			t.Fatal(err)
		}
		// Strict tools need every property in required: onHand is an empty
		// array for an ordinary recipe.
		if _, ok := schema.Properties["onHand"]; !ok || !slices.Contains(schema.Required, "onHand") {
			t.Errorf("onHand must be a required property: %s", tool.Parameters)
		}
		if !strings.Contains(tool.Description, "Give onHand") {
			t.Errorf("description %q", tool.Description)
		}
		return
	}
	t.Fatal("no show_recipe tool")
}

func TestPickFoods(t *testing.T) {
	foods := func(names ...string) []models.Food {
		out := make([]models.Food, len(names))
		for i, n := range names {
			out[i] = models.Food{Name: n}
		}
		return out
	}
	names := func(fs []models.Food) string {
		out := make([]string, len(fs))
		for i, f := range fs {
			out[i] = f.Name
		}
		return fmt.Sprint(out)
	}
	found := foods("Flour, rice, white", "Rice, white, long grain", "Brown rice, puffed", "Chicken Breast, cooked",
		"Restaurant, Chinese, fried rice", "Rice, black")
	for _, c := range []struct {
		query     string
		found     []models.Food
		want      string
		processed bool
	}{
		// The model put rice flour and restaurant fried rice in "chicken and rice".
		{"rice", found, "[Rice, white, long grain Rice, black]", false},
		{"rice flour", found, "[Flour, rice, white]", false}, // asked for by name
		{"egg whole", foods("Egg, whole, dried", "Egg, whole, raw, frozen, pasteurized"), "[Egg, whole, raw, frozen, pasteurized]", false},
		// No plain form: offered but flagged, so the model can change the dish
		// (it called quinoa flour "quinoa").
		{"quinoa", foods("Flour, quinoa", "Quinoa, puffed"), "[Flour, quinoa Quinoa, puffed]", true},
		{"zzqx", found, "[]", false},
		{"food", foods("food 1", "food 2", "food 3", "food 4", "food 5", "food 6", "food 7", "food 8", "food 9"),
			"[food 1 food 2 food 3 food 4 food 5 food 6 food 7 food 8]", false}, // at most foodSearchLimit
	} {
		got, processed := pickFoods(c.found, c.query)
		if names(got) != c.want || processed != c.processed {
			t.Errorf("pickFoods(%q) = %s, %v; want %s, %v", c.query, names(got), processed, c.want, c.processed)
		}
	}
}

// Groq sends the tools as strict functions, which it rejects unless every
// object lists all of its properties in required (an optional one would fail
// every Coach request with a 400).
func TestCoachToolsAreStrictSchemas(t *testing.T) {
	var check func(path string, schema map[string]any)
	check = func(path string, schema map[string]any) {
		if props, ok := schema["properties"].(map[string]any); ok {
			if schema["additionalProperties"] != false {
				t.Errorf("%s: additionalProperties must be false", path)
			}
			required, _ := schema["required"].([]any)
			for name, prop := range props {
				if !slices.Contains(required, any(name)) {
					t.Errorf("%s: property %q is not in required", path, name)
				}
				if sub, ok := prop.(map[string]any); ok {
					check(path+"."+name, sub)
				}
			}
		}
		if items, ok := schema["items"].(map[string]any); ok {
			check(path+"[]", items)
		}
	}
	for _, tool := range coachTools {
		var schema map[string]any
		if err := json.Unmarshal(tool.Parameters, &schema); err != nil {
			t.Fatalf("%s: %v", tool.Name, err)
		}
		check(tool.Name, schema)
	}
}

// US-22: a card must fit what is left of the calories and of every macro.
func TestShowRecipeFitsRemaining(t *testing.T) {
	bowl := models.Food{ID: 7, Name: "Bowl", Nutrition: models.Macros{CaloriesKcal: 200, ProteinG: 20, CarbsG: 20, FatG: 4}}
	oil := models.Food{ID: 5, Name: "Oil, olive", Nutrition: models.Macros{FatG: 100}} // USDA lists no energy for it
	for _, c := range []struct {
		name  string
		left  Totals
		items [][2]float64
		want  string
		over  string
	}{
		{"fits", Totals{910, 79, 110, 35}, [][2]float64{{7, 300}}, "Shown:", "[]"},
		{"just over the calories left", Totals{590, 79, 110, 35}, [][2]float64{{7, 300}}, "under 590 kcal", ""},
		{"hidden oil energy", Totals{620, 79, 110, 90}, [][2]float64{{7, 300}, {5, 10}}, "under 620 kcal", ""},
		{"protein", Totals{910, 50, 110, 35}, [][2]float64{{7, 300}}, "60 g protein, but only 50 g protein is left", ""},
		{"fat", Totals{910, 79, 110, 10}, [][2]float64{{7, 300}}, "12 g fat, but only 10 g fat is left", ""},
		// No meal has zero fat: a used-up target is said on the card instead.
		{"fat used up", Totals{910, 79, 110, -3}, [][2]float64{{7, 300}}, "Shown:", "[fat]"},
		{"calories used up", Totals{-20, 79, 110, 35}, [][2]float64{{7, 300}}, "Shown:", "[calories]"},
	} {
		left := c.left
		turn := &coachTurn{question: "Dinner?", kcalTarget: 2700, remaining: &left, found: map[uint]models.Food{7: bowl, 5: oil}}
		got := turn.showRecipe(fridgeArgs(c.items))
		if !strings.Contains(got, c.want) {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
		if (turn.recipe != nil) != (c.over != "") {
			t.Errorf("%s: card %v", c.name, turn.recipe)
		} else if turn.recipe != nil && fmt.Sprint(turn.recipe.Budget.Over) != c.over {
			t.Errorf("%s: over %v, want %s", c.name, turn.recipe.Budget.Over, c.over)
		}
	}
}
