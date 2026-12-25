// Package recipes scores recipes for longevity and suggests curated ones for
// the nutrients a user's day is low in (US-22). It is pure Go: no database, no
// language model. The Coach's own cards go through Assess too, so every recipe
// in the app is judged by the same numbers.
package recipes

import (
	"math"
	"slices"
	"sort"
	"strings"

	"github.com/dietnow/backend/internal/foodscore"
	"github.com/dietnow/backend/internal/longevity"
	"github.com/dietnow/backend/internal/models"
	"github.com/dietnow/backend/internal/nutrition"
)

// Item is a portion of a food in a recipe.
type Item struct {
	Food  models.Food
	Grams float64
}

const (
	maxGoodTags = 4
	maxBadTags  = 2
	// A recipe closes a gap when it adds at least this share of the daily target.
	minClosePercent = 10
	// Foods named for a gap each bring at least this share of what the recipe adds.
	minFoodShare = 0.2
)

// Assess fills the recipe's score and reason tags from its foods, and, given
// what the user has eaten today, which of the day's gaps it closes. A nil
// eaten (nothing logged) means no gaps were detected.
func Assess(r *models.Recipe, items []Item, eaten longevity.Intake) {
	r.LongevityScore, r.Tags, r.Closes = nil, nil, nil
	scored := make([]foodscore.MealItem, len(items))
	for i, it := range items {
		scored[i] = foodscore.ItemOf(it.Food, it.Grams)
	}
	meal, err := foodscore.MealScore(scored)
	if err != nil {
		return // no items or an impossible portion: nothing to score
	}
	r.LongevityScore = &meal.Score
	r.Tags = tags(items, meal.Contributions)
	if eaten != nil {
		r.Closes = closes(items, eaten)
	}
}

// tags names the foods behind the score, the largest contribution first. Each
// reason appears once.
func tags(items []Item, contributions []float64) []models.RecipeTag {
	order := make([]int, len(items))
	for i := range order {
		order[i] = i
	}
	sort.SliceStable(order, func(a, b int) bool { return contributions[order[a]] > contributions[order[b]] })
	pick := func(kind foodscore.TagKind, limit int) []models.RecipeTag {
		var out []models.RecipeTag
		seen := map[string]bool{}
		for _, i := range order {
			for _, tag := range foodscore.ScoreFood(items[i].Food).Tags {
				if tag.Kind == kind && !seen[tag.Label] && len(out) < limit {
					seen[tag.Label] = true
					out = append(out, models.RecipeTag{Label: tag.Label + " from " + shortName(items[i].Food), Kind: string(kind)})
				}
			}
		}
		return out
	}
	return append(pick(foodscore.TagPositive, maxGoodTags), pick(foodscore.TagNegative, maxBadTags)...)
}

// shortName is a food's name inside a sentence: "Nuts, walnuts, English,
// halves, raw" is "walnuts". Curated entries that cover several foods ("Chia &
// flax seeds") would name the wrong one, so those use the food's own name.
func shortName(f models.Food) string {
	name, _, _ := strings.Cut(f.Name, ",")
	if e, ok := foodscore.Match(f); ok && !strings.Contains(e.Name, "&") {
		name, _, _ = strings.Cut(e.Name, ",")
	}
	return strings.ToLower(name)
}

func closes(items []Item, eaten longevity.Intake) []models.GapClosure {
	gaps := longevity.Analyze(eaten).Gaps
	each := make([]longevity.Intake, len(items))
	for i, it := range items {
		each[i] = longevity.Sum([]longevity.Portion{longevity.PortionOf(it.Food, it.Grams)})
	}
	var out []models.GapClosure
	for _, n := range longevity.Catalog {
		if !slices.Contains(gaps, n.Key) {
			continue
		}
		added := 0.0
		for _, in := range each {
			added += in[n.Key]
		}
		if added/n.Target*100 < minClosePercent {
			continue
		}
		sources := make([]int, 0, len(items))
		for i := range items {
			if each[i][n.Key] >= added*minFoodShare {
				sources = append(sources, i)
			}
		}
		sort.SliceStable(sources, func(a, b int) bool { return each[sources[a]][n.Key] > each[sources[b]][n.Key] })
		foods := make([]string, len(sources))
		for i, s := range sources {
			foods[i] = shortName(items[s].Food)
		}
		decimals := 0
		if n.Unit == "g" {
			decimals = 1
		}
		out = append(out, models.GapClosure{
			Key: n.Key, Label: n.Label, Unit: n.Unit, Amount: nutrition.Round(added, decimals),
			BeforePercent: math.Round(eaten[n.Key] / n.Target * 100),
			AfterPercent:  math.Round((eaten[n.Key] + added) / n.Target * 100),
			Foods:         foods,
		})
	}
	sort.SliceStable(out, func(i, j int) bool {
		if a, b := longevity.Compound(out[i].Key), longevity.Compound(out[j].Key); a != b {
			return a
		}
		return gain(out[i]) > gain(out[j])
	})
	return out
}

// gain is how much of the daily target a recipe really wins back: what goes
// past 100% closes nothing.
func gain(c models.GapClosure) float64 {
	return math.Min(c.AfterPercent, 100) - c.BeforePercent
}

// Budget is what a suggestion may use: the rest of the day's targets, and the
// usual most of a main meal and of a snack.
type Budget struct {
	Remaining           models.Macros
	MealKcal, SnackKcal float64
}

func (b *Budget) kcalFor(meal models.MealType) float64 {
	if meal == models.MealSnack {
		return min(b.SnackKcal, b.Remaining.CaloriesKcal)
	}
	return min(b.MealKcal, b.Remaining.CaloriesKcal)
}

func (b *Budget) fits(r models.Recipe) bool {
	left := b.Remaining
	return r.Total.CaloriesKcal <= b.kcalFor(r.MealType) && r.Total.ProteinG <= left.ProteinG &&
		r.Total.CarbsG <= left.CarbsG && r.Total.FatG <= left.FatG
}

// MaxSuggestions is how many recipes Suggest returns at most.
const MaxSuggestions = 3

// Smaller servings are tried in steps, down to half a recipe.
var servings = []float64{1, 0.9, 0.8, 0.7, 0.6, 0.5}

// Suggest picks the curated recipes that win back most of the gaps in what the
// user ate today, each at the largest serving that fits the budget on its own
// (nil: no targets yet, full servings). foods is the food catalog; a recipe
// with a missing food is left out.
func Suggest(foods []models.Food, eaten longevity.Intake, budget *Budget, vegetarian bool) []models.Recipe {
	type candidate struct {
		recipe models.Recipe
		gain   float64
	}
	var found []candidate
	for _, tpl := range catalog {
		if vegetarian && !tpl.Vegetarian {
			continue
		}
		for _, size := range servings {
			r, items, ok := tpl.build(foods, size)
			if !ok {
				break
			}
			if budget != nil && !budget.fits(r) {
				continue
			}
			Assess(&r, items, eaten)
			if len(r.Closes) == 0 {
				break // a smaller serving closes even less
			}
			if budget != nil {
				r.Budget = &models.RecipeBudget{Remaining: budget.Remaining, Over: []string{}}
			}
			total := 0.0
			for _, c := range r.Closes {
				total += gain(c)
			}
			found = append(found, candidate{r, total})
			break
		}
	}
	sort.SliceStable(found, func(i, j int) bool { return found[i].gain > found[j].gain })
	// The best of each meal first, then the runners-up.
	seen := map[models.MealType]bool{}
	out, rest := []models.Recipe{}, []models.Recipe{}
	for _, c := range found {
		if seen[c.recipe.MealType] {
			rest = append(rest, c.recipe)
			continue
		}
		seen[c.recipe.MealType] = true
		out = append(out, c.recipe)
	}
	out = append(out, rest...)
	return out[:min(len(out), MaxSuggestions)]
}
