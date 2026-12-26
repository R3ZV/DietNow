package longevity

import (
	"github.com/dietnow/backend/internal/foodscore"
	"github.com/dietnow/backend/internal/models"
)

// USDA data has no polyphenol values, so the curated foods take theirs from
// Phenol-Explorer 3.6 (phenol-explorer.eu, contents/food/<id>): the mean of
// "Polyphenols, total" by Folin assay, mg per 100 g fresh weight, raw food.
// Lentils and black beans are left out on purpose: their means rest on 2-4
// samples spread more than tenfold. A food in neither place counts as zero,
// so the total is a lower bound.
var polyphenolsByKey = map[string]float64{
	"almonds": 287.09, "apples": 200.96, "avocado": 152.12, "blueberries": 223.41,
	"broccoli": 198.55, "brown-rice": 94.52, "evoo": 55.14, "garlic": 87.04,
	"kale": 176.67, "oats": 26.4, "olives": 161.24, "potato": 70.23,
	"spinach": 248.14, "sweet-potato": 74, "tomatoes": 45.06, "walnuts": 1574.82,
}

// The curated "berries" entry covers three foods with different values.
var polyphenolsByFDCID = map[int64]float64{
	2727581: 569.43, // blackberries
	2346410: 154.65, // raspberries
	2346409: 289.2,  // strawberries
}

// polyphenolsPer100g prefers the value stored on the food.
func polyphenolsPer100g(f models.Food) float64 {
	if mg, ok := f.Antioxidants["polyphenols_mg"].(float64); ok && mg > 0 {
		return mg
	}
	if f.FDCID != nil {
		if mg, ok := polyphenolsByFDCID[*f.FDCID]; ok {
			return mg
		}
	}
	e, _ := foodscore.Match(f)
	return polyphenolsByKey[e.Key]
}

// Compound reports whether a nutrient is one of the longevity compounds US-22
// is about. When missing they are named before vitamins and minerals, which a
// single vegetable often covers several times over.
func Compound(key string) bool { return key == "polyphenols" || key == "omega3" }

// PortionOf is a portion of a food with everything the analysis needs.
func PortionOf(f models.Food, grams float64) Portion {
	return Portion{Per100g: f.Micros, PolyphenolsMG: polyphenolsPer100g(f), Grams: grams}
}
