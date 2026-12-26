package recipes

import (
	"math"

	"github.com/dietnow/backend/internal/models"
	"github.com/dietnow/backend/internal/nutrition"
)

// ingredient is one catalog food of a curated recipe: a USDA food by its FDC
// id, or a seeded food (no FDC id) by its exact name.
type ingredient struct {
	fdcID int64
	name  string
	grams float64
}

func usda(id int64, grams float64) ingredient    { return ingredient{fdcID: id, grams: grams} }
func seed(name string, grams float64) ingredient { return ingredient{name: name, grams: grams} }

type template struct {
	Name        string
	Meal        models.MealType
	Minutes     int
	Vegetarian  bool
	Ingredients []ingredient
	Steps       []string
}

// USDA Foundation ids of the ingredients that are not in the seeded catalog.
const (
	flaxseed        = 2262075
	strawberries    = 2346409
	greekYogurt     = 330137
	walnuts         = 2346394
	kale            = 323505
	chickpeas       = 2644288
	lentils         = 2644283
	shiitake        = 1999628
	brusselsSprouts = 2685575
	sweetPotato     = 2346404
)

const (
	evoo      = "Extra Virgin Olive Oil"
	broccoli  = "Broccoli, steamed"
	blueberry = "Blueberries"
	oats      = "Rolled Oats"
	salmon    = "Salmon, baked"
	chicken   = "Chicken Breast, cooked"
	rice      = "White Rice, cooked"
)

// The curated recipes, one serving each, built on the staples of Bryan
// Johnson's Blueprint protocol: extra virgin olive oil, cruciferous
// vegetables, berries, legumes, nuts and seeds. The first five need only the
// seeded catalog, so suggestions also work without the USDA import. Tests hold
// every recipe to a green score and one of the first three staples.
var catalog = []template{
	{
		Name: "Salmon, broccoli and olive oil rice bowl", Meal: models.MealDinner, Minutes: 25,
		Ingredients: []ingredient{seed(salmon, 150), seed(broccoli, 250), seed(rice, 100), seed(evoo, 10)},
		Steps:       []string{"Bake the salmon at 200 °C for 12 minutes.", "Steam the broccoli for 4 minutes, so it stays bright green.", "Serve both over the rice and pour the olive oil on raw."},
	},
	{
		Name: "Blueberry oat bowl with olive oil", Meal: models.MealBreakfast, Minutes: 10, Vegetarian: true,
		Ingredients: []ingredient{seed(oats, 60), seed(blueberry, 200), seed(evoo, 5)},
		Steps:       []string{"Simmer the oats in water for 5 minutes.", "Stir in half of the blueberries.", "Top with the rest and the olive oil."},
	},
	{
		Name: "Lemon chicken with broccoli and olive oil", Meal: models.MealLunch, Minutes: 20,
		Ingredients: []ingredient{seed(chicken, 150), seed(broccoli, 300), seed(evoo, 12)},
		Steps:       []string{"Slice the cooked chicken and warm it with lemon juice.", "Steam the broccoli for 4 minutes.", "Dress both with the olive oil, garlic and pepper."},
	},
	{
		Name: "Savoury broccoli oats", Meal: models.MealLunch, Minutes: 15, Vegetarian: true,
		Ingredients: []ingredient{seed(oats, 70), seed(broccoli, 300), seed(evoo, 10)},
		Steps:       []string{"Simmer the oats in water with herbs for 5 minutes.", "Steam the broccoli and chop it.", "Fold it in and finish with the olive oil."},
	},
	{
		Name: "Warm blueberries with crisp oats", Meal: models.MealSnack, Minutes: 8, Vegetarian: true,
		Ingredients: []ingredient{seed(blueberry, 200), seed(oats, 15)},
		Steps:       []string{"Toast the oats in a dry pan.", "Warm the blueberries with cinnamon until they burst.", "Scatter the oats on top."},
	},
	{
		Name: "Super veggie lentil bowl", Meal: models.MealLunch, Minutes: 30, Vegetarian: true,
		Ingredients: []ingredient{usda(lentils, 60), seed(broccoli, 250), usda(shiitake, 80), seed(evoo, 12)},
		Steps:       []string{"Boil the lentils for 20 minutes and drain.", "Steam the broccoli and the mushrooms for 5 minutes.", "Mix with the olive oil, cumin and lemon juice."},
	},
	{
		Name: "Berry, walnut and flax pudding", Meal: models.MealBreakfast, Minutes: 10, Vegetarian: true,
		Ingredients: []ingredient{usda(greekYogurt, 150), usda(strawberries, 150), seed(blueberry, 100), usda(walnuts, 15), usda(flaxseed, 12)},
		Steps:       []string{"Stir the ground flaxseed into the yogurt and rest it for 5 minutes.", "Fold in the berries.", "Top with the chopped walnuts."},
	},
	{
		Name: "Kale, chickpea and walnut salad", Meal: models.MealLunch, Minutes: 12, Vegetarian: true,
		Ingredients: []ingredient{usda(kale, 120), usda(chickpeas, 180), usda(walnuts, 15), seed(evoo, 8)},
		Steps:       []string{"Rub the olive oil and lemon juice into the chopped kale.", "Rinse the chickpeas, which washes off much of the salt.", "Toss everything with the walnuts."},
	},
	{
		Name: "Salmon with Brussels sprouts and sweet potato", Meal: models.MealDinner, Minutes: 35,
		Ingredients: []ingredient{seed(salmon, 140), usda(brusselsSprouts, 220), usda(sweetPotato, 150), seed(evoo, 8)},
		Steps:       []string{"Roast the diced sweet potato at 200 °C for 15 minutes.", "Add the halved sprouts and the salmon for 12 minutes more.", "Finish with the olive oil and lemon."},
	},
	{
		Name: "Strawberry flax yogurt", Meal: models.MealSnack, Minutes: 5, Vegetarian: true,
		Ingredients: []ingredient{usda(strawberries, 200), usda(greekYogurt, 100), usda(flaxseed, 10)},
		Steps:       []string{"Slice the strawberries.", "Stir the ground flaxseed into the yogurt.", "Serve the berries on top."},
	},
}

// FoodKeys lists what Suggest needs loaded: the USDA ids and seeded names of
// every ingredient.
func FoodKeys() (fdcIDs []int64, names []string) {
	seen := map[ingredient]bool{}
	for _, tpl := range catalog {
		for _, in := range tpl.Ingredients {
			in.grams = 0
			if seen[in] {
				continue
			}
			seen[in] = true
			if in.fdcID != 0 {
				fdcIDs = append(fdcIDs, in.fdcID)
			} else {
				names = append(names, in.name)
			}
		}
	}
	return fdcIDs, names
}

func (in ingredient) is(f models.Food) bool {
	if f.OwnerUserID != nil {
		return false
	}
	if in.fdcID != 0 {
		return f.FDCID != nil && *f.FDCID == in.fdcID
	}
	return f.FDCID == nil && f.Name == in.name
}

// build makes the recipe at size servings, in whole grams, with its score. It
// fails when a food is missing or has no energy value, which would break the
// budget check.
func (tpl template) build(foods []models.Food, size float64) (models.Recipe, []Item, bool) {
	r := models.Recipe{Name: tpl.Name, MealType: tpl.Meal, Minutes: tpl.Minutes, Steps: tpl.Steps}
	var items []Item
	var total models.NutritionSnapshot
	for _, in := range tpl.Ingredients {
		var food *models.Food
		for i := range foods {
			if in.is(foods[i]) {
				food = &foods[i]
				break
			}
		}
		if food == nil || food.Nutrition.CaloriesKcal <= 0 {
			return r, nil, false
		}
		grams := math.Max(1, math.Round(in.grams*size))
		n := nutrition.Scale(food.Nutrition, grams)
		total.CaloriesKcal += n.CaloriesKcal
		total.ProteinG += n.ProteinG
		total.CarbsG += n.CarbsG
		total.FatG += n.FatG
		items = append(items, Item{*food, grams})
		r.Ingredients = append(r.Ingredients, models.RecipeIngredient{FoodID: food.ID, Name: food.Name, Grams: grams})
	}
	r.Total = models.NutritionSnapshot{
		CaloriesKcal: nutrition.Round(total.CaloriesKcal, 1), ProteinG: nutrition.Round(total.ProteinG, 1),
		CarbsG: nutrition.Round(total.CarbsG, 1), FatG: nutrition.Round(total.FatG, 1),
	}
	Assess(&r, items, nil)
	return r, items, true
}
