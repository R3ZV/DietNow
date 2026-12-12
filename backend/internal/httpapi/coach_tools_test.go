package httpapi

import (
	"fmt"
	"testing"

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
