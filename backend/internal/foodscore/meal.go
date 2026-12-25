package foodscore

import (
	"errors"
	"math"

	"github.com/dietnow/backend/internal/models"
)

// MealItem is one food in a meal: its score and portion.
type MealItem struct {
	Score      int
	EnergyKcal float64
	Grams      float64
}

// ItemOf is a portion of a food as MealScore wants it. Every meal score in the
// app goes through it, so the same foods always get the same number.
func ItemOf(f models.Food, grams float64) MealItem {
	return MealItem{Score: ScoreFood(f).Score, EnergyKcal: PortionEnergyKcal(f, grams), Grams: grams}
}

// MealResult is a meal's score and each item's share of it.
type MealResult struct {
	Score         int
	Tier          Tier
	Shares        []float64
	Contributions []float64
}

var (
	ErrNoItems     = errors.New("foodscore: meal has no items")
	ErrInvalidItem = errors.New("foodscore: invalid meal item")
)

// MealScore combines item scores with dampened calorie weighting: each item
// weighs E^0.25, where E is its energy in kcal (or its grams when the food has
// no energy value, as with USDA oils). The meal score is the rounded weighted
// mean, and each contribution is score × share, so they sum to the unrounded
// score.
//
// Do not "simplify" this to a plain average. Against the mock bowl (chicken,
// rice, EVOO, broccoli) the alternatives were rejected:
//   - calorie-weighted mean: 74 — a 10 g drizzle of oil barely counts, so
//     the large rice portion dominates;
//   - gram-weighted mean: 70.5 — dense foods like oil count for nothing;
//   - simple mean: 80 — a pinch of a food weighs as much as the main dish.
//
// The fourth root keeps big portions more important without letting them
// drown out small, potent additions; it gives the mocked 78.
func MealScore(items []MealItem) (MealResult, error) {
	if len(items) == 0 {
		return MealResult{}, ErrNoItems
	}
	weights := make([]float64, len(items))
	total := 0.0
	for i, it := range items {
		if math.IsNaN(it.Grams) || it.Grams <= 0 || math.IsNaN(it.EnergyKcal) || it.EnergyKcal < 0 ||
			it.Score < 0 || it.Score > 100 {
			return MealResult{}, ErrInvalidItem
		}
		energy := it.EnergyKcal
		if energy <= 0 {
			energy = it.Grams
		}
		weights[i] = math.Pow(energy, 0.25)
		total += weights[i]
	}
	r := MealResult{Shares: make([]float64, len(items)), Contributions: make([]float64, len(items))}
	sum := 0.0
	for i, it := range items {
		r.Shares[i] = weights[i] / total
		r.Contributions[i] = float64(it.Score) * r.Shares[i]
		sum += r.Contributions[i]
	}
	r.Score = int(math.Round(sum))
	r.Tier = TierOf(r.Score)
	return r, nil
}
