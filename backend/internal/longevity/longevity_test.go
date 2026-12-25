package longevity

import (
	"slices"
	"testing"

	"github.com/dietnow/backend/internal/models"
)

var (
	whiteBread = models.Micros{FiberG: 2.7, MagnesiumMG: 23, PotassiumMG: 100, SodiumMG: 490, CalciumMG: 151}
	whiteRice  = models.Micros{FiberG: 0.4, MagnesiumMG: 12, PotassiumMG: 35, SodiumMG: 1}
	chicken    = models.Micros{PotassiumMG: 256, SodiumMG: 74, MagnesiumMG: 29, Omega3G: 0.04, VitaminDUG: 0.1}
	broccoli   = models.Micros{FiberG: 3.3, VitaminCMG: 65, VitaminKUG: 141, CalciumMG: 40, MagnesiumMG: 21, PotassiumMG: 293, VitaminEMG: 1.45}
	evoo       = models.Micros{VitaminEMG: 14.4, VitaminKUG: 60.2, Omega3G: 0.76}
	salmon     = models.Micros{Omega3G: 2.5, VitaminDUG: 13.1, MagnesiumMG: 30, PotassiumMG: 384, SodiumMG: 61}
	berries    = models.Micros{FiberG: 2.4, VitaminCMG: 9.7, VitaminKUG: 19.3, MagnesiumMG: 6, PotassiumMG: 77}
)

func metric(r Report, key string) Metric {
	for _, m := range r.Metrics {
		if m.Key == key {
			return m
		}
	}
	return Metric{}
}

func TestRefinedCarbsAndChickenDayShowsGaps(t *testing.T) {
	r := Analyze(Sum([]Portion{{Per100g: whiteBread, Grams: 150}, {Per100g: whiteRice, Grams: 300}, {Per100g: chicken, Grams: 250}}))
	for _, key := range DefaultDashboard {
		if m := metric(r, key); m.Status != StatusLow {
			t.Errorf("%s: status %s (%v%%), want low", key, m.Status, m.Percent)
		}
		if !slices.Contains(r.Gaps, key) {
			t.Errorf("%s missing from gaps %v", key, r.Gaps)
		}
	}
	if r.Compliance.Level != "low" {
		t.Errorf("compliance %+v, want low", r.Compliance)
	}
}

func TestBalancedDayHasHighCompliance(t *testing.T) {
	r := Analyze(Sum([]Portion{{Per100g: broccoli, Grams: 450}, {Per100g: evoo, Grams: 30}, {Per100g: salmon, Grams: 250}, {Per100g: berries, PolyphenolsMG: 223.41, Grams: 300}}))
	if r.Compliance.Level != "high" || r.Compliance.Score < HighComplianceScore {
		t.Fatalf("compliance %+v, want high", r.Compliance)
	}
	for _, key := range []string{"fiber", "omega3", "vitaminD"} {
		if s := metric(r, key).Status; s == StatusLow {
			t.Errorf("%s still low", key)
		}
	}
	if m := metric(r, "vitaminD"); m.Unit != "IU" || m.Consumed != 1310 {
		t.Errorf("vitamin D %+v, want 1310 IU", m)
	}
}

func TestEmptyDayIsAllGaps(t *testing.T) {
	r := Analyze(Sum(nil))
	if r.Compliance.Score != 0 || len(r.Gaps) != 8 {
		t.Fatalf("empty day: %+v", r)
	}
	if metric(r, "sodium").Status != StatusOK {
		t.Fatal("no sodium is within the limit")
	}
}

func TestGapsAreSortedByShortfall(t *testing.T) {
	r := Analyze(Sum([]Portion{{Per100g: models.Micros{FiberG: 20, MagnesiumMG: 50}, Grams: 100}}))
	if r.Gaps[len(r.Gaps)-1] != "fiber" || metric(r, "fiber").Percent != 67 {
		t.Fatalf("gaps %v", r.Gaps)
	}
}

func TestWeeklyFlagsLowAndHighNutrients(t *testing.T) {
	salty := Sum([]Portion{{Per100g: models.Micros{SodiumMG: 1000, PotassiumMG: 300, FiberG: 10}, Grams: 300}})
	week := Weekly([]Intake{salty, salty})
	byKey := map[string]WeeklyMetric{}
	for _, m := range week {
		byKey[m.Key] = m
	}
	if m := byKey["potassium"]; m.Status != StatusLow || m.Note != "Low in your diet this week" {
		t.Errorf("potassium %+v", m)
	}
	if m := byKey["sodium"]; m.Status != StatusHigh || m.Note != "High in your diet this week" || m.AverageDaily != 3000 {
		t.Errorf("sodium %+v", m)
	}
	if m := byKey["fiber"]; m.Status != StatusMet || m.Note != "" {
		t.Errorf("fiber %+v", m)
	}
	for _, m := range Weekly(nil) {
		if m.Status != "" || m.Note != "" {
			t.Fatalf("no logged days must not flag %s", m.Key)
		}
	}
}

// Polyphenols are not a USDA nutrient: they come from the food's antioxidants
// map, else from the curated table, else they count as zero.
func TestPolyphenolsAreAGap(t *testing.T) {
	stored := models.Food{Name: "Private jam", OwnerUserID: new(uint), Antioxidants: map[string]any{"polyphenols_mg": 100.0}}
	fdc := int64(2346409) // strawberries
	curated := models.Food{Name: "Strawberries, raw", FDCID: &fdc}
	unknown := models.Food{Name: "White Bread"}
	for _, c := range []struct {
		food models.Food
		want float64
	}{{stored, 200}, {curated, 578.4}, {unknown, 0}} {
		m := metric(Analyze(Sum([]Portion{PortionOf(c.food, 200)})), "polyphenols")
		if m.Consumed != c.want || m.Target != 650 || m.Unit != "mg" {
			t.Errorf("%s: %+v, want %v mg", c.food.Name, m, c.want)
		}
	}
	if r := Analyze(Sum([]Portion{PortionOf(unknown, 200)})); !slices.Contains(r.Gaps, "polyphenols") {
		t.Errorf("gaps %v lack polyphenols", r.Gaps)
	}
	if r := Analyze(Sum([]Portion{PortionOf(curated, 300)})); slices.Contains(r.Gaps, "polyphenols") {
		t.Errorf("300 g of strawberries must cover polyphenols: %v", r.Gaps)
	}
}
