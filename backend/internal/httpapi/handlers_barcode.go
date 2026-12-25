package httpapi

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/dietnow/backend/internal/auth"
	"github.com/dietnow/backend/internal/foodscore"
	"github.com/dietnow/backend/internal/models"
	"github.com/dietnow/backend/internal/openfoodfacts"
	"github.com/dietnow/backend/internal/repository"
)

// ProductLookup finds a packaged product by its normalized barcode. It returns
// openfoodfacts.ErrNotFound or ErrNoNutrition when there is nothing to log.
type ProductLookup interface {
	Lookup(ctx context.Context, barcode string) (models.Food, error)
}

// productMaxAge is how long a stored product is served without asking Open
// Food Facts again, so recipe changes and corrections still arrive.
const productMaxAge = 30 * 24 * time.Hour

type scannedFood struct {
	foodSearchResult
	Tags []foodscore.Tag `json:"tags"`
}

// foodDetail serves GET /api/foods/barcode/{code} and GET /api/foods/{id}/score.
// ServeMux rejects registering both, as each also matches /api/foods/barcode/score.
func (s *server) foodDetail(w http.ResponseWriter, r *http.Request) {
	switch id, part := r.PathValue("id"), r.PathValue("part"); {
	case id == "barcode":
		s.foodByBarcode(w, r)
	case part == "score":
		s.foodScore(w, r)
	default:
		WriteError(w, http.StatusNotFound, "not_found", "no such API endpoint")
	}
}

// GET /api/foods/barcode/{code} — the scanned product as a shared food, so it
// can be logged, scored and saved like any other.
func (s *server) foodByBarcode(w http.ResponseWriter, r *http.Request) {
	user, _ := auth.UserFrom(r.Context())
	code, ok := openfoodfacts.NormalizeBarcode(r.PathValue("part"))
	if !ok {
		WriteValidationError(w, map[string]string{"code": "must be a valid EAN or UPC barcode"})
		return
	}
	food, err := s.product(r.Context(), code)
	switch {
	case errors.Is(err, openfoodfacts.ErrNotFound):
		WriteError(w, http.StatusNotFound, "product_not_found", "This barcode is not in Open Food Facts yet.")
		return
	case errors.Is(err, openfoodfacts.ErrNoNutrition):
		WriteError(w, http.StatusNotFound, "product_no_nutrition", "Open Food Facts has no usable nutrition facts for this product.")
		return
	case errors.Is(err, errLookupFailed):
		s.log.Warn("barcode lookup", "err", err)
		WriteError(w, http.StatusBadGateway, "barcode_lookup_failed", "Could not reach Open Food Facts. Try again in a moment.")
		return
	case err != nil:
		s.internalError(w, "barcode product", err)
		return
	}
	saved, err := s.favorites.SavedIDs(r.Context(), user.ID, []uint{food.ID})
	if err != nil {
		s.internalError(w, "load food favorites", err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"food": scannedFood{
		foodSearchResult: presentFood(food, saved[food.ID]),
		Tags:             nonNil(foodscore.ScoreFood(food).Tags),
	}})
}

var errLookupFailed = errors.New("product lookup failed")

// product returns the stored product, fetching it when it is new or old. An
// old copy is still served when Open Food Facts cannot be reached.
func (s *server) product(ctx context.Context, code string) (models.Food, error) {
	stored, err := s.foods.GetByBarcode(ctx, code)
	known := err == nil
	if err != nil && !errors.Is(err, repository.ErrNotFound) {
		return models.Food{}, err
	}
	if known && time.Since(stored.UpdatedAt) < productMaxAge {
		return stored, nil
	}
	if s.products == nil {
		err = errors.New("no product database configured")
	} else {
		var fresh models.Food
		if fresh, err = s.products.Lookup(ctx, code); err == nil {
			return s.foods.SaveProduct(ctx, fresh)
		}
	}
	if known {
		return stored, nil
	}
	if errors.Is(err, openfoodfacts.ErrNotFound) || errors.Is(err, openfoodfacts.ErrNoNutrition) {
		return models.Food{}, err
	}
	return models.Food{}, errors.Join(errLookupFailed, err)
}
