package foodscore

import (
	"testing"

	"github.com/dietnow/backend/internal/models"
)

func TestScoreFood_EstimatedFoodsHaveAComparison(t *testing.T) {
	plain := models.Macros{CaloriesKcal: 100, CarbsG: 20}
	salty := models.Micros{SodiumMG: 5000}
	tests := []struct {
		name string
		food models.Food
		key  string
	}{
		{"category benchmark", models.Food{Name: "Cheddar", FoodCategory: "Dairy and Egg Products", Nutrition: plain}, "yogurt-plain"},
		{"no category, decent score", models.Food{Name: "Pancakes", OwnerUserID: owner(1), Nutrition: plain}, "potato-chips-fried"},
		{"no category, low score", models.Food{Name: "Instant soup", Nutrition: plain, Micros: salty}, "evoo"},
		{"unknown category", models.Food{Name: "Gravy", FoodCategory: "Soups, Sauces, and Gravies", Nutrition: plain}, "potato-chips-fried"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := ScoreFood(tt.food)
			if r.Source != SourceEstimated || r.Comparison == nil {
				t.Fatalf("result = %+v", r)
			}
			e := lookup(t, tt.key)
			want := Comparison{Key: e.Key, Name: e.Name, Score: e.Score(), Tier: TierOf(e.Score())}
			if *r.Comparison != want {
				t.Errorf("comparison = %+v, want %+v", *r.Comparison, want)
			}
		})
	}
}

func TestCategoryBenchmarksExist(t *testing.T) {
	for category, key := range categoryBenchmarks {
		if _, ok := Lookup(key); !ok {
			t.Errorf("%s: no catalog entry %q", category, key)
		}
	}
}
