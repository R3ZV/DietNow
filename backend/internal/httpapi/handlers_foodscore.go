package httpapi

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/dietnow/backend/internal/auth"
	"github.com/dietnow/backend/internal/foodscore"
	"github.com/dietnow/backend/internal/models"
	"github.com/dietnow/backend/internal/nutrition"
	"github.com/dietnow/backend/internal/repository"
)

// Longevity food scores (#59). The scoring itself lives in package foodscore;
// these handlers only load visible foods and shape the JSON.

const (
	maxScoreIDs   = 100
	maxMealItems  = 30
	idsFieldError = "must be 1-100 comma-separated food ids"
)

type foodScoreResponse struct {
	FoodID     uint                  `json:"foodId"`
	Name       string                `json:"name"`
	Score      int                   `json:"score"`
	Tier       foodscore.Tier        `json:"tier"`
	Source     foodscore.Source      `json:"source"`
	Key        string                `json:"key,omitempty"`
	Components []foodscore.Component `json:"components"`
	Tags       []foodscore.Tag       `json:"tags"`
	Note       string                `json:"note"`
	Comparison *foodscore.Comparison `json:"comparison"`
}

type foodScoreSummary struct {
	FoodID uint             `json:"foodId"`
	Score  int              `json:"score"`
	Tier   foodscore.Tier   `json:"tier"`
	Source foodscore.Source `json:"source"`
	Tags   []foodscore.Tag  `json:"tags"`
}

type mealScoreRequest struct {
	Items []mealScoreItemRequest `json:"items"`
}

type mealScoreItemRequest struct {
	FoodID uint    `json:"foodId"`
	Grams  float64 `json:"grams"`
}

type mealScoreItem struct {
	FoodID       uint           `json:"foodId"`
	Name         string         `json:"name"`
	Grams        float64        `json:"grams"`
	Kcal         float64        `json:"kcal"`
	Score        int            `json:"score"`
	Tier         foodscore.Tier `json:"tier"`
	Share        float64        `json:"share"`
	Contribution float64        `json:"contribution"`
}

type mealScoreResponse struct {
	Score     int             `json:"score"`
	Tier      foodscore.Tier  `json:"tier"`
	TotalKcal float64         `json:"totalKcal"`
	Items     []mealScoreItem `json:"items"`
}

func nonNil[T any](s []T) []T {
	if s == nil {
		return []T{}
	}
	return s
}

func foodNotFound(w http.ResponseWriter) {
	WriteError(w, http.StatusNotFound, "food_not_found", "food not found")
}

// GET /api/foods/{id}/score — one food's score with its full breakdown.
func (s *server) foodScore(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())
	id, err := strconv.ParseUint(r.PathValue("id"), 10, 0)
	if err != nil || id == 0 {
		foodNotFound(w)
		return
	}
	food, err := s.foods.GetVisible(r.Context(), user.ID, uint(id))
	if errors.Is(err, repository.ErrNotFound) {
		foodNotFound(w)
		return
	}
	if err != nil {
		s.internalError(w, "load food for score", err)
		return
	}
	res := foodscore.ScoreFood(food)
	WriteJSON(w, http.StatusOK, foodScoreResponse{
		FoodID: food.ID, Name: food.Name, Score: res.Score, Tier: res.Tier, Source: res.Source, Key: res.Key,
		Components: nonNil(res.Components), Tags: nonNil(res.Tags), Note: res.Note, Comparison: res.Comparison,
	})
}

// parseScoreIDs reads "12,7,99": positive base-10 ids, de-duplicated in
// order (first occurrence wins), 1-100 of them.
func parseScoreIDs(raw string) ([]uint, bool) {
	if strings.TrimSpace(raw) == "" {
		return nil, false
	}
	seen := map[uint]bool{}
	var ids []uint
	for _, part := range strings.Split(raw, ",") {
		n, err := strconv.ParseUint(strings.TrimSpace(part), 10, 0)
		if err != nil || n == 0 {
			return nil, false
		}
		if id := uint(n); !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	return ids, len(ids) <= maxScoreIDs
}

// GET /api/food-scores?ids=12,7,99 — compact scores for badges, in request
// order. Unknown or invisible ids are left out.
func (s *server) foodScores(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())
	ids, ok := parseScoreIDs(r.URL.Query().Get("ids"))
	if !ok {
		WriteValidationError(w, map[string]string{"ids": idsFieldError})
		return
	}
	foods, err := s.visibleFoods(r, user.ID, ids)
	if err != nil {
		s.internalError(w, "load foods for scores", err)
		return
	}
	out := []foodScoreSummary{}
	for _, id := range ids {
		food, ok := foods[id]
		if !ok {
			continue
		}
		res := foodscore.ScoreFood(food)
		out = append(out, foodScoreSummary{FoodID: id, Score: res.Score, Tier: res.Tier, Source: res.Source, Tags: nonNil(res.Tags)})
	}
	WriteJSON(w, http.StatusOK, map[string]any{"scores": out})
}

func (s *server) visibleFoods(r *http.Request, userID uint, ids []uint) (map[uint]models.Food, error) {
	foods, err := s.foods.ListVisibleByIDs(r.Context(), userID, ids)
	if err != nil {
		return nil, err
	}
	byID := make(map[uint]models.Food, len(foods))
	for _, f := range foods {
		byID[f.ID] = f
	}
	return byID, nil
}

// POST /api/meal-scores — the longevity score of a set of portions.
func (s *server) mealScore(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())
	var in mealScoreRequest
	if !decodeJSON(w, r, &in) {
		return
	}
	fields := map[string]string{}
	if len(in.Items) == 0 || len(in.Items) > maxMealItems {
		fields["items"] = "must contain 1-30 foods"
	} else {
		for i, it := range in.Items {
			if it.FoodID == 0 {
				fields[fmt.Sprintf("items[%d].foodId", i)] = "required"
			}
			if !nutrition.ValidPortion(it.Grams) {
				fields[fmt.Sprintf("items[%d].grams", i)] = "must be greater than 0 and at most 2000"
			}
		}
	}
	if len(fields) > 0 {
		WriteValidationError(w, fields)
		return
	}

	ids := make([]uint, len(in.Items))
	for i, it := range in.Items {
		ids[i] = it.FoodID
	}
	foods, err := s.visibleFoods(r, user.ID, ids)
	if err != nil {
		s.internalError(w, "load foods for meal score", err)
		return
	}
	items := make([]foodscore.MealItem, len(in.Items))
	out := mealScoreResponse{Items: make([]mealScoreItem, len(in.Items))}
	total := 0.0
	for i, it := range in.Items {
		food, ok := foods[it.FoodID]
		if !ok {
			foodNotFound(w)
			return
		}
		res := foodscore.ScoreFood(food)
		kcal := foodscore.PortionEnergyKcal(food, it.Grams)
		total += kcal
		items[i] = foodscore.MealItem{Score: res.Score, EnergyKcal: kcal, Grams: it.Grams}
		out.Items[i] = mealScoreItem{
			FoodID: food.ID, Name: food.Name, Grams: it.Grams, Kcal: nutrition.Round(kcal, 1),
			Score: res.Score, Tier: res.Tier,
		}
	}
	meal, err := foodscore.MealScore(items)
	if err != nil {
		s.internalError(w, "meal score", err)
		return
	}
	for i := range out.Items {
		out.Items[i].Share = nutrition.Round(meal.Shares[i], 4)
		out.Items[i].Contribution = nutrition.Round(meal.Contributions[i], 2)
	}
	out.Score, out.Tier, out.TotalKcal = meal.Score, meal.Tier, nutrition.Round(total, 1)
	WriteJSON(w, http.StatusOK, out)
}
