package models

import (
	"time"

	"gorm.io/datatypes"
)

// ChatMessage is one turn of a user's conversation with the Coach (US-14).
//
// Only the user's questions and the Coach's answers are stored. The system
// prompt, the day's numbers and the tool rounds are rebuilt on every request,
// so the model never works with stale calories.
//
// An answer may carry a Recipe card (US-16, JSON of a Recipe). SavedAt is set
// while the user keeps that recipe in Favorites.
//
// Hidden is set by "New chat": the message leaves the chat and the model's
// history, but stays for Favorites and for the daily question limit.
type ChatMessage struct {
	ID        uint           `gorm:"primaryKey" json:"id"`
	UserID    uint           `gorm:"not null;index" json:"-"`
	Role      string         `gorm:"size:16;not null;check:chk_chat_role,role IN ('user','assistant')" json:"role"`
	Content   string         `gorm:"type:text;not null" json:"content"`
	Recipe    datatypes.JSON `gorm:"type:jsonb" json:"recipe,omitempty"`
	SavedAt   *time.Time     `json:"savedAt"`
	Hidden    bool           `gorm:"not null;default:false" json:"-"`
	CreatedAt time.Time      `json:"createdAt"`
}

// Recipe is a meal the Coach suggested. Ingredient names and Total are filled
// by the server from the food catalog, never taken from the model.
type Recipe struct {
	Name        string             `json:"name"`
	MealType    MealType           `json:"mealType"`
	Minutes     int                `json:"minutes"`
	Ingredients []RecipeIngredient `json:"ingredients"`
	Steps       []string           `json:"steps"`
	Total       NutritionSnapshot  `json:"total"`
	// OnHand (US-17) is the user's own foods the recipe uses, in their words,
	// in the model's order; empty for an ordinary recipe.
	OnHand []string `json:"onHand,omitempty"`

	// US-22, computed by package recipes; missing on cards stored before it.
	// LongevityScore is the meal score of the ingredients, the number their
	// logged meal shows.
	LongevityScore *int        `json:"longevityScore,omitempty"`
	Tags           []RecipeTag `json:"tags,omitempty"`
	// Closes and Budget describe the day the recipe was suggested on.
	Closes []GapClosure  `json:"closes,omitempty"`
	Budget *RecipeBudget `json:"budget,omitempty"`
}

// RecipeTag says why a recipe scores what it does, e.g. "fiber from broccoli".
type RecipeTag struct {
	Label string `json:"label"`
	Kind  string `json:"kind"` // "positive" or "negative"
}

// GapClosure is how one recipe helps one nutrient the day was low in.
type GapClosure struct {
	Key           string   `json:"key"`
	Label         string   `json:"label"`
	Unit          string   `json:"unit"`
	Amount        float64  `json:"amount"` // what the recipe adds, in Unit
	BeforePercent float64  `json:"beforePercent"`
	AfterPercent  float64  `json:"afterPercent"` // both of the daily target
	Foods         []string `json:"foods"`        // where most of it comes from
}

// RecipeBudget is what was left of the day's targets for the recipe.
type RecipeBudget struct {
	Remaining Macros `json:"remaining"`
	// Over names the targets already used up before the recipe: calories,
	// protein, carbs or fat. Empty when the recipe fits them all.
	Over []string `json:"over"`
}

// RecipeIngredient is a portion of one catalog food.
type RecipeIngredient struct {
	FoodID uint    `json:"foodId"`
	Name   string  `json:"name"`
	Grams  float64 `json:"grams"`
	// Pantry marks a staple added to a fridge recipe; only set when the
	// recipe has OnHand.
	Pantry bool `json:"pantry,omitempty"`
}
