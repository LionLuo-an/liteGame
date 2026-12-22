package handlers

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"
)

func handleGameWorld(c *gameConn, m gameWSMessage) {
	channel, action, _ := strings.Cut(m.Type, ".")
	db := database.DB
	if action == "history" {
		rows := []models.GameBroadcast{}
		if db.Where("game_id=? AND channel=?", c.gameID, channel).Order("id DESC").Limit(50).Find(&rows).Error != nil {
			sendGameAck(c, m.ID, false, nil, "DATABASE_ERROR", "history unavailable")
			return
		}
		sendGameAck(c, m.ID, true, gin.H{"messages": rows}, "", "")
		return
	}
	var b struct{ Text string }
	if json.Unmarshal(m.Data, &b) != nil || strings.TrimSpace(b.Text) == "" || len(b.Text) > 512 {
		sendGameAck(c, m.ID, false, nil, "INVALID_PARAM", "text must be 1..512 bytes")
		return
	}
	var user models.User
	if db.Select("role,is_muted").First(&user, c.userID).Error != nil || user.IsMuted != 0 || (action == "notice" && user.Role != "admin") {
		sendGameAck(c, m.ID, false, nil, "FORBIDDEN", "cannot send")
		return
	}
	delay := int64(1000)
	if channel == "broadcast" {
		delay = 30000
	}
	now := time.Now().UnixMilli()
	row := models.GameBroadcast{GameID: c.gameID, Channel: channel, UserID: c.userID, Nickname: c.nickname, Text: strings.TrimSpace(b.Text), At: now}
	if action == "notice" {
		row.Channel = "notice"
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&row).Error; err != nil {
			return err
		}
		var count int64
		if err := tx.Model(&models.GameBroadcast{}).Where("game_id=? AND channel=? AND user_id=? AND id<>? AND at>?", row.GameID, row.Channel, row.UserID, row.ID, now-delay).Count(&count).Error; err != nil {
			return err
		}
		if count != 0 {
			return conflictSocial
		}
		return tx.Exec("DELETE FROM game_broadcasts WHERE game_id=? AND channel=? AND id NOT IN (SELECT id FROM game_broadcasts WHERE game_id=? AND channel=? ORDER BY id DESC LIMIT 100)", row.GameID, row.Channel, row.GameID, row.Channel).Error
	})
	if err == conflictSocial {
		sendGameAck(c, m.ID, false, nil, "RATE_LIMITED", "slow down")
		return
	}
	if err != nil {
		sendGameAck(c, m.ID, false, nil, "DATABASE_ERROR", "send failed")
		return
	}
	event := channel + ".message"
	if action == "notice" {
		event = "world.notice"
	}
	gameHub.mu.RLock()
	for p := range gameHub.connsByGame[c.gameID] {
		p.sendJSON(gin.H{"type": event, "data": row})
	}
	gameHub.mu.RUnlock()
	sendGameAck(c, m.ID, true, row, "", "")
}
