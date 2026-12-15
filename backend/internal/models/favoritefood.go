package models

import "time"

// FavoriteFood saves a catalog reference per account, independently of meal logs.
type FavoriteFood struct {
	UserID    uint `gorm:"primaryKey;autoIncrement:false"`
	FoodID    uint `gorm:"primaryKey;autoIncrement:false"`
	User      User `gorm:"constraint:OnDelete:CASCADE;"`
	Food      Food `gorm:"constraint:OnDelete:CASCADE;"`
	CreatedAt time.Time
}
