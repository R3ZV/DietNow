package foodscore

import (
	"math"

	"github.com/dietnow/backend/internal/models"
)

// Source says where a score came from.
type Source string

const (
	SourceCurated   Source = "curated"
	SourceEstimated Source = "estimated"
)

// Comparison is the food a score is contrasted with.
type Comparison struct {
	Key   string `json:"key"`
	Name  string `json:"name"`
	Score int    `json:"score"`
	Tier  Tier   `json:"tier"`
}

// Result is a food's score with its breakdown.
type Result struct {
	Score      int
	Tier       Tier
	Source     Source
	Key        string // "" when estimated
	Components []Component
	Tags       []Tag
	Note       string
	Comparison *Comparison // nil when estimated
}

const estimateNote = "Estimated from this food's nutrients — it isn't on our curated longevity list yet."

// EnergyPer100g is the stored energy, or 4/4/9 kcal per gram of protein,
// carbs and fat when the food has no energy value (some USDA imports).
func EnergyPer100g(f models.Food) float64 {
	if f.Nutrition.CaloriesKcal > 0 {
		return f.Nutrition.CaloriesKcal
	}
	return 4*f.Nutrition.ProteinG + 4*f.Nutrition.CarbsG + 9*f.Nutrition.FatG
}

// PortionEnergyKcal is the energy of a portion of grams.
func PortionEnergyKcal(f models.Food, grams float64) float64 {
	return EnergyPer100g(f) * grams / 100
}

// capped rounds min(v, limit) to whole points.
func capped(v, limit float64) int { return int(math.Round(math.Min(v, limit))) }

// Estimate scores a food that is not on the curated list from its per-100 g
// nutrients. The result is deterministic and always lies in 0-95.
func Estimate(f models.Food) Result {
	m := f.Micros
	energy := EnergyPer100g(f)

	protein := 0
	if energy > 0 {
		protein = capped(f.Nutrition.ProteinG*4/energy*25, 10)
	}
	n := 0
	for _, ok := range []bool{m.VitaminCMG >= 20, m.VitaminKUG >= 25, m.PotassiumMG >= 300, m.VitaminEMG >= 2, m.CalciumMG >= 120} {
		if ok {
			n++
		}
	}
	processed := 0
	if f.NovaGroup == 4 {
		processed = -10
	}
	sugarTag := "sugar"
	if f.AddedSugarG > 0 {
		sugarTag = "added sugars"
	}
	dense := 0
	if energy >= 400 && m.FiberG < 3 {
		dense = -10
	}

	lines := []struct {
		label, tag string
		points     int
	}{
		{"Baseline estimate — not on the curated list yet", "", 50},
		{"Fiber", "fiber", capped(m.FiberG*2.5, 15)},
		{"Protein density", "protein", protein},
		{"Omega-3 fats", "omega-3", capped(m.Omega3G*5, 10)},
		{"Vitamins & minerals", "vitamins & minerals", min(2*n, 10)},
		{"Ultra-processed", "processed", processed},
		{"Sugar", sugarTag, -capped(m.SugarG*0.75, 15)},
		{"Sodium", "high sodium", -capped(m.SodiumMG/40, 15)},
		{"Energy-dense, low in fiber", "energy-dense", dense},
	}
	r := Result{Source: SourceEstimated, Note: estimateNote, Components: []Component{}, Tags: []Tag{}}
	for _, l := range lines {
		if l.points == 0 {
			continue
		}
		r.Components = append(r.Components, Component{Label: l.label, Points: l.points})
		r.Score += l.points
		switch {
		case l.tag == "":
		case l.points >= 5:
			r.Tags = append(r.Tags, Tag{Label: l.tag, Kind: TagPositive})
		case l.points <= -5:
			r.Tags = append(r.Tags, Tag{Label: l.tag, Kind: TagNegative})
		}
	}
	r.Tier = TierOf(r.Score)
	return r
}

// ScoreFood returns the curated score when the food is on the list, and the
// nutrient-based estimate otherwise.
func ScoreFood(f models.Food) Result {
	e, ok := Match(f)
	if !ok {
		return Estimate(f)
	}
	score := e.Score()
	r := Result{
		Score: score, Tier: TierOf(score), Source: SourceCurated, Key: e.Key,
		Components: e.Components, Tags: e.Tags, Note: e.Note,
	}
	if cmp, ok := Lookup(e.CompareTo); ok {
		r.Comparison = &Comparison{Key: cmp.Key, Name: cmp.Name, Score: cmp.Score(), Tier: TierOf(cmp.Score())}
	}
	return r
}
