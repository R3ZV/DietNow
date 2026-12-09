package models

import "time"

// ChatMessage is one turn of a user's conversation with the Coach (US-14).
//
// Only the user's questions and the Coach's answers are stored. The system
// prompt and the day's numbers are rebuilt on every request, so the model
// never works with stale calories.
type ChatMessage struct {
	ID        uint      `gorm:"primaryKey" json:"id"`
	UserID    uint      `gorm:"not null;index" json:"-"`
	Role      string    `gorm:"size:16;not null;check:chk_chat_role,role IN ('user','assistant')" json:"role"`
	Content   string    `gorm:"type:text;not null" json:"content"`
	CreatedAt time.Time `json:"createdAt"`
}
