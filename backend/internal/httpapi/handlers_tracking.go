package httpapi

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/dietnow/backend/internal/auth"
	"github.com/dietnow/backend/internal/foodscore"
	"github.com/dietnow/backend/internal/longevity"
	"github.com/dietnow/backend/internal/models"
	"github.com/dietnow/backend/internal/nutrition"
	"github.com/dietnow/backend/internal/repository"
)

// GET /api/foods?q=chicken&limit=20&sort=protein&tags=vegetarian&maxKcal=200 —
// global foods plus the caller's private ones, nutrition per 100 g (US-09),
// optionally filtered and sorted (#62).
func (s *server) searchFoods(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())
	params := r.URL.Query()
	filter, fields := parseFoodFilter(params)
	q := strings.TrimSpace(params.Get("q"))
	if n := utf8.RuneCountInString(q); n < 2 || n > 100 {
		fields["q"] = "search text must be 2-100 characters"
	}
	limit := 25
	if raw := params.Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > 100 {
			fields["limit"] = "must be between 1 and 100"
		} else {
			limit = n
		}
	}
	if len(fields) > 0 {
		WriteValidationError(w, fields)
		return
	}
	foods, err := s.foods.SearchFiltered(r.Context(), user.ID, q, limit, filter)
	if err != nil {
		s.internalError(w, "search foods", err)
		return
	}
	ids := make([]uint, len(foods))
	for i, food := range foods {
		ids[i] = food.ID
	}
	saved, err := s.favorites.SavedIDs(r.Context(), user.ID, ids)
	if err != nil {
		s.internalError(w, "load food favorites", err)
		return
	}
	out := make([]foodSearchResult, 0, len(foods))
	for _, food := range foods {
		out = append(out, presentFood(food, saved[food.ID]))
	}
	WriteJSON(w, http.StatusOK, map[string]any{"foods": out})
}

// parseFoodFilter reads the optional sort, tags and maxKcal search parameters
// (#62). Empty values count as absent. It returns every invalid field.
func parseFoodFilter(v url.Values) (repository.FoodFilter, map[string]string) {
	f := repository.FoodFilter{Sort: repository.SortRelevance}
	errs := map[string]string{}
	switch sort := repository.FoodSort(v.Get("sort")); sort {
	case "", repository.SortRelevance:
	case repository.SortProtein, repository.SortCalories:
		f.Sort = sort
	default:
		errs["sort"] = "must be relevance, protein or calories"
	}
	selected := map[repository.DietTag]bool{}
	for _, raw := range v["tags"] {
		if raw == "" {
			continue
		}
		for _, item := range strings.Split(raw, ",") {
			tag := repository.DietTag(strings.TrimSpace(item))
			if !slices.Contains(repository.DietTags, tag) {
				errs["tags"] = "must be a comma-separated list of high-protein, vegetarian, low-fat, low-carb"
				break
			}
			selected[tag] = true
		}
	}
	for _, tag := range repository.DietTags {
		if selected[tag] {
			f.Tags = append(f.Tags, tag)
		}
	}
	if raw := v.Get("maxKcal"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > 1000 {
			errs["maxKcal"] = "must be a whole number between 1 and 1000"
		} else {
			f.MaxKcal = n
		}
	}
	return f, errs
}

type createMealRequest struct {
	Date     string          `json:"date"` // YYYY-MM-DD
	MealType models.MealType `json:"mealType"`
	FoodID   uint            `json:"foodId"`
	Grams    float64         `json:"grams"`
}

// POST /api/meals logs a portion of a food into one of the four meals
// (US-10). The nutrition is scaled from the per-100 g values and frozen on
// the entry.
func (s *server) createMeal(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())
	var in createMealRequest
	if !decodeJSON(w, r, &in) {
		return
	}
	fields := map[string]string{}
	day, err := models.ParseLocalDate(in.Date)
	if err != nil {
		fields["date"] = "required, format YYYY-MM-DD"
	}
	if !in.MealType.Valid() {
		fields["mealType"] = "must be breakfast, lunch, dinner or snack"
	}
	if !nutrition.ValidPortion(in.Grams) {
		fields["grams"] = "must be greater than 0 and at most 2000"
	}
	if in.FoodID == 0 {
		fields["foodId"] = "required"
	}
	if len(fields) > 0 {
		WriteValidationError(w, fields)
		return
	}

	food, err := s.foods.GetVisible(r.Context(), user.ID, in.FoodID)
	if errors.Is(err, repository.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "food_not_found", "food not found")
		return
	}
	if err != nil {
		s.internalError(w, "load food", err)
		return
	}

	entry := models.NewMealEntry(user.ID, day, in.MealType, food, in.Grams)
	entry.Nutrition = nutrition.Scale(food.Nutrition, in.Grams)
	if err := s.meals.Create(r.Context(), &entry); err != nil {
		s.internalError(w, "create meal entry", err)
		return
	}
	WriteJSON(w, http.StatusCreated, entry)
}

// GET /api/meals?date=YYYY-MM-DD
func (s *server) listMeals(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())
	day, err := models.ParseLocalDate(r.URL.Query().Get("date"))
	if err != nil {
		WriteValidationError(w, map[string]string{"date": "query parameter date=YYYY-MM-DD is required"})
		return
	}
	entries, err := s.meals.ListForDay(r.Context(), user.ID, day)
	if err != nil {
		s.internalError(w, "list meals", err)
		return
	}
	if entries == nil {
		entries = []models.MealEntry{}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"date": day, "entries": entries})
}

// DELETE /api/meals/{id}
func (s *server) deleteMeal(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())
	id, err := strconv.ParseUint(r.PathValue("id"), 10, 64)
	if err != nil {
		WriteError(w, http.StatusNotFound, "not_found", "meal entry not found")
		return
	}
	err = s.meals.Delete(r.Context(), user.ID, uint(id))
	if errors.Is(err, repository.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "not_found", "meal entry not found")
		return
	}
	if err != nil {
		s.internalError(w, "delete meal", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Totals is a calorie + macro amount.
type Totals struct {
	CaloriesKcal float64 `json:"caloriesKcal"`
	ProteinG     float64 `json:"proteinG"`
	CarbsG       float64 `json:"carbsG"`
	FatG         float64 `json:"fatG"`
}

func (t *Totals) add(n models.NutritionSnapshot) {
	t.CaloriesKcal += n.CaloriesKcal
	t.ProteinG += n.ProteinG
	t.CarbsG += n.CarbsG
	t.FatG += n.FatG
}

func (t Totals) rounded() Totals {
	return Totals{
		CaloriesKcal: nutrition.Round(t.CaloriesKcal, 1),
		ProteinG:     nutrition.Round(t.ProteinG, 1),
		CarbsG:       nutrition.Round(t.CarbsG, 1),
		FatG:         nutrition.Round(t.FatG, 1),
	}
}

// loggedEntry is a meal entry with its food's longevity score, the one food
// search shows; null when the food no longer exists.
type loggedEntry struct {
	models.MealEntry
	LongevityScore *int `json:"longevityScore"`
}

type mealSection struct {
	MealType models.MealType `json:"mealType"`
	Entries  []loggedEntry   `json:"entries"`
	Subtotal Totals          `json:"subtotal"`
	// The meal score of the entries that have one; null for an empty meal.
	LongevityScore *int `json:"longevityScore"`
}

type dailySummary struct {
	dietPreference   string           // profile context for Coach
	intake           longevity.Intake // longevity nutrients eaten; nil when nothing is logged
	AccountCreatedOn models.LocalDate `json:"accountCreatedOn"`
	WeightKG         *float64         `json:"weightKg"` // null when no weigh-in for this day
	Date             models.LocalDate `json:"date"`
	Targets          *Totals          `json:"targets"`   // null until onboarding is done
	Consumed         Totals           `json:"consumed"`  // sum of all four meals
	Remaining        *Totals          `json:"remaining"` // targets - consumed; negative = over budget
	Meals            []mealSection    `json:"meals"`     // always breakfast, lunch, dinner, snack
}

// GET /api/daily-summary?date=YYYY-MM-DD — the dashboard: the four meals with
// subtotals, the day's total, and what is left of the targets (US-08, US-11).
// Without date, "today" is taken in the user's profile time zone.
func (s *server) dailySummary(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())

	out, err := s.loadSummary(r.Context(), user, r.URL.Query().Get("date"))
	if errors.Is(err, errBadDate) {
		WriteValidationError(w, map[string]string{"date": "format YYYY-MM-DD"})
		return
	}
	if err != nil {
		s.internalError(w, "daily summary", err)
		return
	}
	WriteJSON(w, http.StatusOK, out)
}

var errBadDate = errors.New("date must be YYYY-MM-DD")

// loadSummary builds the dashboard of one day. An empty rawDate means today in
// the user's profile time zone. Shared by the dashboard and the Coach (US-14),
// so both always see the same numbers.
func (s *server) loadSummary(ctx context.Context, user models.User, rawDate string) (dailySummary, error) {
	profile, err := s.profiles.Get(ctx, user.ID)
	hasProfile := err == nil
	if err != nil && !errors.Is(err, repository.ErrNotFound) {
		return dailySummary{}, fmt.Errorf("load profile: %w", err)
	}

	var day models.LocalDate
	if rawDate != "" {
		if day, err = models.ParseLocalDate(rawDate); err != nil {
			return dailySummary{}, errBadDate
		}
	} else {
		day = models.TodayIn(profile.Location())
	}

	entries, err := s.meals.ListRangeWithFood(ctx, user.ID, day, day)
	if err != nil {
		return dailySummary{}, fmt.Errorf("list meals: %w", err)
	}

	order := []models.MealType{models.MealBreakfast, models.MealLunch, models.MealDinner, models.MealSnack}
	sections := make([]mealSection, len(order))
	index := map[models.MealType]int{}
	for i, mt := range order {
		sections[i] = mealSection{MealType: mt, Entries: []loggedEntry{}}
		index[mt] = i
	}
	var consumed Totals
	var portions []longevity.Portion
	scored := make([][]foodscore.MealItem, len(order))
	for _, e := range entries {
		i, ok := index[e.MealType]
		if !ok {
			continue
		}
		entry := loggedEntry{MealEntry: e}
		portion := longevity.Portion{Grams: e.PortionGrams}
		if e.Food != nil {
			item := foodscore.ItemOf(*e.Food, e.PortionGrams)
			entry.LongevityScore = &item.Score
			scored[i] = append(scored[i], item)
			portion = longevity.PortionOf(*e.Food, e.PortionGrams)
			entry.Food = nil // the client needs only its name and score
		}
		portions = append(portions, portion)
		sections[i].Entries = append(sections[i].Entries, entry)
		sections[i].Subtotal.add(e.Nutrition)
		consumed.add(e.Nutrition)
	}
	for i := range sections {
		sections[i].Subtotal = sections[i].Subtotal.rounded()
		if meal, err := foodscore.MealScore(scored[i]); err == nil {
			sections[i].LongevityScore = &meal.Score
		}
	}

	weights, err := s.weights.History(ctx, user.ID, day, day)
	if err != nil {
		return dailySummary{}, fmt.Errorf("load daily weight: %w", err)
	}
	out := dailySummary{dietPreference: profile.DietPreference, AccountCreatedOn: models.DateIn(user.CreatedAt, profile.Location()), Date: day, Consumed: consumed.rounded(), Meals: sections}
	if len(weights) > 0 {
		out.WeightKG = &weights[0].WeightKG
	}
	if len(portions) > 0 {
		out.intake = longevity.Sum(portions)
	}
	if hasProfile {
		targets := Totals{
			CaloriesKcal: profile.TargetCalories,
			ProteinG:     profile.TargetProteinG,
			CarbsG:       profile.TargetCarbsG,
			FatG:         profile.TargetFatG,
		}
		remaining := Totals{
			CaloriesKcal: targets.CaloriesKcal - consumed.CaloriesKcal,
			ProteinG:     targets.ProteinG - consumed.ProteinG,
			CarbsG:       targets.CarbsG - consumed.CarbsG,
			FatG:         targets.FatG - consumed.FatG,
		}.rounded()
		out.Targets, out.Remaining = &targets, &remaining
	}
	return out, nil
}

// PUT /api/weights/{date} creates or replaces the caller's weigh-in for that local day.
func (s *server) putWeight(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())
	var in struct {
		WeightKG float64 `json:"weightKg"`
	}
	if !decodeJSON(w, r, &in) {
		return
	}
	fields := map[string]string{}
	day, err := models.ParseLocalDate(r.PathValue("date"))
	if err != nil {
		fields["date"] = "format YYYY-MM-DD"
	}
	kg := in.WeightKG
	if kg < nutrition.MinWeightKG || kg > nutrition.MaxWeightKG || kg != math.Round(kg*10)/10 {
		fields["weightKg"] = "enter 30–300 kg with at most one decimal place"
	}
	if len(fields) > 0 {
		WriteValidationError(w, fields)
		return
	}
	log := models.WeightLog{UserID: user.ID, LoggedOn: day, WeightKG: kg}
	if err := s.weights.Upsert(r.Context(), &log); err != nil {
		s.internalError(w, "save weight", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// GET /api/weights?from=YYYY-MM-DD&to=YYYY-MM-DD
func (s *server) listWeights(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())
	q := r.URL.Query()
	from, err1 := models.ParseLocalDate(q.Get("from"))
	to, err2 := models.ParseLocalDate(q.Get("to"))
	if err1 != nil || err2 != nil {
		WriteValidationError(w, map[string]string{"from": "YYYY-MM-DD required", "to": "YYYY-MM-DD required"})
		return
	}
	logs, err := s.weights.History(r.Context(), user.ID, from, to)
	if err != nil {
		s.internalError(w, "list weights", err)
		return
	}
	if logs == nil {
		logs = []models.WeightLog{}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"entries": logs})
}
