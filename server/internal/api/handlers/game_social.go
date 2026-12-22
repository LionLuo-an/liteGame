package handlers

import (
	"encoding/json"
	"math/rand/v2"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

type turnState struct {
	Number   int   `json:"number"`
	UserID   uint  `json:"userId"`
	Deadline int64 `json:"deadline"`
}
type roomExtras struct {
	AllowSpectators bool
	Watchers        map[uint]*gameConn
	Teams           map[uint]int
	Chat            []gin.H
	Turn            turnState
	ResultPending   bool
	Round           uint64
}

func (r *gameRoom) audience() []*gameConn {
	out := make([]*gameConn, 0, len(r.Players)+len(r.Watchers))
	for _, p := range r.Players {
		out = append(out, p)
	}
	for _, p := range r.Watchers {
		out = append(out, p)
	}
	return out
}

func (h *gameHubState) socialLocked(c *gameConn, m gameWSMessage) (gin.H, string, string) {
	var q struct {
		Code, Password, Text string
		Team, Teams          int
		UserID               uint
		DurationMs           int
	}
	if len(m.Data) > 0 && json.Unmarshal(m.Data, &q) != nil {
		return nil, "INVALID_PARAM", "invalid request"
	}
	r := h.findRoomLocked(c.gameID, c.roomCode)
	if m.Type == "spectate.join" {
		if r != nil || c.inMatch {
			return nil, "INVALID_STATE", "leave current session first"
		}
		r = h.findRoomLocked(c.gameID, strings.ToUpper(strings.TrimSpace(q.Code)))
		if r == nil || !r.AllowSpectators || r.Locked || len(r.Watchers) >= 16 || r.Players[c.userID] != nil || r.Watchers[c.userID] != nil {
			return nil, "UNAVAILABLE", "spectating unavailable"
		}
		if r.Password != "" && q.Password != r.Password {
			return nil, "ROOM_PASSWORD", "invalid password"
		}
		if r.Watchers == nil {
			r.Watchers = make(map[uint]*gameConn)
		}
		r.Watchers[c.userID] = c
		c.roomCode = r.Code
		h.broadcastRoomLocked(r)
		return gin.H{"room": gameRoomView(r), "snapshot": r.snapshotView()}, "", ""
	}
	if r == nil || (r.Players[c.userID] != c && r.Watchers[c.userID] != c) {
		return nil, "NOT_IN_ROOM", "membership required"
	}
	if m.Type == "spectate.list" {
		list := []gin.H{}
		for id, p := range r.Watchers {
			list = append(list, gin.H{"userId": id, "nickname": p.nickname})
		}
		return gin.H{"spectators": list}, "", ""
	}
	if m.Type == "spectate.leave" && r.Watchers[c.userID] == c {
		h.leaveRoomLocked(c)
		return gin.H{}, "", ""
	}
	if r.Players[c.userID] != c || r.Disconnected[c.userID] != 0 {
		return nil, "PLAYER_ONLY", "active player required"
	}
	switch m.Type {
	case "chat.history":
		if r.Chat == nil {
			r.Chat = []gin.H{}
		}
		return gin.H{"messages": r.Chat}, "", ""
	case "chat.send", "chat.quick", "chat.emoji":
		text := strings.TrimSpace(q.Text)
		if text == "" || len(text) > 512 {
			return nil, "INVALID_PARAM", "text must be 1..512 bytes"
		}
		now := time.Now().UnixMilli()
		for i := len(r.Chat) - 1; i >= 0; i-- {
			if now-r.Chat[i]["at"].(int64) >= 400 {
				break
			}
			if r.Chat[i]["userId"] == c.userID {
				return nil, "RATE_LIMITED", "chat too fast"
			}
		}
		entry := gin.H{"userId": c.userID, "text": text, "kind": m.Type, "at": now}
		r.Chat = append(r.Chat, entry)
		if len(r.Chat) > 50 {
			r.Chat = r.Chat[1:]
		}
		for _, p := range r.Players {
			p.sendJSON(gin.H{"type": "chat.message", "data": entry})
		}
		return entry, "", ""
	case "team.join", "team.leave", "team.shuffle":
		if r.State != "waiting" || r.StartsAt != 0 {
			return nil, "INVALID_STATE", "waiting required"
		}
		if r.Teams == nil {
			r.Teams = make(map[uint]int)
		}
		switch m.Type {
		case "team.join":
			if q.Team < 1 || q.Team > r.MaxPlayers {
				return nil, "INVALID_PARAM", "invalid team"
			}
			r.Teams[c.userID] = q.Team
		case "team.leave":
			delete(r.Teams, c.userID)
		case "team.shuffle":
			if c.userID != r.HostID {
				return nil, "HOST_ONLY", "host required"
			}
			if q.Teams < 2 || q.Teams > len(r.Players) {
				return nil, "INVALID_PARAM", "invalid team count"
			}
			for i, j := range rand.Perm(len(r.PlayerOrder)) {
				r.Teams[r.PlayerOrder[j]] = 1 + i%q.Teams
			}
		}
		for _, p := range r.Players {
			p.ready = false
		}
	case "turn.next", "turn.timer":
		if c.userID != r.HostID {
			return nil, "HOST_ONLY", "host required"
		}
		if r.State != "playing" || r.ResultPending {
			return nil, "INVALID_STATE", "playing required"
		}
		if q.DurationMs < 0 || q.DurationMs > 300000 {
			return nil, "INVALID_PARAM", "durationMs must be 0..300000"
		}
		if m.Type == "turn.next" {
			if q.UserID == 0 {
				start := 0
				for i, id := range r.PlayerOrder {
					if id == r.Turn.UserID {
						start = i + 1
						break
					}
				}
				for i := range r.PlayerOrder {
					id := r.PlayerOrder[(start+i)%len(r.PlayerOrder)]
					if r.Disconnected[id] == 0 {
						q.UserID = id
						break
					}
				}
			}
			if r.Players[q.UserID] == nil || r.Disconnected[q.UserID] != 0 {
				return nil, "INVALID_PARAM", "online player required"
			}
			r.Turn.Number++
			r.Turn.UserID = q.UserID
		} else if r.Turn.Number == 0 {
			return nil, "INVALID_STATE", "start a turn first"
		}
		r.Turn.Deadline = 0
		if q.DurationMs > 0 {
			r.Turn.Deadline = time.Now().UnixMilli() + int64(q.DurationMs)
		}
	default:
		return nil, "INVALID_STATE", "not spectating"
	}
	h.broadcastRoomLocked(r)
	return gameRoomView(r), "", ""
}
