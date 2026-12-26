package repository

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/dietnow/backend/internal/models"
	"gorm.io/datatypes"
	"gorm.io/gorm"
)

// ChatMessageRepository stores the Coach conversations (US-14).
type ChatMessageRepository struct {
	db *gorm.DB
}

func NewChatMessageRepository(db *gorm.DB) *ChatMessageRepository {
	return &ChatMessageRepository{db: db}
}

// Recent returns the user's last n messages of the current chat, oldest first.
func (r *ChatMessageRepository) Recent(ctx context.Context, userID uint, n int) ([]models.ChatMessage, error) {
	var msgs []models.ChatMessage
	err := r.db.WithContext(ctx).
		Scopes(OwnedBy(userID)).
		Where("hidden = false").
		Order("id DESC").
		Limit(n).
		Find(&msgs).Error
	slices.Reverse(msgs)
	return msgs, err
}

// HideAll starts a new chat: the user's messages so far leave the chat.
func (r *ChatMessageRepository) HideAll(ctx context.Context, userID uint) error {
	return r.db.WithContext(ctx).Model(&models.ChatMessage{}).Scopes(OwnedBy(userID)).
		Where("hidden = false").Update("hidden", true).Error
}

// CountQuestionsSince counts the questions the user asked after since.
func (r *ChatMessageRepository) CountQuestionsSince(ctx context.Context, userID uint, since time.Time) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).
		Model(&models.ChatMessage{}).
		Scopes(OwnedBy(userID)).
		Where("role = ? AND created_at > ?", "user", since).
		Count(&n).Error
	return n, err
}

// SaveExchange stores a question and its answer (with its recipe card, if
// any) in one INSERT: both or neither. It returns the stored answer.
func (r *ChatMessageRepository) SaveExchange(ctx context.Context, userID uint, question, reply string, recipe datatypes.JSON) (models.ChatMessage, error) {
	msgs, err := r.SaveAnswers(ctx, userID, question, []models.ChatMessage{{Content: reply, Recipe: recipe}})
	return msgs[1], err
}

// SaveAnswers stores a question and all its answers in one INSERT, and
// returns the stored messages, the question first. Only the Content and
// Recipe of an answer are used.
func (r *ChatMessageRepository) SaveAnswers(ctx context.Context, userID uint, question string, answers []models.ChatMessage) ([]models.ChatMessage, error) {
	msgs := []models.ChatMessage{{UserID: userID, Role: "user", Content: question}}
	for _, a := range answers {
		msgs = append(msgs, models.ChatMessage{UserID: userID, Role: "assistant", Content: a.Content, Recipe: a.Recipe})
	}
	err := r.db.WithContext(ctx).Create(&msgs).Error
	return msgs, err
}

// WithRecipe returns one of the user's answers that carries a recipe card.
func (r *ChatMessageRepository) WithRecipe(ctx context.Context, userID, id uint) (models.ChatMessage, error) {
	var msg models.ChatMessage
	err := r.db.WithContext(ctx).Scopes(OwnedBy(userID)).
		Where("id = ? AND recipe IS NOT NULL", id).First(&msg).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return msg, ErrNotFound
	}
	return msg, err
}

// SetSavedAt saves (at = now) or unsaves (at = nil) an answer's recipe in the
// user's Favorites. Answers without a recipe, or of another user, are ErrNotFound.
func (r *ChatMessageRepository) SetSavedAt(ctx context.Context, userID, id uint, at *time.Time) error {
	res := r.db.WithContext(ctx).Model(&models.ChatMessage{}).Scopes(OwnedBy(userID)).
		Where("id = ? AND recipe IS NOT NULL", id).Update("saved_at", at)
	if res.Error == nil && res.RowsAffected == 0 {
		return ErrNotFound
	}
	return res.Error
}

// Saved returns the user's saved recipe answers, newest save first.
func (r *ChatMessageRepository) Saved(ctx context.Context, userID uint) ([]models.ChatMessage, error) {
	var msgs []models.ChatMessage
	err := r.db.WithContext(ctx).Scopes(OwnedBy(userID)).
		Where("saved_at IS NOT NULL").Order("saved_at DESC, id DESC").Find(&msgs).Error
	return msgs, err
}
