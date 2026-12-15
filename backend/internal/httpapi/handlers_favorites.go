package httpapi

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/dietnow/backend/internal/auth"
	"github.com/dietnow/backend/internal/foodscore"
	"github.com/dietnow/backend/internal/models"
	"github.com/dietnow/backend/internal/repository"
)

type foodSearchResult struct {
	models.Food
	Favorite       bool `json:"favorite"`
	LongevityScore int  `json:"longevityScore"`
}

func presentFood(food models.Food, favorite bool) foodSearchResult {
	return foodSearchResult{Food: food, Favorite: favorite, LongevityScore: foodscore.ScoreFood(food).Score}
}

func (s *server) listFavoriteFoods(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())
	foods, err := s.favorites.List(r.Context(), user.ID)
	if err != nil {
		s.internalError(w, "list favorite foods", err)
		return
	}
	out := make([]foodSearchResult, 0, len(foods))
	for _, food := range foods {
		out = append(out, presentFood(food, true))
	}
	WriteJSON(w, http.StatusOK, map[string]any{"foods": out})
}

// PUT/DELETE are idempotent and always scoped to the signed-in account.
func (s *server) saveFavoriteFood(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())
	id, err := strconv.ParseUint(r.PathValue("id"), 10, 0)
	if err != nil || id == 0 {
		foodNotFound(w)
		return
	}
	saved := r.Method == http.MethodPut
	if saved {
		err = s.favorites.Save(r.Context(), user.ID, uint(id))
	} else {
		err = s.favorites.Remove(r.Context(), user.ID, uint(id))
	}
	if errors.Is(err, repository.ErrNotFound) {
		foodNotFound(w)
		return
	}
	if err != nil {
		s.internalError(w, "save favorite food", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"foodId": id, "favorite": saved})
}
