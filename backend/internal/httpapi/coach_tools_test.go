package httpapi

import "testing"

func TestFoodKey(t *testing.T) {
	for query, want := range map[string]string{
		"rice white long grain": "rice",
		"Tomatoes":              "tomato",
		"berries":               "berr", // matches Blueberries and Strawberry
		"eggs":                  "egg",
		"egg whole":             "egg",
		"chicken breast cooked": "chicken",
		"oats rolled":           "oat",
		"Greek yogurt":          "greek", // not "gre", which matches Green onion
		"bass":                  "bass",
		"  ":                    "",
	} {
		if got := foodKey(query); got != want {
			t.Errorf("foodKey(%q) = %q, want %q", query, got, want)
		}
	}
}
