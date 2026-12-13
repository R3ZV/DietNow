package foodscore

import (
	"errors"
	"math"
	"testing"

	"github.com/dietnow/backend/internal/models"
)

var mockBowl = []MealItem{
	{Score: 88, EnergyKcal: 248, Grams: 150},
	{Score: 55, EnergyKcal: 270, Grams: 270},
	{Score: 92, EnergyKcal: 88, Grams: 10},
	{Score: 84, EnergyKcal: 34, Grams: 100},
}

func mustMeal(t *testing.T, items []MealItem) MealResult {
	t.Helper()
	r, err := MealScore(items)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func TestMealScore_MockBowlIs78(t *testing.T) {
	r := mustMeal(t, mockBowl)
	if r.Score != 78 || r.Tier != TierGreen {
		t.Fatalf("score = %d %s", r.Score, r.Tier)
	}
	wantShares := []float64{0.2940, 0.3003, 0.2269, 0.1789}
	sum := 0.0
	for i, s := range r.Shares {
		if math.Abs(s-wantShares[i]) > 0.00005 {
			t.Errorf("share[%d] = %.4f, want %.4f", i, s, wantShares[i])
		}
		sum += r.Contributions[i]
	}
	if math.Abs(sum-78.28) > 0.01 {
		t.Errorf("contributions sum to %.4f", sum)
	}
}

func TestMealScore_SingleItemEqualsFoodScore(t *testing.T) {
	r := mustMeal(t, []MealItem{{Score: 92, EnergyKcal: 88.4, Grams: 10}})
	if r.Score != 92 || r.Shares[0] != 1 {
		t.Fatalf("result = %+v", r)
	}
}

func TestMealScore_OrderIndependent(t *testing.T) {
	reversed := make([]MealItem, len(mockBowl))
	for i, it := range mockBowl {
		reversed[len(mockBowl)-1-i] = it
	}
	if a, b := mustMeal(t, mockBowl), mustMeal(t, reversed); a.Score != b.Score {
		t.Fatalf("%d != %d", a.Score, b.Score)
	}
}

func TestMealScore_ChipsAndBroccoliIs39(t *testing.T) {
	r := mustMeal(t, []MealItem{{Score: 12, EnergyKcal: 268, Grams: 50}, {Score: 84, EnergyKcal: 35, Grams: 100}})
	if r.Score != 39 || r.Tier != TierRed {
		t.Fatalf("score = %d %s", r.Score, r.Tier)
	}
}

func TestMealScore_ZeroEnergyUsesGrams(t *testing.T) {
	r := mustMeal(t, []MealItem{{Score: 92, EnergyKcal: 0, Grams: 10}, {Score: 55, EnergyKcal: 10, Grams: 10}})
	if r.Score != 74 || r.Shares[0] != 0.5 {
		t.Fatalf("result = %+v", r)
	}
}

func TestMealScore_Errors(t *testing.T) {
	if _, err := MealScore(nil); !errors.Is(err, ErrNoItems) {
		t.Errorf("empty: %v", err)
	}
	bad := []MealItem{
		{Score: 50, Grams: 0},
		{Score: 50, Grams: math.NaN()},
		{Score: 50, Grams: 10, EnergyKcal: -1},
		{Score: 50, Grams: 10, EnergyKcal: math.NaN()},
		{Score: -1, Grams: 10},
		{Score: 101, Grams: 10},
	}
	for _, it := range bad {
		if _, err := MealScore([]MealItem{{Score: 50, Grams: 10}, it}); !errors.Is(err, ErrInvalidItem) {
			t.Errorf("%+v: %v", it, err)
		}
	}
}

func TestPortionEnergyKcal(t *testing.T) {
	if got := PortionEnergyKcal(models.Food{Nutrition: models.Macros{CaloriesKcal: 884}}, 10); math.Abs(got-88.4) > 1e-9 {
		t.Errorf("evoo = %v", got)
	}
	if got := PortionEnergyKcal(models.Food{Nutrition: models.Macros{FatG: 100}}, 10); got != 90 {
		t.Errorf("fallback = %v", got)
	}
}
