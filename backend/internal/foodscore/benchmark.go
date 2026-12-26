package foodscore

import "github.com/dietnow/backend/internal/models"

// categoryBenchmarks maps a USDA food category to the curated food that shows
// what a high score looks like in it. Estimated foods are compared with it.
var categoryBenchmarks = map[string]string{
	"Baked Products":                    "whole-wheat-bread",
	"Beef Products":                     "chicken-breast-cooked",
	"Cereal Grains and Pasta":           "oats",
	"Dairy and Egg Products":            "yogurt-plain",
	"Fats and Oils":                     "evoo",
	"Finfish and Shellfish Products":    "salmon",
	"Fruits and Fruit Juices":           "blueberries",
	"Lamb, Veal, and Game Products":     "chicken-breast-cooked",
	"Legumes and Legume Products":       "lentils",
	"Nut and Seed Products":             "walnuts",
	"Pork Products":                     "chicken-breast-cooked",
	"Poultry Products":                  "chicken-breast-cooked",
	"Sausages and Luncheon Meats":       "chicken-breast-cooked",
	"Sweets":                            "blueberries",
	"Vegetables and Vegetable Products": "broccoli",
}

// benchmarkKey picks the food an estimated score is compared with: the best of
// its category or, without one, a food from the other end of the scale.
func benchmarkKey(f models.Food, tier Tier) string {
	if key, ok := categoryBenchmarks[f.FoodCategory]; ok {
		return key
	}
	if tier == TierRed {
		return "evoo"
	}
	return "potato-chips-fried"
}

// comparisonWith describes the curated entry with this key; nil if there is none.
func comparisonWith(key string) *Comparison {
	e, ok := Lookup(key)
	if !ok {
		return nil
	}
	return &Comparison{Key: e.Key, Name: e.Name, Score: e.Score(), Tier: TierOf(e.Score())}
}
