package repository

import (
	"context"
	"slices"
	"time"

	"github.com/dietnow/backend/internal/models"
	"gorm.io/gorm"
)

// ChatMessageRepository stores the Coach conversations (US-14).
type ChatMessageRepository struct {
	db *gorm.DB
}

func NewChatMessageRepository(db *gorm.DB) *ChatMessageRepository {
	return &ChatMessageRepository{db: db}
}

// Recent returns the user's last n messages, oldest first.
func (r *ChatMessageRepository) Recent(ctx context.Context, userID uint, n int) ([]models.ChatMessage, error) {
	var msgs []models.ChatMessage
	err := r.db.WithContext(ctx).
		Scopes(OwnedBy(userID)).
		Order("id DESC").
		Limit(n).
		Find(&msgs).Error
	slices.Reverse(msgs)
	return msgs, err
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

// SaveExchange stores a question and its answer in one INSERT: both or neither.
func (r *ChatMessageRepository) SaveExchange(ctx context.Context, userID uint, question, reply string) error {
	return r.db.WithContext(ctx).Create(&[]models.ChatMessage{
		{UserID: userID, Role: "user", Content: question},
		{UserID: userID, Role: "assistant", Content: reply},
	}).Error
}
