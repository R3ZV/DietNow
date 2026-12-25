package repository

import (
	"context"
	"errors"

	"github.com/dietnow/backend/internal/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// GetByBarcode returns the shared packaged product with this barcode.
func (r *FoodRepository) GetByBarcode(ctx context.Context, barcode string) (models.Food, error) {
	var food models.Food
	err := r.db.WithContext(ctx).Where("barcode = ? AND owner_user_id IS NULL", barcode).First(&food).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return models.Food{}, ErrNotFound
	}
	return food, err
}

// SaveProduct creates or refreshes the shared food with product's barcode.
// Its id stays the same, so favorites and meal entries keep pointing to it.
func (r *FoodRepository) SaveProduct(ctx context.Context, product models.Food) (models.Food, error) {
	if product.Barcode == nil {
		return models.Food{}, errors.New("product without a barcode")
	}
	product.ID, product.OwnerUserID, product.IsVerified = 0, nil, false
	columns := append([]string{"name", "brand", "serving_g", "serving_unit", "nova_group", "updated_at"}, models.Per100gColumns...)
	err := r.db.WithContext(ctx).Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "barcode"}},
		DoUpdates: clause.AssignmentColumns(columns),
	}).Create(&product).Error
	if err != nil {
		return models.Food{}, err
	}
	return r.GetByBarcode(ctx, *product.Barcode)
}
