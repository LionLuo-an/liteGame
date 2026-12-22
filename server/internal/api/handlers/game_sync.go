package handlers

import (
	"encoding/json"
	"time"

	"github.com/gin-gonic/gin"
)

const snapshotLimit = 48 * 1024

func (r *gameRoom) clearSnapshot() {
	r.Turn = turnState{}
	r.Round++
	r.ResultPending = false
	r.Snapshot = nil
	r.Revision++
}
func (r *gameRoom) resetRound() {
	r.State = "waiting"
	r.StartsAt = 0
	r.clearSnapshot()
}
func (r *gameRoom) snapshotView() gin.H {
	return gin.H{"code": r.Code, "revision": r.Revision, "state": r.Snapshot}
}

// Called with the hub locked. Only public, room-wide state belongs here.
func (h *gameHubState) syncLocked(c *gameConn, m gameWSMessage) (gin.H, string, string) {
	r := h.findRoomLocked(c.gameID, c.roomCode)
	if r != nil && r.Watchers[c.userID] == c && (m.Type == "state.get" || m.Type == "state.sync") {
		return r.snapshotView(), "", ""
	}
	if r == nil || r.Players[c.userID] != c || r.Disconnected[c.userID] != 0 {
		return nil, "NOT_IN_ROOM", "active membership required"
	}
	if m.Type == "state.get" || m.Type == "state.sync" {
		return r.snapshotView(), "", ""
	}
	if r.HostID != c.userID {
		return nil, "HOST_ONLY", "host required"
	}
	var q struct {
		State      json.RawMessage
		Patch      map[string]json.RawMessage
		Revision   *uint64
		DurationMs int
	}
	if json.Unmarshal(m.Data, &q) != nil {
		return nil, "INVALID_PARAM", "invalid request"
	}
	if m.Type == "game.countdown" {
		if q.DurationMs < 500 || q.DurationMs > 30000 {
			return nil, "INVALID_PARAM", "durationMs must be 500..30000"
		}
		if r.State != "waiting" || r.StartsAt != 0 || len(r.Disconnected) > 0 || len(r.Players) < r.MinPlayers {
			return nil, "INVALID_STATE", "room unavailable"
		}
		delay := time.Duration(q.DurationMs) * time.Millisecond
		start := time.Now().Add(delay).UnixMilli()
		r.StartsAt = start
		data := gin.H{"code": r.Code, "startsAt": start}
		for _, p := range r.audience() {
			p.sendJSON(gin.H{"type": "game.countdown", "data": data})
		}
		h.broadcastRoomLocked(r)
		time.AfterFunc(delay, func() {
			h.mu.Lock()
			defer h.mu.Unlock()
			if h.findRoomLocked(r.GameID, r.Code) != r || r.StartsAt != start {
				return
			}
			r.StartsAt = 0
			r.State = "playing"
			h.broadcastRoomLocked(r)
		})
		return data, "", ""
	}
	if r.State != "playing" {
		return nil, "INVALID_STATE", "playing required"
	}
	if q.Revision != nil && *q.Revision != r.Revision {
		return nil, "STALE_STATE", "refresh snapshot"
	}
	next := q.State
	if m.Type == "state.patch" {
		var obj map[string]json.RawMessage
		if q.Revision == nil || q.Patch == nil || json.Unmarshal(r.Snapshot, &obj) != nil || obj == nil {
			return nil, "INVALID_PARAM", "object snapshot, revision and patch required"
		}
		for k, v := range q.Patch {
			if string(v) == "null" {
				delete(obj, k)
			} else {
				obj[k] = v
			}
		}
		var err error
		next, err = json.Marshal(obj)
		if err != nil {
			return nil, "INVALID_PARAM", "invalid patch"
		}
	}
	if len(next) == 0 || len(next) > snapshotLimit || next[0] != '{' {
		return nil, "INVALID_PARAM", "object snapshot up to 48 KiB required"
	}
	r.Snapshot = next
	r.Revision++
	view := r.snapshotView()
	for _, p := range r.audience() {
		if p != c {
			p.sendJSON(gin.H{"type": "state.sync", "data": view})
		}
	}
	return view, "", ""
}
