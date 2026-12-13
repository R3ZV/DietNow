package repository

// FoodSort orders search results within each relevance tier (#62).
type FoodSort string

const (
	SortRelevance FoodSort = "relevance" // verified first, then name
	SortProtein   FoodSort = "protein"   // most protein per 100 g first
	SortCalories  FoodSort = "calories"  // fewest kcal per 100 g first
)

// DietTag narrows search results to foods with a nutrition or category trait.
type DietTag string

const (
	TagHighProtein DietTag = "high-protein"
	TagVegetarian  DietTag = "vegetarian"
	TagLowFat      DietTag = "low-fat"
	TagLowCarb     DietTag = "low-carb"
)

// DietTags lists every tag in its canonical order.
var DietTags = []DietTag{TagHighProtein, TagVegetarian, TagLowFat, TagLowCarb}

// Diet tag thresholds, per 100 g and inclusive.
const (
	HighProteinMinG = 10.0
	LowFatMaxG      = 3.0
	LowCarbMaxG     = 5.0
)

// FoodFilter narrows and orders a food search. The zero value applies no
// filter and keeps relevance order. MaxKcal 0 means no limit; otherwise only
// foods with fewer than MaxKcal kcal per 100 g match.
type FoodFilter struct {
	Sort    FoodSort
	Tags    []DietTag
	MaxKcal int
}

// VegetarianCategories are the USDA food categories without meat or fish.
// Foods without a category (seeded and private foods) are never vegetarian.
var VegetarianCategories = []string{
	"Vegetables and Vegetable Products",
	"Cereal Grains and Pasta",
	"Fruits and Fruit Juices",
	"Dairy and Egg Products",
	"Legumes and Legume Products",
	"Nut and Seed Products",
	"Fats and Oils",
	"Baked Products",
	"Sweets",
	"Beverages",
	"Spices and Herbs",
	"Soups, Sauces, and Gravies",
}

// nonVegetarianNamePattern excludes foods from vegetarian categories whose
// name mentions meat or fish, e.g. "Baked beans, canned, with pork".
// Postgres word boundaries (\m, \M) avoid matching inside other words.
const nonVegetarianNamePattern = `\m(beef|pork|ham|bacon|lard|chicken|turkey|duck|lamb|veal|venison|fish|tuna|salmon|anchovy|anchovies|shrimp|crab|sausage|pepperoni|gelatin)\M`
