package repository

import (
	"context"

	"github.com/dietnow/backend/internal/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type FavoriteFoodRepository struct{ db *gorm.DB }

func NewFavoriteFoodRepository(db *gorm.DB) *FavoriteFoodRepository {
	return &FavoriteFoodRepository{db: db}
}

func (r *FavoriteFoodRepository) Save(ctx context.Context, userID, foodID uint) error {
	if _, err := NewFoodRepository(r.db).GetVisible(ctx, userID, foodID); err != nil {
		return err
	}
	return r.db.WithContext(ctx).Clauses(clause.OnConflict{DoNothing: true}).
		Create(&models.FavoriteFood{UserID: userID, FoodID: foodID}).Error
}

func (r *FavoriteFoodRepository) Remove(ctx context.Context, userID, foodID uint) error {
	return r.db.WithContext(ctx).Where("user_id = ? AND food_id = ?", userID, foodID).
		Delete(&models.FavoriteFood{}).Error
}

func (r *FavoriteFoodRepository) List(ctx context.Context, userID uint) ([]models.Food, error) {
	foods := []models.Food{}
	err := r.db.WithContext(ctx).Model(&models.Food{}).Scopes(VisibleFoodsFor(userID)).
		Joins("JOIN favorite_foods ON favorite_foods.food_id = foods.id AND favorite_foods.user_id = ?", userID).
		Order("favorite_foods.created_at DESC, foods.id DESC").Find(&foods).Error
	return foods, err
}

// SavedIDs checks a whole result page without one query per food.
func (r *FavoriteFoodRepository) SavedIDs(ctx context.Context, userID uint, foodIDs []uint) (map[uint]bool, error) {
	saved := map[uint]bool{}
	if len(foodIDs) == 0 {
		return saved, nil
	}
	var ids []uint
	err := r.db.WithContext(ctx).Model(&models.FavoriteFood{}).
		Where("user_id = ? AND food_id IN ?", userID, foodIDs).Pluck("food_id", &ids).Error
	for _, id := range ids {
		saved[id] = true
	}
	return saved, err
}
