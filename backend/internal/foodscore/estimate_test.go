package foodscore

import (
	"reflect"
	"testing"

	"github.com/dietnow/backend/internal/models"
)

func points(cs []Component) []int {
	out := []int{}
	for _, c := range cs {
		out = append(out, c.Points)
	}
	return out
}

func checkSum(t *testing.T, r Result) {
	t.Helper()
	sum := 0
	for _, c := range r.Components {
		sum += c.Points
	}
	if sum != r.Score || r.Score < 0 || r.Score > 100 {
		t.Errorf("components sum to %d, score %d", sum, r.Score)
	}
}

func TestEstimate_ExampleA_Pancakes(t *testing.T) {
	f := models.Food{Name: "Grandma's Protein Pancakes", OwnerUserID: owner(1),
		Nutrition: models.Macros{CaloriesKcal: 180, ProteinG: 15, CarbsG: 18, FatG: 5},
		Micros:    models.Micros{FiberG: 2, CalciumMG: 120}}
	r := Estimate(f)
	want := []Component{
		{"Baseline estimate — not on the curated list yet", 50},
		{"Fiber", 5}, {"Protein density", 8}, {"Vitamins & minerals", 2},
	}
	if !reflect.DeepEqual(r.Components, want) {
		t.Errorf("components = %+v", r.Components)
	}
	if r.Score != 65 || r.Tier != TierYellow || r.Source != SourceEstimated || r.Key != "" || r.Comparison != nil {
		t.Errorf("result = %+v", r)
	}
	if !reflect.DeepEqual(r.Tags, []Tag{{"fiber", TagPositive}, {"protein", TagPositive}}) {
		t.Errorf("tags = %+v", r.Tags)
	}
	if r.Note != "Estimated from this food's nutrients — it isn't on our curated longevity list yet." {
		t.Errorf("note = %q", r.Note)
	}
	checkSum(t, r)
}

func TestEstimate_ExampleB_CheddarLike(t *testing.T) {
	r := Estimate(models.Food{Name: "Cheddar-like",
		Nutrition: models.Macros{CaloriesKcal: 400, ProteinG: 25, CarbsG: 1, FatG: 33},
		Micros:    models.Micros{SugarG: 0.5, SodiumMG: 650, CalciumMG: 720}})
	if got := points(r.Components); !reflect.DeepEqual(got, []int{50, 6, 2, -15, -10}) {
		t.Errorf("points = %v", got)
	}
	if r.Score != 33 || r.Tier != TierRed {
		t.Errorf("score = %d %s", r.Score, r.Tier)
	}
	want := []Tag{{"protein", TagPositive}, {"high sodium", TagNegative}, {"energy-dense", TagNegative}}
	if !reflect.DeepEqual(r.Tags, want) {
		t.Errorf("tags = %+v", r.Tags)
	}
	checkSum(t, r)
}

func TestEstimate_AllZeroFood(t *testing.T) {
	r := Estimate(models.Food{Name: "Water"})
	if r.Score != 50 || len(r.Components) != 1 || len(r.Tags) != 0 || r.Tags == nil {
		t.Errorf("result = %+v", r)
	}
}

func TestEstimate_CapsAndRange(t *testing.T) {
	best := Estimate(models.Food{
		Nutrition: models.Macros{CaloriesKcal: 400, ProteinG: 100},
		Micros: models.Micros{FiberG: 50, Omega3G: 20, VitaminCMG: 100, VitaminKUG: 100,
			PotassiumMG: 1000, VitaminEMG: 10, CalciumMG: 500},
	})
	if best.Score != 95 {
		t.Errorf("best = %d %v", best.Score, points(best.Components))
	}
	worst := Estimate(models.Food{
		Nutrition: models.Macros{CaloriesKcal: 500, CarbsG: 100},
		Micros:    models.Micros{SugarG: 100, SodiumMG: 5000},
	})
	if worst.Score != 10 {
		t.Errorf("worst = %d %v", worst.Score, points(worst.Components))
	}
	checkSum(t, best)
	checkSum(t, worst)
}

func TestEstimate_EnergyFallbackFromMacros(t *testing.T) {
	f := models.Food{Nutrition: models.Macros{FatG: 100}}
	if EnergyPer100g(f) != 900 {
		t.Errorf("energy = %v", EnergyPer100g(f))
	}
	r := Estimate(f)
	last := r.Components[len(r.Components)-1]
	if last.Label != "Energy-dense, low in fiber" || last.Points != -10 {
		t.Errorf("components = %+v", r.Components)
	}
}

func TestScoreFood_CuratedVsEstimated(t *testing.T) {
	r := ScoreFood(models.Food{Name: "Extra Virgin Olive Oil", Nutrition: models.Macros{CaloriesKcal: 884, FatG: 100}})
	if r.Source != SourceCurated || r.Key != "evoo" || r.Score != 92 || r.Tier != TierGreen {
		t.Errorf("curated = %+v", r)
	}
	if r.Comparison == nil || *r.Comparison != (Comparison{"potato-chips-fried", "Potato chips, fried", 12, TierRed}) {
		t.Errorf("comparison = %+v", r.Comparison)
	}
	checkSum(t, r)

	anchors := []struct {
		f     models.Food
		score int
		tier  Tier
	}{
		{models.Food{Name: "Olives", FDCID: fdc(332791)}, 74, TierGreen},
		{models.Food{Name: "Butter", FDCID: fdc(790508)}, 35, TierRed},
		{models.Food{Name: "Chicken Breast, cooked"}, 88, TierGreen},
		{models.Food{Name: "Chicken, breast, raw", FDCID: fdc(2646170)}, 85, TierGreen},
		{models.Food{Name: "Chicken, thigh", FDCID: fdc(2646171)}, 52, TierYellow},
		{models.Food{Name: "White Rice, cooked"}, 55, TierYellow},
		{models.Food{Name: "Broccoli, steamed"}, 84, TierGreen},
	}
	for _, a := range anchors {
		got := ScoreFood(a.f)
		if got.Score != a.score || got.Tier != a.tier || got.Source != SourceCurated {
			t.Errorf("%s = %d %s %s", a.f.Name, got.Score, got.Tier, got.Source)
		}
	}

	private := ScoreFood(models.Food{Name: "Extra virgin olive oil", OwnerUserID: owner(3),
		Nutrition: models.Macros{CaloriesKcal: 884, FatG: 100}})
	if private.Source != SourceEstimated || private.Comparison != nil {
		t.Errorf("private = %+v", private)
	}
	checkSum(t, private)
}

func TestEstimate_ProcessedProductWithAddedSugars(t *testing.T) {
	bar := models.Food{Name: "Protein bar", NovaGroup: 4, AddedSugarG: 9,
		Nutrition: models.Macros{CaloriesKcal: 358, ProteinG: 33, CarbsG: 27, FatG: 10}, Micros: models.Micros{SugarG: 10}}
	r := Estimate(bar)
	want := []Tag{{"protein", TagPositive}, {"processed", TagNegative}, {"added sugars", TagNegative}}
	if !reflect.DeepEqual(r.Tags, want) {
		t.Errorf("tags = %+v", r.Tags)
	}
	if got := points(r.Components); !reflect.DeepEqual(got, []int{50, 9, -10, -8}) {
		t.Errorf("points = %v", got)
	}
	checkSum(t, r)

	bar.NovaGroup, bar.AddedSugarG = 1, 0
	for _, tag := range Estimate(bar).Tags {
		if tag.Label == "processed" || tag.Label == "added sugars" {
			t.Errorf("unprocessed food tagged %q", tag.Label)
		}
	}
}
