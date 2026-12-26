package httpapi

// The Coach's tools (US-16): the model looks up real foods, then shows one
// recipe card. Both only read data. The model's arguments are untrusted input,
// so every one is checked here; a bad call gets an "Error: ..." result the
// model can read and correct.

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/dietnow/backend/internal/coach"
	"github.com/dietnow/backend/internal/foodscore"
	"github.com/dietnow/backend/internal/longevity"
	"github.com/dietnow/backend/internal/models"
	"github.com/dietnow/backend/internal/nutrition"
	"github.com/dietnow/backend/internal/recipes"
	"github.com/dietnow/backend/internal/repository"
)

// coachTools are offered on every question; the model decides if it needs them.
var coachTools = []coach.Tool{
	{
		Name:        "search_foods",
		Description: "Search the USDA food database for one food. Returns up to 8 close matches with id and nutrition per 100 g; they may include other foods with similar words. If none fits, search again with other words.",
		Parameters: json.RawMessage(`{"type":"object","additionalProperties":false,"required":["query"],"properties":{
			"query":{"type":"string","description":"one specific food in English, in few words that will all be in its name, e.g. rice white, chicken breast, egg whole (not a group like vegetables)"}}}`),
	},
	{
		Name:        "show_recipe",
		Description: "Show the user one recipe card they can log or save. Use only food ids from search_foods; the app computes the nutrition. Give onHand only when the user listed foods they have; otherwise an empty array.",
		Parameters: json.RawMessage(`{"type":"object","additionalProperties":false,"required":["language","name","mealType","minutes","ingredients","steps","onHand"],"properties":{
			"language":{"type":"string","description":"the language of the user's latest message, e.g. English, Romanian"},
			"name":{"type":"string"},
			"mealType":{"type":"string","enum":["breakfast","lunch","dinner","snack"]},
			"minutes":{"type":"integer","description":"total time to make it"},
			"ingredients":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["foodId","grams"],"properties":{
				"foodId":{"type":"integer"},"grams":{"type":"number"}}}},
			"steps":{"type":"array","items":{"type":"string"}},
			"onHand":{"type":"array","description":"the foods the user said they have, each named in the user's own words without amounts (eggs, not 3 eggs), with the id of the card food that uses it; an empty array when they listed none","items":{"type":"object","additionalProperties":false,"required":["item","foodId"],"properties":{
				"item":{"type":"string"},"foodId":{"type":"integer"}}}}}}`),
	},
}

// Few results keep the tool reply, and so the next request, small.
const foodSearchLimit = 8

// coachTurn runs the tools for one question. It remembers the foods its
// searches returned, since a recipe may only use those: left free, the model
// invents food ids. Search applies the user's food visibility, so found foods
// are always ones the user may see.
type coachTurn struct {
	foodFilter repository.FoodFilter
	s          *server
	userID     uint
	// question is the user's latest message, trimmed: a fridge recipe's
	// onHand foods must be in it (US-17).
	question string
	// Today's calorie target and what is left of the day; without a profile
	// (zero and nil) the size checks are off.
	kcalTarget float64
	remaining  *Totals
	// What the user ate today, for the gaps a card closes; nil when nothing
	// is logged.
	intake longevity.Intake
	found  map[uint]models.Food
	recipe *models.Recipe
	// onStep shows each tool call in the chat while the answer streams.
	onStep func(step)
}

// step is one tool call as the chat shows it: sent when it starts, and again
// with Done when its result is in.
type step struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Input  string `json:"input"` // the food searched, or the recipe's name
	Done   bool   `json:"done"`
	OK     bool   `json:"ok"`
	Result string `json:"result,omitempty"` // "5 foods", "no match", "572 kcal"
}

// run executes one tool call and returns its result for the model.
func (t *coachTurn) run(ctx context.Context, call coach.ToolCall) string {
	s := step{ID: call.ID, Name: call.Function.Name, Input: toolInput(call.Function.Arguments)}
	t.onStep(s)
	var out string
	switch s.Name {
	case "search_foods":
		var n int
		out, n = t.searchFoods(ctx, call.Function.Arguments)
		s.OK = n > 0
		switch n {
		case 0:
			s.Result = "no match"
		case 1:
			s.Result = "1 food"
		default:
			s.Result = fmt.Sprintf("%d foods", n)
		}
	case "show_recipe":
		before := t.recipe
		out = t.showRecipe(call.Function.Arguments)
		// Without this nudge the model often gives up and answers without a
		// card; with too few foods it should ask for more instead.
		if t.recipe == nil && out != errTooLittleOnHand {
			out += " Fix it and call show_recipe again."
		}
		s.OK = before == nil && t.recipe != nil
		if s.OK {
			s.Result = fmt.Sprintf("%.0f kcal", t.recipe.Total.CaloriesKcal)
		}
	default:
		out = "Error: unknown tool " + s.Name
	}
	s.Done = true
	t.onStep(s)
	return out
}

// toolInput is what the chat shows of a call's arguments: the food searched
// or the recipe's name. Bad arguments show as nothing.
func toolInput(args string) string {
	var in struct{ Query, Name string }
	_ = json.Unmarshal([]byte(args), &in)
	return strings.TrimSpace(in.Query + in.Name)
}

// searchFoods returns the result for the model and how many foods it found.
func (t *coachTurn) searchFoods(ctx context.Context, args string) (string, int) {
	var in struct {
		Query string `json:"query"`
	}
	if err := json.Unmarshal([]byte(args), &in); err != nil || strings.TrimSpace(in.Query) == "" {
		return "Error: query is required.", 0
	}
	// The typo-tolerant search always returns its closest foods, related or
	// not, and the model takes beef for berries. So fetch extra and keep only
	// names with every query word in them.
	foods, err := t.s.foods.SearchFiltered(ctx, t.userID, in.Query, 3*foodSearchLimit, t.foodFilter)
	if err != nil {
		t.s.log.Error("coach search foods", "err", err)
		return "Error: the food search failed.", 0
	}
	foods, processed := pickFoods(foods, in.Query)
	if len(foods) == 0 {
		// Without the hint the model kept trying "vegetables", "mixed vegetables"... until it ran out of rounds.
		return fmt.Sprintf("No foods found for %q. Search one specific food in one or two words, e.g. broccoli, carrot, rice white. If a second search for a food finds nothing, it is not in the catalog: do without it and say so.", in.Query), 0
	}
	if t.found == nil {
		t.found = map[uint]models.Food{}
	}
	var b strings.Builder
	for _, f := range foods {
		t.found[f.ID] = f
		n := f.Nutrition
		fmt.Fprintf(&b, "id %d: %s, per 100 g: %.0f kcal, protein %.1f g, carbs %.1f g, fat %.1f g\n",
			f.ID, f.Name, n.CaloriesKcal, n.ProteinG, n.CarbsG, n.FatG)
	}
	if processed {
		b.WriteString("These are only processed forms (flour, puffed, dried...); use one only if the dish needs that form, otherwise change the dish.")
	}
	return b.String(), len(foods)
}

// Words that mark a processed form of a food. Offered next to the plain
// food, the model put rice flour and restaurant fried rice in "chicken and
// rice", and the prompt alone did not stop it.
var processedForms = []string{"flour", "puffed", "dried", "juice", "rind", "restaurant", "pre-gelatinized"}

// pickFoods keeps the search results named like query, at most
// foodSearchLimit. Processed forms are left out unless the query names them
// or nothing else matched; processed reports that last case.
func pickFoods(foods []models.Food, query string) (picked []models.Food, processed bool) {
	var others []models.Food
	for _, f := range foods {
		if !nameMatches(f.Name, query) {
			continue
		}
		if isProcessed(strings.ToLower(f.Name), strings.ToLower(query)) {
			others = append(others, f)
		} else {
			picked = append(picked, f)
		}
	}
	if len(picked) == 0 {
		picked, processed = others, len(others) > 0
	}
	return picked[:min(len(picked), foodSearchLimit)], processed
}

func isProcessed(name, query string) bool {
	for _, w := range processedForms {
		if strings.Contains(name, w) && !strings.Contains(query, w) {
			return true
		}
	}
	return false
}

// nameMatches reports whether every word of query is in the food name, in
// any order. Plural endings are dropped ("berries" -> "berr", "tomatoes" ->
// "tomato", "eggs" -> "egg") so the singular matches too.
func nameMatches(name, query string) bool {
	name = strings.ToLower(name)
	for _, w := range strings.FieldsFunc(strings.ToLower(query), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) }) {
		switch {
		case strings.HasSuffix(w, "ies"):
			w = strings.TrimSuffix(w, "ies")
		case strings.HasSuffix(w, "oes"):
			w = strings.TrimSuffix(w, "es")
		case strings.HasSuffix(w, "s") && !strings.HasSuffix(w, "ss"):
			w = strings.TrimSuffix(w, "s")
		}
		if !strings.Contains(name, w) {
			return false
		}
	}
	return true
}

// Recipe card limits: enough for a home meal, small enough for a card.
const (
	maxLanguageName  = 30
	maxRecipeName    = 100
	maxRecipeMinutes = 240
	maxRecipeItems   = 15
)

// Fridge recipes (US-17): the card may add these staples to what the user has.
const maxOnHandItem = 40 // characters of one onHand item

var pantryStapleWords = []string{"salt", "oil", "water", "vinegar", "spices"}

// errTooLittleOnHand gets no retry nudge: the model should ask for more foods.
const errTooLittleOnHand = "Error: the card needs at least one food the user has besides pantry staples. If they have too little for a meal, call no tool and name one to three foods to add."

// isPantryStaple reports whether a food is a staple: a staple word is a whole
// word of the name's first comma-separated part, so "Oil, olive" and "Extra
// Virgin Olive Oil" are, "Tuna, canned in oil" and "Watermelon" are not.
func isPantryStaple(name string) bool {
	head, _, _ := strings.Cut(strings.ToLower(name), ",")
	for _, w := range strings.FieldsFunc(head, func(r rune) bool { return !unicode.IsLetter(r) }) {
		if slices.Contains(pantryStapleWords, w) {
			return true
		}
	}
	return false
}

func (t *coachTurn) showRecipe(args string) string {
	if t.recipe != nil {
		return "Error: only one recipe per answer, and one is already shown."
	}
	var in struct {
		Language    string          `json:"language"`
		Name        string          `json:"name"`
		MealType    models.MealType `json:"mealType"`
		Minutes     int             `json:"minutes"`
		Ingredients []struct {
			FoodID uint    `json:"foodId"`
			Grams  float64 `json:"grams"`
		} `json:"ingredients"`
		Steps  []string     `json:"steps"`
		OnHand []onHandItem `json:"onHand"`
	}
	if err := json.Unmarshal([]byte(args), &in); err != nil {
		return "Error: arguments do not match show_recipe."
	}
	name, language := strings.TrimSpace(in.Name), strings.TrimSpace(in.Language)
	switch {
	case language == "" || utf8.RuneCountInString(language) > maxLanguageName:
		return "Error: language must name the language of the user's latest message, e.g. English."
	case name == "" || utf8.RuneCountInString(name) > maxRecipeName:
		return fmt.Sprintf("Error: name must be 1-%d characters.", maxRecipeName)
	case !in.MealType.Valid():
		return "Error: mealType must be breakfast, lunch, dinner or snack."
	case in.Minutes < 1 || in.Minutes > maxRecipeMinutes:
		return fmt.Sprintf("Error: minutes must be 1-%d.", maxRecipeMinutes)
	case len(in.Ingredients) == 0 || len(in.Ingredients) > maxRecipeItems:
		return fmt.Sprintf("Error: give 1-%d ingredients.", maxRecipeItems)
	case len(in.Steps) == 0 || len(in.Steps) > maxRecipeItems:
		return fmt.Sprintf("Error: give 1-%d steps.", maxRecipeItems)
	}

	recipe := models.Recipe{Name: name, MealType: in.MealType, Minutes: in.Minutes, Steps: in.Steps}
	var total Totals
	var items []recipes.Item
	listed := map[uint]bool{}
	for _, item := range in.Ingredients {
		if listed[item.FoodID] {
			return fmt.Sprintf("Error: food %d is listed twice; give each food once, with all its grams.", item.FoodID)
		}
		listed[item.FoodID] = true
		if !nutrition.ValidPortion(item.Grams) {
			return fmt.Sprintf("Error: grams of food %d must be more than 0 and at most %.0f.", item.FoodID, nutrition.MaxPortionG)
		}
		food, ok := t.found[item.FoodID]
		if !ok {
			return fmt.Sprintf("Error: food %d not found in this answer's search_foods results; search for it first.", item.FoodID)
		}
		recipe.Ingredients = append(recipe.Ingredients, models.RecipeIngredient{FoodID: food.ID, Name: food.Name, Grams: item.Grams})
		total.add(nutrition.Scale(food.Nutrition, item.Grams))
		items = append(items, recipes.Item{Food: food, Grams: item.Grams})
	}
	recipe.Total = models.NutritionSnapshot(total.rounded())
	if len(in.OnHand) > 0 {
		if msg := t.checkOnHand(&recipe, in.OnHand, listed); msg != "" {
			return msg
		}
	}
	if msg := t.checkBudget(&recipe, items); msg != "" {
		return msg
	}
	// The score, the tags and the gaps closed are ours, never the model's (US-22).
	recipes.Assess(&recipe, items, t.intake)
	t.recipe = &recipe
	// The model writes its text after this, so it quotes our numbers, not its
	// own guess. Told "reply in the language of the user's message" here, it
	// answered English questions in Dutch; the language it named itself holds.
	uses := ""
	if len(recipe.OnHand) > 0 {
		uses = fmt.Sprintf("It uses the user's %s; if they listed other foods, name in a few words the ones left out. ", strings.Join(recipe.OnHand, ", "))
	}
	return fmt.Sprintf("Shown: %s, %.0f kcal, protein %.0f g, carbs %.0f g, fat %.0f g. %sThe card lists the ingredients and steps, so do not list them: say in one or two sentences why it fits, with its kcal and protein. %sReply in %s.",
		name, recipe.Total.CaloriesKcal, recipe.Total.ProteinG, recipe.Total.CarbsG, recipe.Total.FatG, verdictNote(recipe), uses, language)
}

// verdictNote gives the model the score and the gaps closed, as on the card.
func verdictNote(r models.Recipe) string {
	note := ""
	if r.LongevityScore != nil {
		note = fmt.Sprintf("Longevity score %d/100. ", *r.LongevityScore)
	}
	if len(r.Closes) > 0 {
		note += "Longevity gaps it helps close: " + closesText(r.Closes) + ". "
	}
	return note
}

// checkBudget holds a card to what is left today: its calories, and each macro
// that still has something left. Targets already used up cannot be met by any
// meal, so the card says so instead (US-22).
func (t *coachTurn) checkBudget(recipe *models.Recipe, items []recipes.Item) string {
	// Some USDA foods, oils among them, list no energy: count it from their
	// macros here, or a card could hide hundreds of calories.
	energy := 0.0
	for _, it := range items {
		energy += foodscore.PortionEnergyKcal(it.Food, it.Grams)
	}
	kcal := max(recipe.Total.CaloriesKcal, nutrition.Round(energy, 1))
	if limit := t.kcalLimit(recipe.MealType); limit > 0 && kcal > limit {
		return fmt.Sprintf("Error: this recipe is %.0f kcal; keep a %s under %.0f kcal (its usual size, and what is left today).",
			kcal, recipe.MealType, limit)
	}
	if t.remaining == nil {
		return ""
	}
	budget := models.RecipeBudget{Remaining: models.Macros(*t.remaining), Over: []string{}}
	if t.remaining.CaloriesKcal <= 0 {
		budget.Over = append(budget.Over, "calories")
	}
	for _, m := range []struct {
		name       string
		used, left float64
	}{
		{"protein", recipe.Total.ProteinG, t.remaining.ProteinG},
		{"carbs", recipe.Total.CarbsG, t.remaining.CarbsG},
		{"fat", recipe.Total.FatG, t.remaining.FatG},
	} {
		switch {
		case m.left <= 0:
			budget.Over = append(budget.Over, m.name)
		case m.used > m.left:
			return fmt.Sprintf("Error: this recipe has %.0f g %s, but only %.0f g %s is left today; use less of the foods that bring it.",
				m.used, m.name, m.left, m.name)
		}
	}
	recipe.Budget = &budget
	return ""
}

// amountWords lead an amount the card's "Uses what you have" need not repeat.
var amountWords = []string{"a", "an", "some", "few", "couple", "of", "half", "handful", "bunch", "piece", "pieces", "can", "cans"}

// withoutAmount trims an onHand item and drops a leading amount: "3 eggs" and
// "some potatoes" become "eggs" and "potatoes". The model is asked to leave
// amounts out but does not always. An item that is only an amount is kept.
func withoutAmount(item string) string {
	item = strings.TrimSpace(item)
	rest := item
	for {
		word, after, _ := strings.Cut(rest, " ")
		if after == "" || !(strings.ContainsFunc(word, unicode.IsDigit) || slices.Contains(amountWords, strings.ToLower(word))) {
			break
		}
		rest = strings.TrimSpace(after)
	}
	return rest
}

// onHandItem is one food the user said they have, and the card food that uses it.
type onHandItem struct {
	Item   string `json:"item"`
	FoodID uint   `json:"foodId"`
}

// checkOnHand holds a fridge recipe (US-17) to the foods the user listed in
// their question, plus pantry staples. On success it fills recipe.OnHand and
// marks the staples; otherwise it returns the error for the model.
func (t *coachTurn) checkOnHand(recipe *models.Recipe, onHand []onHandItem, listed map[uint]bool) string {
	if len(onHand) > maxRecipeItems {
		return fmt.Sprintf("Error: give at most %d onHand foods.", maxRecipeItems)
	}
	covered := map[uint]bool{}
	for _, e := range onHand {
		item := withoutAmount(e.Item)
		switch {
		case item == "" || utf8.RuneCountInString(item) > maxOnHandItem:
			return fmt.Sprintf("Error: each onHand item must be 1-%d characters.", maxOnHandItem)
		case slices.ContainsFunc(recipe.OnHand, func(s string) bool { return strings.EqualFold(s, item) }):
			return fmt.Sprintf("Error: %q is in onHand twice.", item)
		case !nameMatches(t.question, item):
			return fmt.Sprintf("Error: %q is not in the user's message; in onHand give only foods the user said they have, in their own words.", item)
		case !listed[e.FoodID]:
			return fmt.Sprintf("Error: onHand food %d is not on the card; give the id of the card food that uses %q.", e.FoodID, item)
		}
		covered[e.FoodID] = true
		recipe.OnHand = append(recipe.OnHand, item)
	}
	hasFood := false // one the user has, besides staples
	for i, in := range recipe.Ingredients {
		staple := isPantryStaple(in.Name)
		switch {
		case covered[in.FoodID]:
			hasFood = hasFood || !staple
		case !staple:
			return fmt.Sprintf("Error: food %d (%s) is not one the user has; use only the foods they listed, plus salt, spices, oil, water or vinegar.", in.FoodID, in.Name)
		default:
			recipe.Ingredients[i].Pantry = true
		}
	}
	if !hasFood {
		return errTooLittleOnHand
	}
	return ""
}

// Usual meal sizes, as shares of the daily calorie target. The day context
// gives them to the model; show_recipe holds the cards to them.
const (
	mainMealShare = 1.0 / 3
	snackShare    = 0.1
)

// kcalLimit is the most a card for meal may hold, or 0 without targets: 30%
// over the meal's usual size, and never more than what is left today (US-22).
// The model often sized dinner to all that was left, half the day on an empty
// one. Once nothing is left, only the usual size counts.
func (t *coachTurn) kcalLimit(meal models.MealType) float64 {
	if t.kcalTarget <= 0 {
		return 0
	}
	limit := usualKcal(t.kcalTarget, meal)
	if t.remaining != nil && t.remaining.CaloriesKcal > 0 {
		limit = min(limit, t.remaining.CaloriesKcal)
	}
	return limit
}

// usualKcal is the most a meal of this type usually holds: 30% over its share
// of the daily target.
func usualKcal(target float64, meal models.MealType) float64 {
	share := mainMealShare
	if meal == models.MealSnack {
		share = snackShare
	}
	return target * share * 1.3
}

// recipeNote sums up a stored recipe card in one line for the model, so a
// follow-up like "make it without chicken" knows what was shown.
func recipeNote(r models.Recipe) string {
	items := make([]string, len(r.Ingredients))
	for i, in := range r.Ingredients {
		items[i] = fmt.Sprintf("%s %.0f g", in.Name, in.Grams)
	}
	return fmt.Sprintf("%s (%s, %.0f kcal): %s", r.Name, r.MealType, r.Total.CaloriesKcal, strings.Join(items, ", "))
}
