package repository

import (
	"context"

	"github.com/dietnow/backend/internal/models"
)

// ListVisibleByIDs loads the foods with the given ids that the user may see:
// global foods and the user's own, never soft-deleted ones. Ids that are not
// visible are simply missing from the result; the order is unspecified.
func (r *FoodRepository) ListVisibleByIDs(ctx context.Context, userID uint, ids []uint) ([]models.Food, error) {
	foods := []models.Food{}
	if len(ids) == 0 {
		return foods, nil
	}
	err := r.db.WithContext(ctx).Scopes(VisibleFoodsFor(userID)).Where("id IN ?", ids).Find(&foods).Error
	return foods, err
}
