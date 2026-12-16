package handlers

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"sync"
	"time"

	"lite-game-go/internal/api/middleware"
	"lite-game-go/internal/config"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"github.com/gorilla/websocket"
)

var netplayUpgrader = websocket.Upgrader{
	ReadBufferSize:  64 * 1024,
	WriteBufferSize: 64 * 1024,
	CheckOrigin: func(r *http.Request) bool {
		return middleware.IsOriginAllowed(r, r.Header.Get("Origin"))
	},
}

type NetplayPlayer struct {
	PlayerID string                 `json:"userid"`
	Name     string                 `json:"player_name"`
	Extra    map[string]interface{} `json:"extra"`
	Conn     *websocket.Conn        `json:"-"`
	Send     chan []byte            `json:"-"`
	RoomID   string                 `json:"-"`
}

type NetplayRoom struct {
	ID          string
	RoomName    string
	GameID      uint
	GameName    string
	CoverPath   string
	GameType    string
	RomName     string
	Password    string
	MaxPlayers  int
	OwnerID     string
	OwnerName   string
	CreatedAt   int64
	PlayerOrder []string
	Players     map[string]*NetplayPlayer
}

type NetplayManager struct {
	mu    sync.RWMutex
	Rooms map[string]*NetplayRoom
}

var netplayMgr = &NetplayManager{
	Rooms: make(map[string]*NetplayRoom),
}

type netplayWireMessage struct {
	Type  string          `json:"type"` // "emit" | "ack" | "event"
	ID    int64           `json:"id,omitempty"`
	Event string          `json:"event,omitempty"`
	Data  json.RawMessage `json:"data,omitempty"`
	Args  []interface{}   `json:"args,omitempty"`
}

func (p *NetplayPlayer) sendJSON(v interface{}) {
	b, err := json.Marshal(v)
	if err != nil {
		return
	}
	select {
	case p.Send <- b:
	default:
	}
}

func (r *NetplayRoom) buildUsersMap() map[string]interface{} {
	res := make(map[string]interface{}, len(r.PlayerOrder))
	for _, pid := range r.PlayerOrder {
		if pl, ok := r.Players[pid]; ok {
			res[pid] = pl.Extra
		}
	}
	return res
}

func (r *NetplayRoom) broadcastEvent(event string, data interface{}, excludePlayerID string) {
	msg := map[string]interface{}{
		"type":  "event",
		"event": event,
		"data":  data,
	}
	b, err := json.Marshal(msg)
	if err != nil {
		return
	}
	for _, pid := range r.PlayerOrder {
		if pid == excludePlayerID {
			continue
		}
		if pl, ok := r.Players[pid]; ok {
			select {
			case pl.Send <- b:
			default:
			}
		}
	}
}

// ListNetplayRooms returns all active netplay rooms for the Community Lobby tab.
func ListNetplayRooms(c *gin.Context) {
	netplayMgr.mu.RLock()
	defer netplayMgr.mu.RUnlock()

	type roomInfo struct {
		ID             string `json:"id"`
		RoomName       string `json:"room_name"`
		GameID         uint   `json:"game_id"`
		GameName       string `json:"game_name"`
		CoverPath      string `json:"cover_path"`
		GameType       string `json:"game_type"`
		RomName        string `json:"rom_name"`
		CurrentPlayers int    `json:"current_players"`
		MaxPlayers     int    `json:"max_players"`
		HasPassword    bool   `json:"has_password"`
		OwnerName      string `json:"owner_name"`
		CreatedAt      int64  `json:"created_at"`
	}

	rooms := make([]roomInfo, 0, len(netplayMgr.Rooms))
	for _, r := range netplayMgr.Rooms {
		rooms = append(rooms, roomInfo{
			ID:             r.ID,
			RoomName:       r.RoomName,
			GameID:         r.GameID,
			GameName:       r.GameName,
			CoverPath:      r.CoverPath,
			GameType:       r.GameType,
			RomName:        r.RomName,
			CurrentPlayers: len(r.Players),
			MaxPlayers:     r.MaxPlayers,
			HasPassword:    r.Password != "",
			OwnerName:      r.OwnerName,
			CreatedAt:      r.CreatedAt,
		})
	}

	c.JSON(http.StatusOK, gin.H{"rooms": rooms})
}

// VerifyNetplayRoomPassword checks whether a room password is valid before launching the game.
func VerifyNetplayRoomPassword(c *gin.Context) {
	roomID := c.Param("id")
	var req struct {
		Password string `json:"password"`
	}
	_ = c.ShouldBindJSON(&req)

	netplayMgr.mu.RLock()
	room, exists := netplayMgr.Rooms[roomID]
	if !exists {
		netplayMgr.mu.RUnlock()
		c.JSON(http.StatusNotFound, gin.H{"error": "房间不存在或已解散"})
		return
	}
	if len(room.Players) >= room.MaxPlayers {
		netplayMgr.mu.RUnlock()
		c.JSON(http.StatusConflict, gin.H{"error": "房间人数已满"})
		return
	}
	if room.Password != "" && room.Password != req.Password {
		netplayMgr.mu.RUnlock()
		c.JSON(http.StatusForbidden, gin.H{"error": "房间密码错误"})
		return
	}
	netplayMgr.mu.RUnlock()

	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func WsNetplay(c *gin.Context) {
	tokenString, _ := c.Cookie(config.AppConfig.AuthCookieName)
	if tokenString == "" {
		tokenString, _ = c.Cookie("auth_token")
	}
	if tokenString == "" {
		tokenString = c.Query("token")
	}

	var authUser models.User
	if tokenString != "" {
		claims := &models.Claims{}
		token, err := jwt.ParseWithClaims(tokenString, claims, func(token *jwt.Token) (interface{}, error) {
			if token.Method != jwt.SigningMethodHS256 {
				return nil, fmt.Errorf("unexpected signing method: %v", token.Header["alg"])
			}
			return []byte(config.AppConfig.JWTSecret), nil
		}, jwt.WithValidMethods([]string{"HS256"}))
		if err == nil && token.Valid {
			database.DB.First(&authUser, claims.ID)
		}
	}

	conn, err := netplayUpgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		log.Printf("[NETPLAY] WebSocket upgrade failed: %v", err)
		return
	}
	conn.SetReadLimit(32 * 1024 * 1024) // 32MB limit for save state snapshots

	player := &NetplayPlayer{
		Name: authUser.Nickname,
		Conn: conn,
		Send: make(chan []byte, 256),
	}
	if player.Name == "" {
		player.Name = authUser.Username
	}
	if player.Name == "" {
		player.Name = "Player"
	}

	// Write pump
	go func() {
		defer conn.Close()
		for msg := range player.Send {
			if err := conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				return
			}
		}
		_ = conn.WriteMessage(websocket.CloseMessage, []byte{})
	}()

	// Emit synthetic "connect" event
	player.sendJSON(map[string]interface{}{
		"type":  "event",
		"event": "connect",
	})

	defer func() {
		removePlayerFromNetplayRoom(player)
		close(player.Send)
	}()

	for {
		_, raw, err := conn.ReadMessage()
		if err != nil {
			break
		}
		var wire netplayWireMessage
		if err := json.Unmarshal(raw, &wire); err != nil {
			continue
		}
		if wire.Type != "emit" {
			continue
		}
		handleNetplayEmit(player, wire)
	}
}

func sendAck(player *NetplayPlayer, id int64, args ...interface{}) {
	if id == 0 {
		return
	}
	player.sendJSON(map[string]interface{}{
		"type": "ack",
		"id":   id,
		"args": args,
	})
}

func handleNetplayEmit(player *NetplayPlayer, wire netplayWireMessage) {
	switch wire.Event {
	case "get-open-rooms":
		netplayMgr.mu.RLock()
		open := make(map[string]interface{}, len(netplayMgr.Rooms))
		for id, r := range netplayMgr.Rooms {
			open[id] = map[string]interface{}{
				"room_name":    r.RoomName,
				"current":      len(r.Players),
				"max":          r.MaxPlayers,
				"has_password": r.Password != "",
				"game_id":      r.GameID,
				"rom_name":     r.RomName,
			}
		}
		netplayMgr.mu.RUnlock()
		sendAck(player, wire.ID, open)

	case "open-room":
		var payload struct {
			Extra      map[string]interface{} `json:"extra"`
			MaxPlayers int                    `json:"maxPlayers"`
			Password   string                 `json:"password"`
		}
		if err := json.Unmarshal(wire.Data, &payload); err != nil {
			sendAck(player, wire.ID, "invalid payload")
			return
		}

		sessionID, _ := payload.Extra["sessionid"].(string)
		userID, _ := payload.Extra["userid"].(string)
		roomName, _ := payload.Extra["room_name"].(string)
		playerName, _ := payload.Extra["player_name"].(string)
		romName, _ := payload.Extra["rom_name"].(string)
		var gameID uint
		if gidFloat, ok := payload.Extra["game_id"].(float64); ok {
			gameID = uint(gidFloat)
		}

		if sessionID == "" || userID == "" {
			sendAck(player, wire.ID, "missing sessionid or userid")
			return
		}
		payload.MaxPlayers = 2
		if roomName == "" {
			roomName = "联机房间"
		}
		if playerName != "" {
			player.Name = playerName
		}

		var game models.Game
		if gameID > 0 && database.DB != nil {
			database.DB.Select(gameListColumns).First(&game, gameID)
		}

		room := &NetplayRoom{
			ID:          sessionID,
			RoomName:    roomName,
			GameID:      gameID,
			GameName:    game.Name,
			CoverPath:   game.CoverPath,
			GameType:    game.GameType,
			RomName:     romName,
			Password:    payload.Password,
			MaxPlayers:  payload.MaxPlayers,
			OwnerID:     userID,
			OwnerName:   player.Name,
			CreatedAt:   time.Now().UnixMilli(),
			PlayerOrder: []string{userID},
			Players: map[string]*NetplayPlayer{
				userID: player,
			},
		}

		netplayMgr.mu.Lock()
		if player.RoomID != "" || netplayMgr.Rooms[sessionID] != nil {
			netplayMgr.mu.Unlock()
			sendAck(player, wire.ID, "已有活动房间，请退出后重试")
			return
		}
		player.PlayerID, player.Extra, player.RoomID = userID, payload.Extra, sessionID
		netplayMgr.Rooms[sessionID] = room
		netplayMgr.mu.Unlock()

		log.Printf("[NETPLAY] Room opened: id=%s, name=%s, game=%d (%s), max=%d, owner=%s",
			sessionID, roomName, gameID, romName, payload.MaxPlayers, player.Name)
		sendAck(player, wire.ID, nil)

	case "join-room":
		var payload struct {
			Extra    map[string]interface{} `json:"extra"`
			Password string                 `json:"password"`
		}
		if err := json.Unmarshal(wire.Data, &payload); err != nil {
			sendAck(player, wire.ID, "invalid payload", nil)
			return
		}
		sessionID, _ := payload.Extra["sessionid"].(string)
		userID, _ := payload.Extra["userid"].(string)
		playerName, _ := payload.Extra["player_name"].(string)
		if playerName != "" {
			player.Name = playerName
		}

		netplayMgr.mu.Lock()
		room, exists := netplayMgr.Rooms[sessionID]
		if !exists {
			netplayMgr.mu.Unlock()
			sendAck(player, wire.ID, "房间不存在或已关闭", nil)
			return
		}
		if player.RoomID != "" || userID == "" || room.Players[userID] != nil {
			netplayMgr.mu.Unlock()
			sendAck(player, wire.ID, "已在房间内或玩家信息无效", nil)
			return
		}
		if room.Password != "" && room.Password != payload.Password {
			netplayMgr.mu.Unlock()
			sendAck(player, wire.ID, "房间密码错误", nil)
			return
		}
		if len(room.Players) >= room.MaxPlayers {
			netplayMgr.mu.Unlock()
			sendAck(player, wire.ID, "房间人数已满", nil)
			return
		}

		player.PlayerID = userID
		player.Extra = payload.Extra
		player.RoomID = sessionID
		room.PlayerOrder = append(room.PlayerOrder, userID)
		room.Players[userID] = player
		usersMap := room.buildUsersMap()
		netplayMgr.mu.Unlock()

		log.Printf("[NETPLAY] Player joined: room=%s, player=%s (%s)", sessionID, player.Name, userID)
		sendAck(player, wire.ID, nil, usersMap)

		netplayMgr.mu.RLock()
		if r, ok := netplayMgr.Rooms[sessionID]; ok && r == room && r.Players[userID] == player {
			r.broadcastEvent("users-updated", usersMap, userID)
		}
		netplayMgr.mu.RUnlock()

	case "data-message":
		var data interface{}
		if err := json.Unmarshal(wire.Data, &data); err != nil {
			return
		}
		netplayMgr.mu.RLock()
		if room, ok := netplayMgr.Rooms[player.RoomID]; ok && room.Players[player.PlayerID] == player {
			room.broadcastEvent("data-message", data, player.PlayerID)
		}
		netplayMgr.mu.RUnlock()
	}
}

func removePlayerFromNetplayRoom(player *NetplayPlayer) {
	netplayMgr.mu.Lock()
	room, exists := netplayMgr.Rooms[player.RoomID]
	if !exists || room.Players[player.PlayerID] != player {
		netplayMgr.mu.Unlock()
		return
	}

	delete(room.Players, player.PlayerID)
	player.RoomID = ""
	newOrder := make([]string, 0, len(room.PlayerOrder))
	for _, id := range room.PlayerOrder {
		if id != player.PlayerID {
			newOrder = append(newOrder, id)
		}
	}
	room.PlayerOrder = newOrder

	// If owner left or room is empty, disband room and notify remaining players
	if player.PlayerID == room.OwnerID || len(room.Players) == 0 {
		for _, pl := range room.Players {
			pl.sendJSON(map[string]interface{}{
				"type":  "event",
				"event": "disconnect",
			})
			pl.RoomID = ""
		}
		delete(netplayMgr.Rooms, room.ID)
		netplayMgr.mu.Unlock()
		log.Printf("[NETPLAY] Room closed: id=%s", room.ID)
		return
	}

	usersMap := room.buildUsersMap()
	room.broadcastEvent("users-updated", usersMap, "")
	netplayMgr.mu.Unlock()
}
