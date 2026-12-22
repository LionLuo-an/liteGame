package handlers

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"log"
	"math/big"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"lite-game-go/internal/api/middleware"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
)

const (
	gameWSReadLimit      = 256 * 1024
	gameWSWriteTimeout   = 10 * time.Second
	gameWSPingTimeout    = 60 * time.Second
	gameRoomCodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	gameRoomCodeLength   = 6
	gameRoomMaxPlayers   = 8
	gameRoomTTL          = 10 * time.Minute
	gameResumeTTL        = time.Minute
	gameWSMessageLimit   = 64 * 1024
	gameWSRateWindow     = time.Second
	gameWSRateMax        = 40
	gameWSTicketTTL      = 60 * time.Second
)

type gameWSTicket struct {
	UserID  uint
	GameID  uint
	Expires time.Time
}

var gameWSTickets = struct {
	mu      sync.Mutex
	entries map[string]gameWSTicket
}{entries: make(map[string]gameWSTicket)}

func issueGameWSTicket(userID, gameID uint) (string, time.Time, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", time.Time{}, err
	}
	ticket := hex.EncodeToString(buf)
	expires := time.Now().Add(gameWSTicketTTL)
	gameWSTickets.mu.Lock()
	now := time.Now()
	for key, entry := range gameWSTickets.entries {
		if now.After(entry.Expires) {
			delete(gameWSTickets.entries, key)
		}
	}
	gameWSTickets.entries[ticket] = gameWSTicket{UserID: userID, GameID: gameID, Expires: expires}
	gameWSTickets.mu.Unlock()
	return ticket, expires, nil
}

func consumeGameWSTicket(ticket string, gameID uint) (uint, bool) {
	gameWSTickets.mu.Lock()
	defer gameWSTickets.mu.Unlock()
	entry, ok := gameWSTickets.entries[ticket]
	if ok {
		delete(gameWSTickets.entries, ticket)
	}
	if !ok || entry.GameID != gameID || time.Now().After(entry.Expires) {
		return 0, false
	}
	return entry.UserID, true
}

// IssueGameWSTicket 为 WebSocket 连接签发一次性短期票据，避免把长期 JWT 放进 ws URL。
func IssueGameWSTicket(c *gin.Context) {
	gameID, ok := parseGameIDParam(c)
	if !ok {
		return
	}
	var game models.Game
	if err := database.DB.Select("id, mount_path").First(&game, gameID).Error; err != nil {
		gameAPIError(c, http.StatusNotFound, "GAME_NOT_FOUND", "game not found")
		return
	}
	manifest := loadGameManifest(game.MountPath)
	if manifest.Mode == "standalone" || manifest.Features == nil || !manifest.Features.Netplay {
		gameAPIError(c, http.StatusForbidden, "NETPLAY_DISABLED", "game netplay is disabled")
		return
	}
	userID := c.GetUint("userID")
	if userID == 0 {
		gameAPIError(c, http.StatusUnauthorized, "UNAUTHORIZED", "unauthorized")
		return
	}
	ticket, expires, err := issueGameWSTicket(userID, gameID)
	if err != nil {
		gameAPIError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to issue websocket ticket")
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{"ticket": ticket, "expiresAt": expires.UnixMilli()}})
}

// 独立的 WebSocket upgrader：不复用 netplayUpgrader，避免影响模拟器远程同乐。
var gameWSUpgrader = websocket.Upgrader{
	ReadBufferSize:  4096,
	WriteBufferSize: 4096,
	CheckOrigin: func(r *http.Request) bool {
		return middleware.IsOriginAllowed(r, r.Header.Get("Origin"))
	},
}

type gameWSMessage struct {
	Type string          `json:"type"`
	ID   *int64          `json:"id,omitempty"`
	To   []uint          `json:"to,omitempty"`
	Data json.RawMessage `json:"data,omitempty"`
}

type gameCreateRoomReq struct {
	AllowSpectators bool            `json:"allowSpectators"`
	MinPlayers      int             `json:"minPlayers"`
	ManualStart     bool            `json:"manualStart"`
	AutoTransfer    bool            `json:"autoTransfer"`
	Name            string          `json:"name"`
	Mode            string          `json:"mode"`
	MaxPlayers      int             `json:"maxPlayers"`
	Password        string          `json:"password"`
	Meta            json.RawMessage `json:"meta"`
}

type gameJoinRoomReq struct {
	Code     string `json:"code"`
	Password string `json:"password"`
}

type gameMatchJoinReq struct {
	Mode    string `json:"mode"`
	Players int    `json:"players"`
}

type gameReadyReq struct {
	Ready bool `json:"ready"`
}

type gameResumeReq struct {
	Code        string `json:"code"`
	ResumeToken string `json:"resumeToken"`
}

type gameOnlinePlayer struct {
	UserID      uint   `json:"userId"`
	Nickname    string `json:"nickname"`
	Avatar      string `json:"avatar"`
	ConnectedAt int64  `json:"connectedAt"`
}

// gameConn 一条 /ws/game 连接。gameID 在建连时绑定，之后所有路由只看这个字段。
type gameConn struct {
	userID      uint
	gameID      uint
	nickname    string
	avatar      string
	connectedAt int64
	conn        *websocket.Conn
	send        chan []byte
	done        chan struct{}
	closeOnce   sync.Once
	roomCode    string
	resumeToken string
	ready       bool
	inMatch     bool
	rateWindow  time.Time
	rateCount   int
}

func (c *gameConn) close() {
	c.closeOnce.Do(func() {
		close(c.done)
		if c.conn != nil {
			_ = c.conn.Close()
		}
	})
}

func (c *gameConn) isDone() bool {
	select {
	case <-c.done:
		return true
	default:
		return false
	}
}

func (c *gameConn) sendJSON(v interface{}) {
	b, err := json.Marshal(v)
	if err != nil {
		return
	}
	select {
	case <-c.done:
		return
	default:
	}
	select {
	case c.send <- b:
	case <-c.done:
	default:
		// 客户端消费过慢：丢弃，避免阻塞整个 hub
	}
}

type gameRoom struct {
	roomExtras
	Snapshot                          json.RawMessage
	Revision                          uint64
	StartsAt                          int64
	MinPlayers                        int
	ManualStart, Locked, AutoTransfer bool
	Name                              string
	Code                              string
	GameID                            uint
	Mode                              string
	Password                          string
	MaxPlayers                        int
	HostID                            uint
	State                             string
	Meta                              json.RawMessage
	Players                           map[uint]*gameConn
	PlayerOrder                       []uint
	CreatedAt                         int64
	Disconnected                      map[uint]int64
	ResumeTokens                      map[uint]string
}

// gameHubState 所有状态按 gameId 分桶：connsByGame / rooms / matchQueues。
// 关键：不同 gameId 之间绝不共享房间表或匹配队列。
type gameHubState struct {
	mu          sync.RWMutex
	connsByGame map[uint]map[*gameConn]struct{}
	rooms       map[uint]map[string]*gameRoom
	matchQueues map[uint]map[string][]*gameConn
}

var gameHub = &gameHubState{
	connsByGame: make(map[uint]map[*gameConn]struct{}),
	rooms:       make(map[uint]map[string]*gameRoom),
	matchQueues: make(map[uint]map[string][]*gameConn),
}

var gameHubCleanupOnce sync.Once

func ensureGameHubCleanup() {
	gameHubCleanupOnce.Do(func() {
		go func() {
			ticker := time.NewTicker(time.Minute)
			defer ticker.Stop()
			for range ticker.C {
				gameHub.cleanupExpired()
			}
		}()
	})
}

func (h *gameHubState) cleanupExpired() {
	now := time.Now()
	h.mu.Lock()
	defer h.mu.Unlock()
	for gameID, rooms := range h.rooms {
		for code, room := range rooms {
			// A disconnected seat is retained briefly so the client can resume.
			// Remove it after the resume window, including its token and ordering entry.
			changed := false
			for userID, disconnectedAt := range room.Disconnected {
				if now.Sub(time.UnixMilli(disconnectedAt)) <= gameResumeTTL {
					continue
				}
				if userID == room.HostID {
					// A missing host cannot resume anymore, so disband the room below.
					room.HostID = 0
				}
				changed = true
				room.resetRound()
				delete(room.Teams, userID)
				delete(room.Players, userID)
				delete(room.ResumeTokens, userID)
				delete(room.Disconnected, userID)
				for i, uid := range room.PlayerOrder {
					if uid == userID {
						room.PlayerOrder = append(room.PlayerOrder[:i], room.PlayerOrder[i+1:]...)
						break
					}
				}
			}
			if room.HostID == 0 && room.AutoTransfer {
				room.selectHost()
			}
			if len(room.Players) == 0 || room.HostID == 0 || now.Sub(time.UnixMilli(room.CreatedAt)) > gameRoomTTL {
				for _, player := range room.audience() {
					player.roomCode = ""
					player.ready = false
					player.sendJSON(map[string]interface{}{"type": "room", "data": gin.H{"code": code, "state": "expired", "disbanded": true}})
				}
				delete(rooms, code)
			} else if changed {
				h.broadcastRoomLocked(room)
			}
		}
		if len(rooms) == 0 {
			delete(h.rooms, gameID)
		}
	}
	for gameID, queues := range h.matchQueues {
		for key, queue := range queues {
			kept := queue[:0]
			for _, player := range queue {
				if player != nil && !player.isDone() && now.Sub(time.UnixMilli(player.connectedAt)) <= gameRoomTTL {
					kept = append(kept, player)
				} else if player != nil {
					player.inMatch = false
				}
			}
			if len(kept) == 0 {
				delete(queues, key)
			} else {
				queues[key] = kept
			}
		}
		if len(queues) == 0 {
			delete(h.matchQueues, gameID)
		}
	}
}

// ---------- 在线 ----------

func (h *gameHubState) addConn(c *gameConn) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.connsByGame[c.gameID] == nil {
		h.connsByGame[c.gameID] = make(map[*gameConn]struct{})
	}
	h.connsByGame[c.gameID][c] = struct{}{}
	h.broadcastOnlineLocked(c.gameID)
}

func (h *gameHubState) removeConn(c *gameConn) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if c.inMatch {
		h.removeFromMatchQueueLocked(c)
	}
	if c.roomCode != "" {
		if room := h.findRoomLocked(c.gameID, c.roomCode); room != nil && room.Watchers[c.userID] == c {
			h.leaveRoomLocked(c)
		} else if room != nil && room.Players[c.userID] == c {
			if room.Disconnected == nil {
				room.Disconnected = make(map[uint]int64)
			}
			room.StartsAt = 0
			room.Disconnected[c.userID] = time.Now().UnixMilli()
			// 保留席位和 resumeToken，允许网络抖动后恢复。
			h.broadcastRoomLocked(room)
		}
	}
	if conns := h.connsByGame[c.gameID]; conns != nil {
		delete(conns, c)
		if len(conns) == 0 {
			delete(h.connsByGame, c.gameID)
		}
	}
	h.broadcastOnlineLocked(c.gameID)
}

func (h *gameHubState) onlinePlayersLocked(gameID uint) []gameOnlinePlayer {
	conns := h.connsByGame[gameID]
	if len(conns) == 0 {
		return []gameOnlinePlayer{}
	}
	seen := make(map[uint]bool, len(conns))
	players := make([]gameOnlinePlayer, 0, len(conns))
	for c := range conns {
		if seen[c.userID] {
			continue
		}
		seen[c.userID] = true
		players = append(players, gameOnlinePlayer{
			UserID: c.userID, Nickname: c.nickname, Avatar: c.avatar, ConnectedAt: c.connectedAt,
		})
	}
	sort.Slice(players, func(i, j int) bool {
		if players[i].ConnectedAt == players[j].ConnectedAt {
			return players[i].UserID < players[j].UserID
		}
		return players[i].ConnectedAt < players[j].ConnectedAt
	})
	return players
}

// OnlinePlayers 供 /api/game/:id/online 使用（只读快照）。
func (h *gameHubState) OnlinePlayers(gameID uint) []gameOnlinePlayer {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.onlinePlayersLocked(gameID)
}

func (h *gameHubState) broadcastOnlineLocked(gameID uint) {
	count := len(h.onlinePlayersLocked(gameID))
	msg := map[string]interface{}{"type": "online", "data": gin.H{"count": count}}
	for c := range h.connsByGame[gameID] {
		c.sendJSON(msg)
	}
}

// ---------- 房间 ----------

func (h *gameHubState) findRoomLocked(gameID uint, code string) *gameRoom {
	if rooms := h.rooms[gameID]; rooms != nil {
		return rooms[code]
	}
	return nil
}

func generateGameRoomCode(rooms map[string]*gameRoom) (string, bool) {
	for attempt := 0; attempt < 32; attempt++ {
		buf := make([]byte, gameRoomCodeLength)
		for i := range buf {
			n, err := rand.Int(rand.Reader, big.NewInt(int64(len(gameRoomCodeAlphabet))))
			if err != nil {
				return "", false
			}
			buf[i] = gameRoomCodeAlphabet[n.Int64()]
		}
		code := string(buf)
		if rooms[code] == nil {
			return code, true
		}
	}
	return "", false
}

func gameRoomView(r *gameRoom) gin.H {
	players := make([]gin.H, 0, len(r.PlayerOrder))
	for _, uid := range r.PlayerOrder {
		c := r.Players[uid]
		if c == nil {
			continue
		}
		players = append(players, gin.H{
			"userId": c.userID, "nickname": c.nickname, "avatar": c.avatar, "ready": c.ready, "connected": r.Disconnected[uid] == 0, "team": r.Teams[uid],
		})
	}
	meta := r.Meta
	if len(meta) == 0 {
		meta = json.RawMessage("{}")
	}
	return gin.H{
		"code": r.Code, "mode": r.Mode, "state": r.State, "hostId": r.HostID,
		"allowSpectators": r.AllowSpectators, "spectatorCount": len(r.Watchers), "turn": r.Turn, "startsAt": r.StartsAt, "revision": r.Revision, "name": r.Name, "locked": r.Locked, "minPlayers": r.MinPlayers, "manualStart": r.ManualStart, "autoTransfer": r.AutoTransfer, "maxPlayers": r.MaxPlayers, "players": players, "meta": meta,
	}
}

func gameRoomSummary(r *gameRoom) gin.H {
	meta := r.Meta
	if len(meta) == 0 {
		meta = json.RawMessage("{}")
	}
	return gin.H{
		"code": r.Code, "mode": r.Mode, "state": r.State, "hostId": r.HostID,
		"allowSpectators": r.AllowSpectators, "spectatorCount": len(r.Watchers), "turn": r.Turn, "startsAt": r.StartsAt, "revision": r.Revision, "name": r.Name, "locked": r.Locked, "minPlayers": r.MinPlayers, "manualStart": r.ManualStart, "autoTransfer": r.AutoTransfer, "maxPlayers": r.MaxPlayers, "currentPlayers": len(r.Players),
		"hasPassword": r.Password != "", "meta": meta,
	}
}

func (h *gameHubState) broadcastRoomLocked(r *gameRoom) {
	msg := map[string]interface{}{"type": "room", "data": gameRoomView(r)}
	for _, p := range r.audience() {
		if p != nil {
			p.sendJSON(msg)
		}
	}
}

func (h *gameHubState) listRoomsLocked(gameID uint) []gin.H {
	rooms := h.rooms[gameID]
	out := make([]gin.H, 0, len(rooms))
	for _, r := range rooms {
		if r.State != "waiting" || r.StartsAt != 0 {
			continue
		}
		out = append(out, gameRoomSummary(r))
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i]["code"].(string) < out[j]["code"].(string)
	})
	return out
}

func (h *gameHubState) createRoomLocked(c *gameConn, req gameCreateRoomReq) (gin.H, string, string) {
	if c.roomCode != "" {
		if h.findRoomLocked(c.gameID, c.roomCode) != nil {
			return nil, "ALREADY_IN_ROOM", "already in a room"
		}
		c.roomCode = ""
	}
	mode := strings.TrimSpace(req.Mode)
	if mode == "" {
		mode = "default"
	}
	if !validGameMode(mode) {
		return nil, "INVALID_PARAM", "invalid mode"
	}
	maxPlayers := req.MaxPlayers
	if maxPlayers <= 0 {
		maxPlayers = 2
	} else if maxPlayers < 2 {
		maxPlayers = 2
	} else if maxPlayers > gameRoomMaxPlayers {
		maxPlayers = gameRoomMaxPlayers
	}
	if req.MinPlayers == 0 {
		req.MinPlayers = 2
	}
	if req.MinPlayers < 2 || req.MinPlayers > maxPlayers || len(req.Name) > 128 {
		return nil, "INVALID_PARAM", "invalid room settings"
	}
	if len(req.Password) > 128 {
		return nil, "INVALID_PARAM", "password too long"
	}
	meta := json.RawMessage("{}")
	if len(req.Meta) > 0 {
		if len(req.Meta) > 4096 || !json.Valid(req.Meta) {
			return nil, "INVALID_PARAM", "invalid meta"
		}
		meta = req.Meta
	}
	if h.rooms[c.gameID] == nil {
		h.rooms[c.gameID] = make(map[string]*gameRoom)
	}
	resumeToken := make([]byte, 16)
	if _, err := rand.Read(resumeToken); err != nil {
		return nil, "INTERNAL_ERROR", "could not allocate resume token"
	}
	code, ok := generateGameRoomCode(h.rooms[c.gameID])
	if !ok {
		return nil, "INTERNAL_ERROR", "could not allocate room code"
	}
	room := &gameRoom{
		Code: code, GameID: c.gameID, Mode: mode, Password: req.Password,
		roomExtras: roomExtras{AllowSpectators: req.AllowSpectators}, Name: req.Name, MinPlayers: req.MinPlayers, ManualStart: req.ManualStart, AutoTransfer: req.AutoTransfer, MaxPlayers: maxPlayers, HostID: c.userID, State: "waiting", Meta: meta,
		Players: map[uint]*gameConn{c.userID: c}, PlayerOrder: []uint{c.userID},
		CreatedAt: time.Now().UnixMilli(), Disconnected: make(map[uint]int64), ResumeTokens: make(map[uint]string),
	}
	c.resumeToken = hex.EncodeToString(resumeToken)
	room.ResumeTokens[c.userID] = c.resumeToken
	h.rooms[c.gameID][code] = room
	if c.inMatch {
		h.removeFromMatchQueueLocked(c)
	}
	c.roomCode = code
	c.ready = false
	h.broadcastRoomLocked(room)
	return gin.H{"code": code, "resumeToken": c.resumeToken}, "", ""
}

func (h *gameHubState) joinRoomLocked(c *gameConn, req gameJoinRoomReq) (gin.H, string, string) {
	code := strings.ToUpper(strings.TrimSpace(req.Code))
	if code == "" {
		return nil, "INVALID_PARAM", "code is required"
	}
	if c.roomCode != "" {
		if h.findRoomLocked(c.gameID, c.roomCode) != nil {
			return nil, "ALREADY_IN_ROOM", "already in a room"
		}
		c.roomCode = ""
	}
	room := h.findRoomLocked(c.gameID, code)
	if room == nil {
		return nil, "ROOM_NOT_FOUND", "room not found"
	}
	if room.Players[c.userID] != nil || room.Watchers[c.userID] != nil {
		return nil, "ALREADY_IN_ROOM", "already in a room"
	}
	if room.ResultPending || room.StartsAt != 0 || room.Locked || (room.ManualStart && room.State == "playing") {
		return nil, "ROOM_LOCKED", "room locked"
	}
	if room.Password != "" && room.Password != req.Password {
		return nil, "ROOM_PASSWORD", "room password is incorrect"
	}
	if len(room.Players) >= room.MaxPlayers {
		return nil, "ROOM_FULL", "room is full"
	}
	room.Players[c.userID] = c
	room.PlayerOrder = append(room.PlayerOrder, c.userID)
	if c.inMatch {
		h.removeFromMatchQueueLocked(c)
	}
	c.roomCode = room.Code
	c.ready = false
	resumeToken := make([]byte, 16)
	if _, err := rand.Read(resumeToken); err != nil {
		return nil, "INTERNAL_ERROR", "could not allocate resume token"
	}
	c.resumeToken = hex.EncodeToString(resumeToken)
	if room.ResumeTokens == nil {
		room.ResumeTokens = make(map[uint]string)
	}
	room.ResumeTokens[c.userID] = c.resumeToken
	view := gameRoomView(room)
	h.broadcastRoomLocked(room)
	view["resumeToken"] = c.resumeToken
	return view, "", ""
}

func (h *gameHubState) leaveRoomLocked(c *gameConn) {
	if c.roomCode == "" {
		return
	}
	room := h.findRoomLocked(c.gameID, c.roomCode)
	c.roomCode = ""
	c.ready = false
	if room == nil {
		return
	}
	if room.Watchers[c.userID] == c {
		delete(room.Watchers, c.userID)
		h.broadcastRoomLocked(room)
		return
	}
	if room.Players[c.userID] != c {
		return
	}
	delete(room.ResumeTokens, c.userID)
	delete(room.Disconnected, c.userID)
	delete(room.Teams, c.userID)
	delete(room.Players, c.userID)
	if room.HostID == c.userID && room.AutoTransfer {
		room.selectHost()
	}
	for i, uid := range room.PlayerOrder {
		if uid == c.userID {
			room.PlayerOrder = append(room.PlayerOrder[:i], room.PlayerOrder[i+1:]...)
			break
		}
	}
	if c.userID == room.HostID || len(room.Players) == 0 {
		// 房主离开或空房：解散，并通知剩余成员
		for _, p := range room.audience() {
			p.roomCode = ""
			p.ready = false
			p.sendJSON(map[string]interface{}{
				"type": "room",
				"data": gin.H{"code": room.Code, "state": "disbanded", "disbanded": true, "players": []gin.H{}},
			})
		}
		if rooms := h.rooms[c.gameID]; rooms != nil {
			delete(rooms, room.Code)
			if len(rooms) == 0 {
				delete(h.rooms, c.gameID)
			}
		}
		return
	}
	// 非房主离开：不再满员/全准备则回到等待
	allReady := !room.ManualStart && len(room.Disconnected) == 0 && len(room.Players) >= room.MaxPlayers
	if allReady {
		for _, p := range room.Players {
			if !p.ready {
				allReady = false
				break
			}
		}
	}
	if !allReady {
		room.resetRound()
	}
	h.broadcastRoomLocked(room)
}

func (h *gameHubState) setReadyLocked(c *gameConn, ready bool) {
	if c.roomCode == "" {
		return
	}
	room := h.findRoomLocked(c.gameID, c.roomCode)
	if room == nil || room.Players[c.userID] != c {
		return
	}
	if room.State == "playing" {
		return
	}
	c.ready = ready
	allReady := !room.ManualStart && len(room.Disconnected) == 0 && len(room.Players) >= room.MaxPlayers
	if allReady {
		for _, p := range room.Players {
			if !p.ready {
				allReady = false
				break
			}
		}
	}
	if allReady {
		room.State = "playing"
	} else if room.State == "playing" {
		room.resetRound()
	}
	h.broadcastRoomLocked(room)
}

// relayBattleLocked 房间内转发战斗消息。
// to 为空 = 广播给房内其他所有人（旧行为，兼容现有游戏）；
// to 非空 = 只发给这些 userId，且必须是同房间成员、排除发送者、去重。
func (h *gameHubState) relayBattleLocked(c *gameConn, payload json.RawMessage, to []uint) {
	if c.roomCode == "" || len(payload) == 0 {
		return
	}
	room := h.findRoomLocked(c.gameID, c.roomCode)
	if room == nil || room.Players[c.userID] != c {
		return
	}
	msg := map[string]interface{}{
		"type": "battle",
		"data": gin.H{"from": c.userID, "payload": payload},
	}
	if len(to) == 0 {
		for _, p := range room.Players {
			if p == c {
				continue
			}
			p.sendJSON(msg)
		}
		return
	}
	seen := make(map[uint]bool, len(to))
	for _, uid := range to {
		if uid == c.userID || seen[uid] {
			continue
		}
		seen[uid] = true
		if p := room.Players[uid]; p != nil {
			p.sendJSON(msg)
		}
	}
}

// ---------- 匹配 ----------

func (h *gameHubState) removeFromMatchQueueLocked(c *gameConn) {
	c.inMatch = false
	modes := h.matchQueues[c.gameID]
	if modes == nil {
		return
	}
	for mode, q := range modes {
		nq := make([]*gameConn, 0, len(q))
		for _, item := range q {
			if item != c {
				nq = append(nq, item)
			}
		}
		if len(nq) == 0 {
			delete(modes, mode)
		} else {
			modes[mode] = nq
		}
	}
	if len(modes) == 0 {
		delete(h.matchQueues, c.gameID)
	}
}

// matchQueueKey 默认 2 人仍用 mode 原键（兼容旧队列与测试）；多人用 mode#N。
// '#' 不属于合法 mode 字符（validGameMode 只允许小写字母/数字/_/-），不会碰撞。
func matchQueueKey(mode string, players int) string {
	if players <= 2 {
		return mode
	}
	return mode + "#" + strconv.Itoa(players)
}

// pairRoomLocked 把 conns 里的玩家凑成一间房，MaxPlayers = len(conns)。
func (h *gameHubState) pairRoomLocked(conns []*gameConn, mode, queueKey string) {
	if len(conns) == 0 {
		return
	}
	gameID := conns[0].gameID
	if h.rooms[gameID] == nil {
		h.rooms[gameID] = make(map[string]*gameRoom)
	}
	code, ok := generateGameRoomCode(h.rooms[gameID])
	if !ok {
		for _, c := range conns {
			c.inMatch = true
		}
		if h.matchQueues[gameID] == nil {
			h.matchQueues[gameID] = make(map[string][]*gameConn)
		}
		h.matchQueues[gameID][queueKey] = append(h.matchQueues[gameID][queueKey], conns...)
		return
	}
	room := &gameRoom{
		MinPlayers: 2, ResumeTokens: make(map[uint]string), Disconnected: make(map[uint]int64), Code: code, GameID: gameID, Mode: mode, MaxPlayers: len(conns), HostID: conns[0].userID,
		State: "waiting", Meta: json.RawMessage("{}"),
		Players:     make(map[uint]*gameConn, len(conns)),
		PlayerOrder: make([]uint, 0, len(conns)),
		CreatedAt:   time.Now().UnixMilli(),
	}
	for _, c := range conns {
		room.Players[c.userID] = c
		room.PlayerOrder = append(room.PlayerOrder, c.userID)
	}
	h.rooms[gameID][code] = room
	for _, c := range conns {
		c.roomCode = code
		c.ready = false
		c.inMatch = false
		token := make([]byte, 16)
		rand.Read(token)
		c.resumeToken = hex.EncodeToString(token)
		room.ResumeTokens[c.userID] = c.resumeToken
	}
	for _, c := range conns {
		view := gameRoomView(room)
		view["resumeToken"] = c.resumeToken
		c.sendJSON(gin.H{"type": "matched", "data": view})
	}
	h.broadcastRoomLocked(room)
}

func (h *gameHubState) matchJoinLocked(c *gameConn, mode string, players int) (gin.H, string, string) {
	mode = strings.TrimSpace(mode)
	if mode == "" {
		mode = "default"
	}
	if !validGameMode(mode) {
		return nil, "INVALID_PARAM", "invalid mode"
	}
	if players <= 0 {
		players = 2
	}
	if players < 2 || players > gameRoomMaxPlayers {
		players = 2
	}
	queueKey := matchQueueKey(mode, players)
	if c.roomCode != "" {
		if h.findRoomLocked(c.gameID, c.roomCode) != nil {
			return nil, "ALREADY_IN_ROOM", "already in a room"
		}
		c.roomCode = ""
	}
	if c.inMatch {
		return gin.H{"queued": true, "mode": mode}, "", ""
	}
	if h.matchQueues[c.gameID] == nil {
		h.matchQueues[c.gameID] = make(map[string][]*gameConn)
	}
	if h.matchQueues[c.gameID][queueKey] == nil {
		h.matchQueues[c.gameID][queueKey] = make([]*gameConn, 0, players)
	}
	h.matchQueues[c.gameID][queueKey] = append(h.matchQueues[c.gameID][queueKey], c)
	c.inMatch = true

	// 凑齐 players 个不同用户就成房；不足则留在队列等待。
	for attempts := 0; attempts < 8; attempts++ {
		q := h.matchQueues[c.gameID][queueKey]
		picked := make([]*gameConn, 0, players)
		seenUser := make(map[uint]bool, players)
		pickedIdx := make([]int, 0, players)
		for i := 0; i < len(q); i++ {
			if q[i] == nil || q[i].isDone() || seenUser[q[i].userID] {
				continue
			}
			seenUser[q[i].userID] = true
			picked = append(picked, q[i])
			pickedIdx = append(pickedIdx, i)
			if len(picked) == players {
				break
			}
		}
		if len(picked) < players {
			break
		}
		// 从队列移除被选中的下标（从大到小删，避免位移错乱）。
		for i := len(pickedIdx) - 1; i >= 0; i-- {
			idx := pickedIdx[i]
			q = append(q[:idx], q[idx+1:]...)
		}
		h.matchQueues[c.gameID][queueKey] = q
		for _, p := range picked {
			p.inMatch = false
		}
		h.pairRoomLocked(picked, mode, queueKey)
	}
	if len(h.matchQueues[c.gameID][queueKey]) == 0 {
		delete(h.matchQueues[c.gameID], queueKey)
		if len(h.matchQueues[c.gameID]) == 0 {
			delete(h.matchQueues, c.gameID)
		}
	}
	return gin.H{"queued": true, "mode": mode}, "", ""
}

// ---------- 消息分发 ----------

func sendGameAck(c *gameConn, id *int64, ok bool, data interface{}, code, message string) {
	msg := gin.H{"type": "ack", "ok": ok}
	if id != nil {
		msg["id"] = *id
	}
	if ok {
		if data != nil {
			msg["data"] = data
		}
	} else {
		errBody := gin.H{"code": code}
		if message != "" {
			errBody["message"] = message
		}
		msg["error"] = errBody
	}
	c.sendJSON(msg)
}

func handleGameWSMessage(client *gameConn, msg gameWSMessage) {
	switch msg.Type {
	case "room.info", "room.update", "room.lock", "room.transfer", "room.kick", "room.dismiss", "room.start", "room.end", "room.restart", "room.invite":
		gameHub.mu.Lock()
		data, code, message := gameHub.manageRoomLocked(client, msg)
		gameHub.mu.Unlock()
		sendGameAck(client, msg.ID, code == "", data, code, message)
	case "world.send", "world.history", "broadcast.send", "broadcast.history", "world.notice", "notice.history":
		handleGameWorld(client, msg)
	case "game.history", "game.result":
		handleOutcome(client, msg)
	case "spectate.join", "spectate.leave", "spectate.list", "team.join", "team.leave", "team.shuffle", "chat.send", "chat.quick", "chat.emoji", "chat.history", "turn.next", "turn.timer":
		gameHub.mu.Lock()
		data, code, message := gameHub.socialLocked(client, msg)
		sendGameAck(client, msg.ID, code == "", data, code, message)
		gameHub.mu.Unlock()
	case "time.sync":
		sendGameAck(client, msg.ID, true, gin.H{"serverTime": time.Now().UnixMilli()}, "", "")
	case "state.set", "state.patch", "state.get", "state.sync", "game.countdown":
		gameHub.mu.Lock()
		data, code, message := gameHub.syncLocked(client, msg)
		sendGameAck(client, msg.ID, code == "", data, code, message)
		gameHub.mu.Unlock()
	case "ping":
		client.sendJSON(map[string]interface{}{"type": "pong"})

	case "room.create":
		var req gameCreateRoomReq
		if len(msg.Data) > 0 && json.Unmarshal(msg.Data, &req) != nil {
			sendGameAck(client, msg.ID, false, nil, "INVALID_PARAM", "invalid room.create payload")
			return
		}
		gameHub.mu.Lock()
		data, code, message := gameHub.createRoomLocked(client, req)
		gameHub.mu.Unlock()
		if code != "" {
			sendGameAck(client, msg.ID, false, nil, code, message)
		} else {
			sendGameAck(client, msg.ID, true, data, "", "")
		}

	case "room.join":
		var req gameJoinRoomReq
		if len(msg.Data) > 0 && json.Unmarshal(msg.Data, &req) != nil {
			sendGameAck(client, msg.ID, false, nil, "INVALID_PARAM", "invalid room.join payload")
			return
		}
		gameHub.mu.Lock()
		data, code, message := gameHub.joinRoomLocked(client, req)
		gameHub.mu.Unlock()
		if code != "" {
			sendGameAck(client, msg.ID, false, nil, code, message)
		} else {
			sendGameAck(client, msg.ID, true, data, "", "")
		}

	case "room.leave":
		gameHub.mu.Lock()
		gameHub.leaveRoomLocked(client)
		gameHub.mu.Unlock()
		sendGameAck(client, msg.ID, true, gin.H{}, "", "")

	case "room.resume":
		var req gameResumeReq
		if len(msg.Data) == 0 || json.Unmarshal(msg.Data, &req) != nil {
			sendGameAck(client, msg.ID, false, nil, "INVALID_PARAM", "invalid room.resume payload")
			return
		}
		code := strings.ToUpper(strings.TrimSpace(req.Code))
		gameHub.mu.Lock()
		room := gameHub.findRoomLocked(client.gameID, code)
		valid := client.roomCode == "" && !client.inMatch && req.ResumeToken != "" && room != nil && room.Players[client.userID] != nil && room.ResumeTokens[client.userID] == req.ResumeToken
		if valid && room.Disconnected[client.userID] == 0 {
			gameHub.mu.Unlock()
			sendGameAck(client, msg.ID, false, nil, "SEAT_ACTIVE", "previous connection still active")
			return
		}
		valid = valid && time.Since(time.UnixMilli(room.Disconnected[client.userID])) <= gameResumeTTL
		if valid {
			client.roomCode = room.Code
			client.ready = room.Players[client.userID].ready
			client.resumeToken = req.ResumeToken
			room.Players[client.userID] = client
			delete(room.Disconnected, client.userID)
			view := gameRoomView(room)
			gameHub.broadcastRoomLocked(room)
			gameHub.mu.Unlock()
			sendGameAck(client, msg.ID, true, view, "", "")
		} else {
			gameHub.mu.Unlock()
			sendGameAck(client, msg.ID, false, nil, "RESUME_EXPIRED", "room resume token expired")
		}

	case "room.list":
		gameHub.mu.RLock()
		rooms := gameHub.listRoomsLocked(client.gameID)
		gameHub.mu.RUnlock()
		sendGameAck(client, msg.ID, true, gin.H{"rooms": rooms}, "", "")

	case "match.join":
		var req gameMatchJoinReq
		if len(msg.Data) > 0 && json.Unmarshal(msg.Data, &req) != nil {
			sendGameAck(client, msg.ID, false, nil, "INVALID_PARAM", "invalid match.join payload")
			return
		}
		gameHub.mu.Lock()
		data, code, message := gameHub.matchJoinLocked(client, req.Mode, req.Players)
		gameHub.mu.Unlock()
		if code != "" {
			sendGameAck(client, msg.ID, false, nil, code, message)
		} else {
			sendGameAck(client, msg.ID, true, data, "", "")
		}

	case "match.cancel":
		gameHub.mu.Lock()
		if client.inMatch {
			gameHub.removeFromMatchQueueLocked(client)
		}
		gameHub.mu.Unlock()
		sendGameAck(client, msg.ID, true, gin.H{"cancelled": true}, "", "")

	case "ready":
		var req gameReadyReq
		if len(msg.Data) > 0 && json.Unmarshal(msg.Data, &req) != nil {
			sendGameAck(client, msg.ID, false, nil, "INVALID_PARAM", "invalid ready payload")
			return
		}
		gameHub.mu.Lock()
		r := gameHub.findRoomLocked(client.gameID, client.roomCode)
		if r == nil || r.Players[client.userID] != client || r.State != "waiting" || r.StartsAt != 0 {
			gameHub.mu.Unlock()
			sendGameAck(client, msg.ID, false, nil, "INVALID_STATE", "waiting room required")
			return
		}
		gameHub.setReadyLocked(client, req.Ready)
		gameHub.mu.Unlock()
		sendGameAck(client, msg.ID, true, gin.H{}, "", "")

	case "battle.send":
		gameHub.mu.RLock()
		gameHub.relayBattleLocked(client, msg.Data, msg.To)
		gameHub.mu.RUnlock()

	default:
		if msg.ID != nil {
			sendGameAck(client, msg.ID, false, nil, "INVALID_PARAM", "unsupported message type")
		}
	}
}

// ---------- WebSocket 入口 ----------

func writeGameConn(client *gameConn) {
	defer client.close()
	for {
		select {
		case payload := <-client.send:
			_ = client.conn.SetWriteDeadline(time.Now().Add(gameWSWriteTimeout))
			if err := client.conn.WriteMessage(websocket.TextMessage, payload); err != nil {
				return
			}
		case <-client.done:
			return
		}
	}
}

// WsGame GET /ws/game?gameId=<id>&token=<jwt>
// 强制认证；连接绑定 gameId；不触碰 /ws/netplay 与 /ws/chat。
func WsGame(c *gin.Context) {
	lifecycle.RLock()
	registered := false
	defer func() {
		if !registered {
			lifecycle.RUnlock()
		}
	}()
	ensureGameHubCleanup()
	gameHub.cleanupExpired()
	gameID64, err := strconv.ParseUint(strings.TrimSpace(c.Query("gameId")), 10, 64)
	if err != nil || gameID64 == 0 {
		gameAPIError(c, http.StatusBadRequest, "INVALID_PARAM", "gameId is required")
		return
	}
	gameID := uint(gameID64)
	var game models.Game
	if err := database.DB.Select("id, mount_path").First(&game, gameID).Error; err != nil {
		gameAPIError(c, http.StatusNotFound, "GAME_NOT_FOUND", "game not found")
		return
	}
	manifest := loadGameManifest(game.MountPath)
	if manifest.Mode == "standalone" || manifest.Features == nil || !manifest.Features.Netplay {
		gameAPIError(c, http.StatusForbidden, "NETPLAY_DISABLED", "game netplay is disabled")
		return
	}
	var userID uint
	ticket := strings.TrimSpace(c.Query("ticket"))
	if ticket != "" {
		var valid bool
		userID, valid = consumeGameWSTicket(ticket, gameID)
		if !valid {
			gameAPIError(c, http.StatusUnauthorized, "UNAUTHORIZED", "websocket ticket is invalid or expired")
			return
		}
	} else {
		tokenString, claims, _ := middleware.GetTokenFromRequest(c)
		if tokenString == "" || claims == nil || claims.ID == 0 {
			gameAPIError(c, http.StatusUnauthorized, "UNAUTHORIZED", "valid token is required")
			return
		}
		userID = claims.ID
	}
	if userID == 0 {
		gameAPIError(c, http.StatusUnauthorized, "UNAUTHORIZED", "valid token is required")
		return
	}
	var user models.User
	if err := database.DB.Select("id, username, nickname, avatar").First(&user, userID).Error; err != nil {
		gameAPIError(c, http.StatusUnauthorized, "UNAUTHORIZED", "user not found")
		return
	}
	nickname := user.Nickname
	if nickname == "" {
		nickname = user.Username
	}
	ws, err := gameWSUpgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		log.Printf("[GAME-WS] WebSocket upgrade failed: %v", err)
		return
	}
	ws.SetReadLimit(gameWSReadLimit)
	client := &gameConn{
		userID: userID, gameID: gameID, nickname: nickname, avatar: user.Avatar,
		connectedAt: time.Now().UnixMilli(), conn: ws,
		send: make(chan []byte, 512), done: make(chan struct{}),
	}
	go writeGameConn(client)
	database.DB.Model(&models.GameProfile{}).Where("game_id=? AND user_id=?", gameID, userID).Update("last_seen", time.Now().UnixMilli())
	gameHub.addConn(client)
	registered = true
	lifecycle.RUnlock()
	defer func() {
		gameHub.removeConn(client)
		client.close()
	}()

	for {
		_ = ws.SetReadDeadline(time.Now().Add(gameWSPingTimeout))
		msgType, raw, err := ws.ReadMessage()
		if err != nil {
			return
		}
		if msgType != websocket.TextMessage {
			continue
		}
		if len(raw) > gameWSMessageLimit {
			client.sendJSON(map[string]interface{}{"type": "error", "error": map[string]string{"code": "PAYLOAD_TOO_LARGE", "message": "message exceeds 64KB"}})
			continue
		}
		now := time.Now()
		if now.Sub(client.rateWindow) >= gameWSRateWindow {
			client.rateWindow = now
			client.rateCount = 0
		}
		client.rateCount++
		if client.rateCount > gameWSRateMax {
			client.sendJSON(map[string]interface{}{"type": "error", "error": map[string]string{"code": "RATE_LIMITED", "message": "too many websocket messages"}})
			continue
		}
		var msg gameWSMessage
		if json.Unmarshal(raw, &msg) != nil {
			continue
		}
		func() {
			lifecycle.RLock()
			defer lifecycle.RUnlock()
			if !client.isDone() {
				handleGameWSMessage(client, msg)
			}
		}()
	}
}
