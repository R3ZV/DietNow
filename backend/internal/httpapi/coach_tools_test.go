package httpapi

import "testing"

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
