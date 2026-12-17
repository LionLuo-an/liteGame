package handlers

import (
	"crypto/rand"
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
)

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
	Data json.RawMessage `json:"data,omitempty"`
}

type gameCreateRoomReq struct {
	Mode       string          `json:"mode"`
	MaxPlayers int             `json:"maxPlayers"`
	Password   string          `json:"password"`
	Meta       json.RawMessage `json:"meta"`
}

type gameJoinRoomReq struct {
	Code     string `json:"code"`
	Password string `json:"password"`
}

type gameMatchJoinReq struct {
	Mode string `json:"mode"`
}

type gameReadyReq struct {
	Ready bool `json:"ready"`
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
	ready       bool
	inMatch     bool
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
	Code        string
	GameID      uint
	Mode        string
	Password    string
	MaxPlayers  int
	HostID      uint
	State       string
	Meta        json.RawMessage
	Players     map[uint]*gameConn
	PlayerOrder []uint
	CreatedAt   int64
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
		h.leaveRoomLocked(c)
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
			"userId": c.userID, "nickname": c.nickname, "avatar": c.avatar, "ready": c.ready,
		})
	}
	meta := r.Meta
	if len(meta) == 0 {
		meta = json.RawMessage("{}")
	}
	return gin.H{
		"code": r.Code, "mode": r.Mode, "state": r.State, "hostId": r.HostID,
		"maxPlayers": r.MaxPlayers, "players": players, "meta": meta,
	}
}

func gameRoomSummary(r *gameRoom) gin.H {
	meta := r.Meta
	if len(meta) == 0 {
		meta = json.RawMessage("{}")
	}
	return gin.H{
		"code": r.Code, "mode": r.Mode, "state": r.State, "hostId": r.HostID,
		"maxPlayers": r.MaxPlayers, "currentPlayers": len(r.Players),
		"hasPassword": r.Password != "", "meta": meta,
	}
}

func (h *gameHubState) broadcastRoomLocked(r *gameRoom) {
	msg := map[string]interface{}{"type": "room", "data": gameRoomView(r)}
	for _, p := range r.Players {
		p.sendJSON(msg)
	}
}

func (h *gameHubState) listRoomsLocked(gameID uint) []gin.H {
	rooms := h.rooms[gameID]
	out := make([]gin.H, 0, len(rooms))
	for _, r := range rooms {
		if r.State != "waiting" {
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
	code, ok := generateGameRoomCode(h.rooms[c.gameID])
	if !ok {
		return nil, "INTERNAL_ERROR", "could not allocate room code"
	}
	room := &gameRoom{
		Code: code, GameID: c.gameID, Mode: mode, Password: req.Password,
		MaxPlayers: maxPlayers, HostID: c.userID, State: "waiting", Meta: meta,
		Players: map[uint]*gameConn{c.userID: c}, PlayerOrder: []uint{c.userID},
		CreatedAt: time.Now().UnixMilli(),
	}
	h.rooms[c.gameID][code] = room
	c.roomCode = code
	c.ready = false
	h.broadcastRoomLocked(room)
	return gin.H{"code": code}, "", ""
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
	if _, exists := room.Players[c.userID]; exists {
		return nil, "ALREADY_IN_ROOM", "already in a room"
	}
	if room.Password != "" && room.Password != req.Password {
		return nil, "ROOM_PASSWORD", "room password is incorrect"
	}
	if len(room.Players) >= room.MaxPlayers {
		return nil, "ROOM_FULL", "room is full"
	}
	room.Players[c.userID] = c
	room.PlayerOrder = append(room.PlayerOrder, c.userID)
	c.roomCode = room.Code
	c.ready = false
	view := gameRoomView(room)
	h.broadcastRoomLocked(room)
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
	if room.Players[c.userID] != c {
		return
	}
	delete(room.Players, c.userID)
	for i, uid := range room.PlayerOrder {
		if uid == c.userID {
			room.PlayerOrder = append(room.PlayerOrder[:i], room.PlayerOrder[i+1:]...)
			break
		}
	}
	if c.userID == room.HostID || len(room.Players) == 0 {
		// 房主离开或空房：解散，并通知剩余成员
		for _, p := range room.Players {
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
	allReady := len(room.Players) >= room.MaxPlayers
	if allReady {
		for _, p := range room.Players {
			if !p.ready {
				allReady = false
				break
			}
		}
	}
	if !allReady {
		room.State = "waiting"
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
	c.ready = ready
	allReady := len(room.Players) >= room.MaxPlayers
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
		room.State = "waiting"
	}
	h.broadcastRoomLocked(room)
}

func (h *gameHubState) relayBattleLocked(c *gameConn, payload json.RawMessage) {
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
	for _, p := range room.Players {
		if p == c {
			continue
		}
		p.sendJSON(msg)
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

func (h *gameHubState) pairRoomLocked(a, b *gameConn, mode string) {
	if h.rooms[a.gameID] == nil {
		h.rooms[a.gameID] = make(map[string]*gameRoom)
	}
	code, ok := generateGameRoomCode(h.rooms[a.gameID])
	if !ok {
		a.inMatch, b.inMatch = true, true
		if h.matchQueues[a.gameID] == nil {
			h.matchQueues[a.gameID] = make(map[string][]*gameConn)
		}
		h.matchQueues[a.gameID][mode] = append(h.matchQueues[a.gameID][mode], a, b)
		return
	}
	room := &gameRoom{
		Code: code, GameID: a.gameID, Mode: mode, MaxPlayers: 2, HostID: a.userID,
		State: "waiting", Meta: json.RawMessage("{}"),
		Players:     map[uint]*gameConn{a.userID: a, b.userID: b},
		PlayerOrder: []uint{a.userID, b.userID},
		CreatedAt:   time.Now().UnixMilli(),
	}
	h.rooms[a.gameID][code] = room
	a.roomCode, b.roomCode = code, code
	a.ready, b.ready = false, false
	view := gameRoomView(room)
	matched := map[string]interface{}{"type": "matched", "data": view}
	a.sendJSON(matched)
	b.sendJSON(matched)
	h.broadcastRoomLocked(room)
}

func (h *gameHubState) matchJoinLocked(c *gameConn, mode string) (gin.H, string, string) {
	mode = strings.TrimSpace(mode)
	if mode == "" {
		mode = "default"
	}
	if !validGameMode(mode) {
		return nil, "INVALID_PARAM", "invalid mode"
	}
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
	if h.matchQueues[c.gameID][mode] == nil {
		h.matchQueues[c.gameID][mode] = make([]*gameConn, 0, 2)
	}
	h.matchQueues[c.gameID][mode] = append(h.matchQueues[c.gameID][mode], c)
	c.inMatch = true

	for attempts := 0; attempts < 8; attempts++ {
		q := h.matchQueues[c.gameID][mode]
		aIdx, bIdx := -1, -1
		for i := 0; i < len(q); i++ {
			if q[i] == nil || q[i].isDone() {
				continue
			}
			if aIdx == -1 {
				aIdx = i
				continue
			}
			if q[i].userID != q[aIdx].userID {
				bIdx = i
				break
			}
		}
		if aIdx == -1 || bIdx == -1 {
			break
		}
		a, b := q[aIdx], q[bIdx]
		q = append(q[:bIdx], q[bIdx+1:]...)
		q = append(q[:aIdx], q[aIdx+1:]...)
		h.matchQueues[c.gameID][mode] = q
		a.inMatch, b.inMatch = false, false
		h.pairRoomLocked(a, b, mode)
	}
	if len(h.matchQueues[c.gameID][mode]) == 0 {
		delete(h.matchQueues[c.gameID], mode)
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
		data, code, message := gameHub.matchJoinLocked(client, req.Mode)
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
		gameHub.setReadyLocked(client, req.Ready)
		gameHub.mu.Unlock()
		sendGameAck(client, msg.ID, true, gin.H{}, "", "")

	case "battle.send":
		gameHub.mu.RLock()
		gameHub.relayBattleLocked(client, msg.Data)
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
	gameID64, err := strconv.ParseUint(strings.TrimSpace(c.Query("gameId")), 10, 64)
	if err != nil || gameID64 == 0 {
		gameAPIError(c, http.StatusBadRequest, "INVALID_PARAM", "gameId is required")
		return
	}
	gameID := uint(gameID64)
	if !gameExists(gameID) {
		gameAPIError(c, http.StatusNotFound, "GAME_NOT_FOUND", "game not found")
		return
	}
	tokenString, claims, _ := middleware.GetTokenFromRequest(c)
	if tokenString == "" || claims == nil || claims.ID == 0 {
		gameAPIError(c, http.StatusUnauthorized, "UNAUTHORIZED", "valid token is required")
		return
	}
	var user models.User
	if err := database.DB.Select("id, username, nickname, avatar").First(&user, claims.ID).Error; err != nil {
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
		userID: claims.ID, gameID: gameID, nickname: nickname, avatar: user.Avatar,
		connectedAt: time.Now().UnixMilli(), conn: ws,
		send: make(chan []byte, 512), done: make(chan struct{}),
	}
	go writeGameConn(client)
	gameHub.addConn(client)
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
		var msg gameWSMessage
		if json.Unmarshal(raw, &msg) != nil {
			continue
		}
		handleGameWSMessage(client, msg)
	}
}
