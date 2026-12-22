package handlers

import (
	"encoding/json"
	"github.com/gin-gonic/gin"
)

func (r *gameRoom) selectHost() {
	for _, id := range r.PlayerOrder {
		if r.Players[id] != nil && r.Disconnected[id] == 0 {
			r.HostID = id
			return
		}
	}
}

type roomControl struct {
	UserID                            uint
	Locked, ManualStart, AutoTransfer *bool
	Name, Password                    *string
	MaxPlayers, MinPlayers            *int
	Meta                              json.RawMessage
}

func (h *gameHubState) manageRoomLocked(c *gameConn, msg gameWSMessage) (gin.H, string, string) {
	r := h.findRoomLocked(c.gameID, c.roomCode)
	if r != nil && r.Watchers[c.userID] == c && msg.Type == "room.info" {
		return gameRoomView(r), "", ""
	}
	if r == nil || r.Players[c.userID] != c || r.Disconnected[c.userID] != 0 {
		return nil, "NOT_IN_ROOM", "active membership required"
	}
	if msg.Type == "room.info" {
		return gameRoomView(r), "", ""
	}
	if c.userID != r.HostID {
		return nil, "HOST_ONLY", "host required"
	}
	var q roomControl
	if len(msg.Data) > 0 && json.Unmarshal(msg.Data, &q) != nil {
		return nil, "INVALID_PARAM", "invalid request"
	}
	if r.ResultPending {
		return nil, "INVALID_STATE", "result pending"
	}
	if r.StartsAt != 0 && msg.Type != "room.dismiss" && msg.Type != "room.kick" {
		return nil, "INVALID_STATE", "countdown active"
	}
	switch msg.Type {
	case "room.update":
		if r.State != "waiting" {
			return nil, "INVALID_STATE", "room already playing"
		}
		min, max := r.MinPlayers, r.MaxPlayers
		if q.MinPlayers != nil {
			min = *q.MinPlayers
		}
		if q.MaxPlayers != nil {
			max = *q.MaxPlayers
		}
		if min < 2 || min > max || max > gameRoomMaxPlayers || max < len(r.Players) || len(q.Meta) > 4096 || (q.Password != nil && len(*q.Password) > 128) || (q.Name != nil && len(*q.Name) > 128) {
			return nil, "INVALID_PARAM", "invalid settings"
		}
		for id, team := range r.Teams {
			if team > max {
				delete(r.Teams, id)
			}
		}
		r.MinPlayers, r.MaxPlayers = min, max
		if q.Name != nil {
			r.Name = *q.Name
		}
		if q.Password != nil {
			r.Password = *q.Password
		}
		if q.Meta != nil {
			r.Meta = q.Meta
		}
		if q.ManualStart != nil {
			r.ManualStart = *q.ManualStart
		}
		if q.AutoTransfer != nil {
			r.AutoTransfer = *q.AutoTransfer
		}
		for _, p := range r.Players {
			p.ready = false
		}
	case "room.lock":
		if q.Locked == nil {
			return nil, "INVALID_PARAM", "locked required"
		}
		r.Locked = *q.Locked
	case "room.transfer", "room.kick":
		p := r.Players[q.UserID]
		if msg.Type == "room.kick" && p == nil {
			p = r.Watchers[q.UserID]
		}
		if p == nil || p == c {
			return nil, "INVALID_PARAM", "another player required"
		}
		if msg.Type == "room.kick" {
			h.leaveRoomLocked(p)
			p.sendJSON(gin.H{"type": "room", "data": gin.H{"code": r.Code, "state": "kicked", "disbanded": true}})
			return gameRoomView(r), "", ""
		}
		if r.Disconnected[q.UserID] != 0 {
			return nil, "INVALID_PARAM", "player offline"
		}
		r.HostID = q.UserID
	case "room.dismiss":
		r.AutoTransfer = false
		h.leaveRoomLocked(c)
		return gin.H{}, "", ""
	case "room.start", "room.restart":
		if (msg.Type == "room.start") != (r.State == "waiting") || len(r.Players) < r.MinPlayers || len(r.Disconnected) > 0 {
			return nil, "INVALID_STATE", "check state and online players"
		}
		r.State = "playing"
		if msg.Type == "room.restart" {
			r.clearSnapshot()
			for _, p := range r.audience() {
				p.sendJSON(gin.H{"type": "room.restart", "data": gin.H{"code": r.Code}})
			}
		}
	case "room.end":
		if r.State != "playing" {
			return nil, "INVALID_STATE", "room not playing"
		}
		r.resetRound()
		for _, p := range r.Players {
			p.ready = false
		}
	case "room.invite":
		if r.Locked || len(r.Players) >= r.MaxPlayers || r.Players[q.UserID] != nil || (r.ManualStart && r.State == "playing") {
			return nil, "INVALID_STATE", "cannot invite"
		}
		sent := false
		for p := range h.connsByGame[c.gameID] {
			if p.userID == q.UserID && p.roomCode == "" && !p.isDone() {
				p.sendJSON(gin.H{"type": "room.invite", "data": gameRoomSummary(r)})
				sent = true
			}
		}
		if !sent {
			return nil, "UNAVAILABLE", "player unavailable"
		}
		return gin.H{}, "", ""
	default:
		return nil, "INVALID_PARAM", "unknown command"
	}
	h.broadcastRoomLocked(r)
	return gameRoomView(r), "", ""
}
