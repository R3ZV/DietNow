package database

import (
	"fmt"

	"github.com/dietnow/backend/internal/models"
	"gorm.io/gorm"
)

// seedScoredFoods adds the global foods the longevity scores (#59) need that
// neither the seed catalog nor the USDA Foundation dataset provides. Like the
// rest of the seed it is idempotent: Attrs only applies when creating.
func seedScoredFoods(tx *gorm.DB) error {
	foods := []models.Food{
		{
			Name:       "Potato chips, fried",
			IsVerified: true,
			Nutrition:  models.Macros{CaloriesKcal: 536, ProteinG: 7.0, CarbsG: 53.0, FatG: 34.0},
			Micros:     models.Micros{FiberG: 4.4, SodiumMG: 525, PotassiumMG: 1275},
		},
		{
			Name:       "White Rice, cooked",
			IsVerified: true,
			Nutrition:  models.Macros{CaloriesKcal: 130, ProteinG: 2.7, CarbsG: 28.2, FatG: 0.3},
			Micros:     models.Micros{FiberG: 0.4, PotassiumMG: 35, SodiumMG: 1},
		},
	}
	for i := range foods {
		f := foods[i]
		if err := tx.Where("name = ? AND owner_user_id IS NULL AND barcode IS NULL", f.Name).Attrs(f).FirstOrCreate(&f).Error; err != nil {
			return fmt.Errorf("seed scored food %q: %w", f.Name, err)
		}
	}
	return nil
}
