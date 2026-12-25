package recipes

import (
	"slices"
	"strings"
	"testing"

	"github.com/dietnow/backend/internal/foodscore"
	"github.com/dietnow/backend/internal/longevity"
	"github.com/dietnow/backend/internal/models"
)

func food(id uint, name string, fdc int64, kcal, protein, carbs, fat float64, m models.Micros) models.Food {
	f := models.Food{ID: id, Name: name, IsVerified: true, Micros: m,
		Nutrition: models.Macros{CaloriesKcal: kcal, ProteinG: protein, CarbsG: carbs, FatG: fat}}
	if fdc != 0 {
		f.FDCID = &fdc
	}
	return f
}

// pantry holds every food the curated recipes use, with catalog values.
var pantry = []models.Food{
	food(1, "Rolled Oats", 0, 389, 16.9, 66.3, 6.9, models.Micros{FiberG: 10.6, PotassiumMG: 429, MagnesiumMG: 138, Omega3G: 0.1}),
	food(2, "Blueberries", 0, 57, 0.7, 14.5, 0.3, models.Micros{FiberG: 2.4, VitaminCMG: 9.7, VitaminKUG: 19.3}),
	food(3, "Chicken Breast, cooked", 0, 165, 31, 0, 3.6, models.Micros{PotassiumMG: 256, Omega3G: 0.04}),
	food(4, "Extra Virgin Olive Oil", 0, 884, 0, 0, 100, models.Micros{VitaminEMG: 14.4, VitaminKUG: 60.2, Omega3G: 0.76}),
	food(5, "Broccoli, steamed", 0, 35, 2.4, 7.2, 0.4, models.Micros{FiberG: 3.3, VitaminCMG: 65, VitaminKUG: 141, PotassiumMG: 293}),
	food(6, "Salmon, baked", 0, 206, 22.1, 0, 12.4, models.Micros{Omega3G: 2.5, VitaminDUG: 13.1, PotassiumMG: 384}),
	food(7, "White Rice, cooked", 0, 130, 2.7, 28.2, 0.3, models.Micros{FiberG: 0.4}),
	food(8, "Flaxseed, ground", 2262075, 514, 18, 34.4, 37.3, models.Micros{FiberG: 23.1, Omega3G: 19.4, MagnesiumMG: 372}),
	food(9, "Strawberries, raw", 2346409, 32.7, 0.6, 8, 0.2, models.Micros{VitaminCMG: 59.6, PotassiumMG: 161}),
	food(10, "Yogurt, Greek, plain, nonfat", 330137, 61, 10.3, 3.6, 0.4, models.Micros{PotassiumMG: 141}),
	food(11, "Nuts, walnuts, English, halves, raw", 2346394, 679, 14.6, 10.9, 69.7, models.Micros{FiberG: 5.2, MagnesiumMG: 142}),
	food(12, "Kale, raw", 323505, 35, 2.9, 4.4, 1.5, models.Micros{FiberG: 4.1, VitaminCMG: 93.4, VitaminKUG: 390}),
	food(13, "Chickpeas (garbanzo beans, bengal gram), canned", 2644288, 133, 7, 20.3, 3.1, models.Micros{FiberG: 5.9, SodiumMG: 202}),
	food(14, "Lentils, dry", 2644283, 351, 23.6, 62.2, 1.9, models.Micros{PotassiumMG: 949, MagnesiumMG: 107}),
	food(15, "Mushrooms, shiitake", 1999628, 36, 2.4, 8.2, 0.2, models.Micros{FiberG: 4.2}),
	food(16, "Brussels sprouts, raw", 2685575, 49, 4, 9.6, 0.6, models.Micros{FiberG: 4.8, VitaminCMG: 143}),
	food(17, "Sweet potatoes, orange flesh, without skin, raw", 2346404, 77, 1.6, 17.3, 0.4, models.Micros{FiberG: 4.4, PotassiumMG: 486}),
}

// refinedDay is US-21's sample: white bread, white rice and chicken only.
var refinedDay = longevity.Sum([]longevity.Portion{
	longevity.PortionOf(models.Food{Name: "White Bread", Micros: models.Micros{FiberG: 2.7, PotassiumMG: 100}}, 150),
	longevity.PortionOf(pantry[6], 300), longevity.PortionOf(pantry[2], 250),
})

// day910 is the mock's evening: 910 kcal and 79 g protein left of 2700 kcal.
func day910() *Budget {
	return &Budget{Remaining: models.Macros{CaloriesKcal: 910, ProteinG: 79, CarbsG: 110, FatG: 35}, MealKcal: 1170, SnackKcal: 351}
}

var heroes = []string{"evoo", "broccoli", "kale", "brussels-sprouts", "blueberries", "berries"}

func heroIn(r models.Recipe) bool {
	return slices.ContainsFunc(r.Ingredients, func(in models.RecipeIngredient) bool {
		i := slices.IndexFunc(pantry, func(f models.Food) bool { return f.ID == in.FoodID })
		e, ok := foodscore.Match(pantry[i])
		return ok && slices.Contains(heroes, e.Key)
	})
}

// Criterion 1: polyphenol and omega-3 gaps get recipes rich in EVOO,
// cruciferous vegetables or berries, each saying how it closes a gap.
func TestSuggestTargetsTheGaps(t *testing.T) {
	gaps := longevity.Analyze(refinedDay).Gaps
	if !slices.Contains(gaps, "polyphenols") || !slices.Contains(gaps, "omega3") {
		t.Fatalf("the sample day must lack polyphenols and omega-3: %v", gaps)
	}
	got := Suggest(pantry, refinedDay, day910(), false)
	if len(got) != MaxSuggestions {
		t.Fatalf("got %d recipes, want %d", len(got), MaxSuggestions)
	}
	closed := map[string]bool{}
	for _, r := range got {
		if !heroIn(r) {
			t.Errorf("%s has no EVOO, cruciferous vegetable or berry", r.Name)
		}
		if len(r.Closes) == 0 {
			t.Errorf("%s does not say which gap it closes", r.Name)
		}
		for _, c := range r.Closes {
			closed[c.Key] = true
			if !slices.Contains(gaps, c.Key) || c.AfterPercent <= c.BeforePercent || len(c.Foods) == 0 || c.Amount <= 0 {
				t.Errorf("%s: bad verdict %+v", r.Name, c)
			}
		}
	}
	if !closed["polyphenols"] || !closed["omega3"] {
		t.Errorf("polyphenols and omega-3 must both be addressed: %v", closed)
	}
}

// Criterion 2, over many budgets: whatever is suggested fits all four numbers.
func TestSuggestFitsTheRemainingBudget(t *testing.T) {
	if len(Suggest(pantry, refinedDay, day910(), false)) == 0 {
		t.Fatal("910 kcal must leave room for a recipe")
	}
	smaller := false
	for kcal := 0.0; kcal <= 1200; kcal += 50 {
		for _, share := range []float64{0.2, 0.5, 1} {
			b := &Budget{Remaining: models.Macros{CaloriesKcal: kcal, ProteinG: 80 * share, CarbsG: 110 * share, FatG: 35 * share}, MealKcal: 800, SnackKcal: 240}
			for _, r := range Suggest(pantry, refinedDay, b, false) {
				left, n := b.Remaining, r.Total
				if n.CaloriesKcal > left.CaloriesKcal || n.ProteinG > left.ProteinG || n.CarbsG > left.CarbsG || n.FatG > left.FatG {
					t.Errorf("%s %+v does not fit %+v", r.Name, n, left)
				}
				if limit := b.kcalFor(r.MealType); n.CaloriesKcal > limit {
					t.Errorf("%s is %.0f kcal, over the %.0f kcal of a %s", r.Name, n.CaloriesKcal, limit, r.MealType)
				}
				if r.Budget == nil || r.Budget.Remaining.CaloriesKcal != kcal || len(r.Budget.Over) != 0 {
					t.Errorf("%s: budget %+v", r.Name, r.Budget)
				}
				smaller = smaller || kcal < 400
			}
		}
	}
	if !smaller {
		t.Error("recipes must scale down for a small budget")
	}
	over := &Budget{Remaining: models.Macros{CaloriesKcal: -50, ProteinG: 10, CarbsG: 10, FatG: 10}, MealKcal: 800, SnackKcal: 240}
	if got := Suggest(pantry, refinedDay, over, false); len(got) != 0 {
		t.Errorf("nothing fits an exhausted budget: %v", got)
	}
}

// Two salmon dinners are no choice: the best of each meal comes first.
func TestSuggestOffersDifferentMeals(t *testing.T) {
	seen := map[models.MealType]bool{}
	for _, r := range Suggest(pantry, refinedDay, day910(), false) {
		if seen[r.MealType] {
			t.Errorf("two recipes for %s", r.MealType)
		}
		seen[r.MealType] = true
	}
}

func TestSuggestWithoutABudgetOrGaps(t *testing.T) {
	got := Suggest(pantry, refinedDay, nil, false)
	if len(got) != MaxSuggestions || got[0].Budget != nil {
		t.Errorf("without targets recipes come at their usual size: %+v", got)
	}
	covered := longevity.Intake{}
	for _, n := range longevity.Catalog {
		covered[n.Key] = n.Target
	}
	if got := Suggest(pantry, covered, nil, false); len(got) != 0 {
		t.Errorf("no gaps, no gap recipes: %v", got)
	}
}

func TestSuggestSkipsMissingFoodsAndMeat(t *testing.T) {
	seedOnly := pantry[:7] // a database without the USDA import
	if got := Suggest(seedOnly, refinedDay, day910(), false); len(got) != MaxSuggestions {
		t.Errorf("the seeded catalog alone must give %d recipes, got %d", MaxSuggestions, len(got))
	}
	for _, foods := range [][]models.Food{seedOnly, pantry} {
		got := Suggest(foods, refinedDay, day910(), true)
		if len(got) == 0 {
			t.Fatal("vegetarians need recipes too")
		}
		for _, r := range got {
			for _, in := range r.Ingredients {
				if in.FoodID == 3 || in.FoodID == 6 {
					t.Errorf("vegetarian recipe %s has %s", r.Name, in.Name)
				}
			}
		}
	}
	private := slices.Clone(seedOnly)
	owner := uint(9)
	for i := range private {
		private[i].OwnerUserID = &owner
	}
	if got := Suggest(private, refinedDay, day910(), false); len(got) != 0 {
		t.Errorf("a private food must not stand in for a catalog food: %v", got)
	}
}

// Criterion 3: the recipe score is the meal score of its foods.
func TestAssessUsesTheSharedScore(t *testing.T) {
	items := []Item{{pantry[2], 150}, {pantry[6], 200}, {pantry[3], 10}, {pantry[4], 100}} // the mock's bowl
	want, err := foodscore.MealScore([]foodscore.MealItem{
		{Score: 88, EnergyKcal: 247.5, Grams: 150}, {Score: foodscore.ScoreFood(pantry[6]).Score, EnergyKcal: 260, Grams: 200},
		{Score: 92, EnergyKcal: 88.4, Grams: 10}, {Score: 84, EnergyKcal: 35, Grams: 100}})
	if err != nil {
		t.Fatal(err)
	}
	var r models.Recipe
	Assess(&r, items, refinedDay)
	if r.LongevityScore == nil || *r.LongevityScore != want.Score {
		t.Fatalf("score %v, want %d", r.LongevityScore, want.Score)
	}
	var labels []string
	for _, tag := range r.Tags {
		labels = append(labels, tag.Label+":"+tag.Kind)
	}
	all := strings.Join(labels, "|")
	for _, tag := range []string{"polyphenols from extra virgin olive oil:positive", "fiber from broccoli:positive", "refined carbs from white rice:negative"} {
		if !strings.Contains(all, tag) {
			t.Errorf("tags %q lack %q", all, tag)
		}
	}
	// Nothing logged: the score stands, but no gap was detected to close.
	var empty models.Recipe
	Assess(&empty, items, nil)
	if empty.LongevityScore == nil || empty.Closes != nil {
		t.Errorf("without logged food: %+v", empty)
	}
}

// Broccoli fills vitamins C and K many times over; the longevity compounds
// must still lead the verdicts.
func TestClosesLeadWithLongevityCompounds(t *testing.T) {
	var r models.Recipe
	Assess(&r, []Item{{pantry[5], 150}, {pantry[4], 250}}, refinedDay)
	if len(r.Closes) < 3 || r.Closes[0].Key != "omega3" || r.Closes[1].Key != "polyphenols" {
		t.Errorf("closes %+v", r.Closes)
	}
}

func TestClosesNumbers(t *testing.T) {
	var r models.Recipe
	Assess(&r, []Item{{pantry[7], 10}, {pantry[8], 200}}, longevity.Intake{"omega3": 0.16, "polyphenols": 65})
	byKey := map[string]models.GapClosure{}
	for _, c := range r.Closes {
		byKey[c.Key] = c
	}
	// 10 g flaxseed holds 1.94 g omega-3: from 10% to 131% of 1.6 g.
	if c := byKey["omega3"]; c.BeforePercent != 10 || c.AfterPercent != 131 || c.Amount != 1.9 || strings.Join(c.Foods, ",") != "flaxseed" {
		t.Errorf("omega-3 %+v", c)
	}
	// 200 g strawberries hold 578.4 mg polyphenols: from 10% to 99% of 650 mg.
	if c := byKey["polyphenols"]; c.BeforePercent != 10 || c.AfterPercent != 99 || strings.Join(c.Foods, ",") != "strawberries" {
		t.Errorf("polyphenols %+v", c)
	}
}

func TestCatalogIsWellFormed(t *testing.T) {
	keys := map[string]bool{}
	for _, tpl := range catalog {
		if keys[tpl.Name] || !tpl.Meal.Valid() || tpl.Minutes < 1 || len(tpl.Steps) == 0 {
			t.Errorf("template %+v", tpl)
		}
		keys[tpl.Name] = true
		r, _, ok := tpl.build(pantry, 1)
		if !ok {
			t.Errorf("%s uses a food outside the test pantry", tpl.Name)
			continue
		}
		if !heroIn(r) {
			t.Errorf("%s needs EVOO, a cruciferous vegetable or berries", tpl.Name)
		}
		if *r.LongevityScore < 70 {
			t.Errorf("%s scores %d; recommended recipes must be green", tpl.Name, *r.LongevityScore)
		}
	}
}
