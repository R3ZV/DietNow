package database

import (
	"fmt"

	"github.com/dietnow/backend/internal/models"
	"gorm.io/gorm"
)

// AllModels is the ordered list of entities AutoMigrate manages. Order matters
// for foreign keys: referenced tables (User, Food) come before the tables that
// point at them.
var AllModels = []any{
	&models.User{},
	&models.UserProfile{},
	&models.Food{},
	&models.FavoriteFood{},
	&models.WeightLog{},
	&models.MealEntry{},
	&models.Session{},
	&models.ChatMessage{},
}

// Migrate creates/updates all tables, columns, indexes, foreign keys, and CHECK
// constraints directly from the Go struct definitions. This is GORM's built-in
// migrator, plus the PostgreSQL edit-distance extension. Invariants (uniqueness,
// checks) are declared via struct tags on the models.
//
// AutoMigrate is additive and idempotent: it adds missing tables/columns/indexes
// but never drops columns, so it is safe to run on every boot.
func Migrate(db *gorm.DB) error {
	if err := db.Exec("CREATE EXTENSION IF NOT EXISTS fuzzystrmatch").Error; err != nil {
		return fmt.Errorf("enable fuzzystrmatch (requires extension creation privileges): %w", err)
	}
	if err := db.AutoMigrate(AllModels...); err != nil {
		return fmt.Errorf("auto-migrate: %w", err)
	}
	// Legacy profiles did not retain the original weight. Snapshot their last
	// known profile weight once rather than moving the baseline on every edit.
	return db.Model(&models.UserProfile{}).Where("starting_weight_kg IS NULL").
		UpdateColumn("starting_weight_kg", gorm.Expr("current_weight_kg")).Error
}
