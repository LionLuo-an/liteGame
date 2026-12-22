package handlers

import (
	"encoding/json"

	"github.com/gin-gonic/gin"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"
)

func handleOutcome(c *gameConn, m gameWSMessage) {
	if m.Type == "game.history" {
		rows := []models.GameOutcome{}
		err := database.DB.Where("game_id = ? AND user_id = ?", c.gameID, c.userID).Order("id desc").Limit(50).Find(&rows).Error
		if err != nil {
			sendGameAck(c, m.ID, false, nil, "DATABASE_ERROR", "history unavailable")
			return
		}
		sendGameAck(c, m.ID, true, gin.H{"results": rows}, "", "")
		return
	}
	var q struct{ Winners []uint }
	if json.Unmarshal(m.Data, &q) != nil || q.Winners == nil {
		sendGameAck(c, m.ID, false, nil, "INVALID_PARAM", "winners array required")
		return
	}
	gameHub.mu.Lock()
	r := gameHub.findRoomLocked(c.gameID, c.roomCode)
	if r == nil || r.HostID != c.userID || r.Players[c.userID] != c {
		gameHub.mu.Unlock()
		sendGameAck(c, m.ID, false, nil, "HOST_ONLY", "host required")
		return
	}
	if r.State != "playing" || r.ResultPending {
		gameHub.mu.Unlock()
		sendGameAck(c, m.ID, false, nil, "INVALID_STATE", "no unsettled game")
		return
	}
	winners := map[uint]bool{}
	for _, id := range q.Winners {
		if r.Players[id] == nil || winners[id] {
			gameHub.mu.Unlock()
			sendGameAck(c, m.ID, false, nil, "INVALID_PARAM", "invalid winner")
			return
		}
		winners[id] = true
	}
	rows := make([]models.GameOutcome, 0, len(r.Players))
	for id := range r.Players {
		outcome := "loss"
		if len(winners) == 0 {
			outcome = "draw"
		} else if winners[id] {
			outcome = "win"
		}
		rows = append(rows, models.GameOutcome{GameID: r.GameID, UserID: id, Mode: r.Mode, HostID: c.userID, Outcome: outcome})
	}
	round := r.Round
	r.ResultPending = true
	gameHub.mu.Unlock()

	// Batch insert outside the hub lock. A later round must never be reset by this write.
	err := database.DB.Create(&rows).Error
	gameHub.mu.Lock()
	defer gameHub.mu.Unlock()
	current := gameHub.findRoomLocked(r.GameID, r.Code) == r && r.Round == round
	if current {
		r.ResultPending = false
	}
	if err != nil {
		sendGameAck(c, m.ID, false, nil, "DATABASE_ERROR", "could not store results")
		return
	}
	data := gin.H{"code": r.Code, "winners": q.Winners}
	if current {
		for _, p := range r.audience() {
			p.sendJSON(gin.H{"type": "game.result", "data": data})
		}
		r.resetRound()
		for _, p := range r.Players {
			p.ready = false
		}
		gameHub.broadcastRoomLocked(r)
	}
	sendGameAck(c, m.ID, true, data, "", "")
}
