package models

import "encoding/json"

type GameProfile struct {
	GameID     uint            `gorm:"primaryKey;autoIncrement:false" json:"-"`
	UserID     uint            `gorm:"primaryKey;autoIncrement:false" json:"userId"`
	Visibility string          `json:"visibility"`
	Data       json.RawMessage `gorm:"type:blob" json:"data"`
	Level      int64           `json:"level"`
	Wealth     int64           `json:"wealth"`
	Power      int64           `json:"power"`
	LastSeen   int64           `json:"lastSeen"`
}

type GameFriend struct {
	GameID uint   `gorm:"primaryKey;autoIncrement:false" json:"-"`
	A      uint   `gorm:"primaryKey;autoIncrement:false" json:"-"`
	B      uint   `gorm:"primaryKey;autoIncrement:false" json:"-"`
	Sender uint   `json:"sender"`
	Status string `json:"status"`
}

type GameInteraction struct {
	ID        uint            `json:"id"`
	GameID    uint            `gorm:"uniqueIndex:interaction_key;index:interaction_inbox" json:"-"`
	Sender    uint            `gorm:"uniqueIndex:interaction_key" json:"sender"`
	RequestID string          `gorm:"uniqueIndex:interaction_key" json:"requestId"`
	Target    uint            `gorm:"index:interaction_inbox" json:"targetUserId"`
	Type      string          `json:"type"`
	Data      json.RawMessage `gorm:"type:blob" json:"data"`
	At        int64           `json:"at"`
	Handled   bool            `json:"handled"`
}
type GameDailyRecord struct {
	GameID uint   `gorm:"primaryKey;autoIncrement:false"`
	UserID uint   `gorm:"primaryKey;autoIncrement:false"`
	Day    string `gorm:"primaryKey"`
	Key    string `gorm:"primaryKey"`
	Count  int
}
type GameBroadcast struct {
	ID       uint   `json:"id"`
	GameID   uint   `gorm:"index:channel_game" json:"-"`
	Channel  string `gorm:"index:channel_game" json:"channel"`
	UserID   uint   `json:"userId"`
	Nickname string `json:"nickname"`
	Text     string `json:"text"`
	At       int64  `json:"at"`
}

func SocialTables() []any {
	return []any{&GameProfile{}, &GameFriend{}, &GameInteraction{}, &GameDailyRecord{}, &GameBroadcast{}}
}
