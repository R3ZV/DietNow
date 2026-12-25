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

// ListCatalog loads the global foods with one of these USDA ids or exact
// names: the foods the curated recipes are made of (US-22).
func (r *FoodRepository) ListCatalog(ctx context.Context, fdcIDs []int64, names []string) ([]models.Food, error) {
	var foods []models.Food
	err := r.db.WithContext(ctx).
		Where("owner_user_id IS NULL AND (fdc_id IN ? OR (fdc_id IS NULL AND name IN ?))", fdcIDs, names).
		Order("id").Find(&foods).Error
	return foods, err
}
