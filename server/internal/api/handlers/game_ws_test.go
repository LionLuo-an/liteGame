package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"github.com/gorilla/websocket"

	"lite-game-go/internal/config"
	"lite-game-go/internal/models"
)

func TestGameWSRoomIsolationBattleAndDisband(t *testing.T) {
	router := setupGameTestEnv(t)
	a := newTestGameConn(10, 1, "Alice")
	b := newTestGameConn(10, 2, "Bob")
	c := newTestGameConn(10, 3, "Carol")
	x := newTestGameConn(20, 1, "Alice")

	for _, conn := range []*gameConn{a, b, c, x} {
		gameHub.addConn(conn)
	}
	for _, conn := range []*gameConn{a, b, c, x} {
		drainTestMessages(conn)
	}

	if got := len(gameHub.OnlinePlayers(10)); got != 3 {
		t.Fatalf("game10 online = %d, want 3", got)
	}
	if got := len(gameHub.OnlinePlayers(20)); got != 1 {
		t.Fatalf("game20 online = %d, want 1", got)
	}
	code, body := gameTestDo(t, router, 1, "GET", "/api/game/10/online", nil)
	if code != 200 || mustGameData(t, body)["count"].(float64) != 3 {
		t.Fatalf("online api wrong: %d %v", code, body)
	}

	// 创建带密码房间
	gameHub.mu.Lock()
	created, errCode, errMsg := gameHub.createRoomLocked(a, gameCreateRoomReq{Mode: "pvp", Password: "pw"})
	gameHub.mu.Unlock()
	if errCode != "" {
		t.Fatalf("createRoom: %s %s", errCode, errMsg)
	}
	roomCode := created["code"].(string)
	if len(roomCode) != 6 {
		t.Fatalf("room code should be 6 chars, got %q", roomCode)
	}
	if msgs := drainTestMessages(a); !hasTestMsgType(msgs, "room") {
		t.Fatalf("creator should receive room event, got %v", msgs)
	}

	// 另一游戏的连接加入同码房间 → ROOM_NOT_FOUND（gameId 隔离）
	gameHub.mu.Lock()
	_, errCode, _ = gameHub.joinRoomLocked(x, gameJoinRoomReq{Code: roomCode, Password: "pw"})
	gameHub.mu.Unlock()
	if errCode != "ROOM_NOT_FOUND" {
		t.Fatalf("cross-game join should fail ROOM_NOT_FOUND, got %q", errCode)
	}

	// 密码错误
	gameHub.mu.Lock()
	_, errCode, _ = gameHub.joinRoomLocked(b, gameJoinRoomReq{Code: roomCode, Password: "bad"})
	gameHub.mu.Unlock()
	if errCode != "ROOM_PASSWORD" {
		t.Fatalf("wrong password should fail ROOM_PASSWORD, got %q", errCode)
	}

	// 正确加入（房间码大小写不敏感）
	gameHub.mu.Lock()
	view, errCode, _ := gameHub.joinRoomLocked(b, gameJoinRoomReq{Code: strings.ToLower(roomCode), Password: "pw"})
	gameHub.mu.Unlock()
	if errCode != "" || view["code"] != roomCode {
		t.Fatalf("join failed: %q %v", errCode, view)
	}
	if msgs := drainTestMessages(a); !hasTestMsgType(msgs, "room") {
		t.Fatalf("existing player should receive room update")
	}
	if msgs := drainTestMessages(b); !hasTestMsgType(msgs, "room") {
		t.Fatalf("joining player should receive room event")
	}
	if msgs := drainTestMessages(c); len(msgs) != 0 {
		t.Fatalf("uninvolved conn should not receive room events: %v", msgs)
	}

	// 满员（2 人）后第三人加入 → ROOM_FULL
	gameHub.mu.Lock()
	_, errCode, _ = gameHub.joinRoomLocked(c, gameJoinRoomReq{Code: roomCode, Password: "pw"})
	gameHub.mu.Unlock()
	if errCode != "ROOM_FULL" {
		t.Fatalf("third player should fail ROOM_FULL, got %q", errCode)
	}

	// battle 转发：只在同房间内，发送者收不到
	gameHub.mu.RLock()
	gameHub.relayBattleLocked(a, json.RawMessage(`{"frame":1}`))
	gameHub.mu.RUnlock()
	bm := drainTestMessages(b)
	if len(bm) != 1 || bm[0]["type"] != "battle" {
		t.Fatalf("battle relay to b failed: %v", bm)
	}
	bd := bm[0]["data"].(map[string]interface{})
	if bd["from"].(float64) != 1 {
		t.Fatalf("battle from wrong: %v", bd)
	}
	if payload := bd["payload"].(map[string]interface{}); payload["frame"].(float64) != 1 {
		t.Fatalf("battle payload wrong: %v", bd)
	}
	if msgs := drainTestMessages(a); len(msgs) != 0 {
		t.Fatalf("sender should not receive own battle: %v", msgs)
	}
	if msgs := drainTestMessages(x); len(msgs) != 0 {
		t.Fatalf("other game should not receive battle: %v", msgs)
	}

	// 双方 ready → playing
	gameHub.mu.Lock()
	gameHub.setReadyLocked(a, true)
	gameHub.setReadyLocked(b, true)
	gameHub.mu.Unlock()
	drainTestMessages(b)
	am := drainTestMessages(a)
	var lastRoom map[string]interface{}
	for _, m := range am {
		if m["type"] == "room" {
			lastRoom = m["data"].(map[string]interface{})
		}
	}
	if lastRoom == nil || lastRoom["state"] != "playing" {
		t.Fatalf("expected room state playing after both ready, got %v", lastRoom)
	}

	// 房主离开 → 解散通知 + 房间删除
	gameHub.mu.Lock()
	gameHub.leaveRoomLocked(a)
	gameHub.mu.Unlock()
	bm = drainTestMessages(b)
	foundDisband := false
	for _, m := range bm {
		if m["type"] == "room" {
			if d, ok := m["data"].(map[string]interface{}); ok && d["disbanded"] == true {
				foundDisband = true
			}
		}
	}
	if !foundDisband {
		t.Fatalf("remaining player should receive disband room event, got %v", bm)
	}
	if b.roomCode != "" {
		t.Fatalf("b.roomCode should be cleared after disband, got %q", b.roomCode)
	}
	if len(gameHub.rooms[10]) != 0 {
		t.Fatalf("room should be deleted, got %v", gameHub.rooms[10])
	}
}

func TestGameWSMatchmakingScopedByGame(t *testing.T) {
	setupGameTestEnv(t)
	a := newTestGameConn(10, 1, "Alice")
	b := newTestGameConn(10, 2, "Bob")
	c := newTestGameConn(10, 3, "Carol")
	x := newTestGameConn(20, 1, "Alice")
	for _, conn := range []*gameConn{a, b, c, x} {
		gameHub.addConn(conn)
	}
	for _, conn := range []*gameConn{a, b, c, x} {
		drainTestMessages(conn)
	}

	// game20 的 x 先入队，不应与 game10 的用户配对
	gameHub.mu.Lock()
	_, e1, _ := gameHub.matchJoinLocked(x, "pvp")
	gameHub.mu.Unlock()
	if e1 != "" {
		t.Fatalf("x match join: %s", e1)
	}
	gameHub.mu.Lock()
	_, e2, _ := gameHub.matchJoinLocked(a, "pvp")
	gameHub.mu.Unlock()
	gameHub.mu.Lock()
	_, e3, _ := gameHub.matchJoinLocked(b, "pvp")
	gameHub.mu.Unlock()
	if e2 != "" || e3 != "" {
		t.Fatalf("match join failed: %s %s", e2, e3)
	}
	am := drainTestMessages(a)
	bm := drainTestMessages(b)
	if !hasTestMsgType(am, "matched") || !hasTestMsgType(bm, "matched") {
		t.Fatalf("a and b should be matched: a=%v b=%v", am, bm)
	}
	if a.roomCode == "" || a.roomCode != b.roomCode {
		t.Fatalf("matched room codes: %q %q", a.roomCode, b.roomCode)
	}
	if x.roomCode != "" {
		t.Fatalf("x (other game) must not be matched")
	}
	if msgs := drainTestMessages(x); hasTestMsgType(msgs, "matched") {
		t.Fatalf("x should not get matched: %v", msgs)
	}
	gameHub.mu.RLock()
	q20 := len(gameHub.matchQueues[20]["pvp"])
	gameHub.mu.RUnlock()
	if q20 != 1 {
		t.Fatalf("game20 queue should still hold x, got %d", q20)
	}

	// c 入队：同游戏队列已空，不应被配对
	gameHub.mu.Lock()
	_, e4, _ := gameHub.matchJoinLocked(c, "pvp")
	gameHub.mu.Unlock()
	if e4 != "" || c.roomCode != "" {
		t.Fatalf("c should stay queued; err=%s room=%q", e4, c.roomCode)
	}
	if msgs := drainTestMessages(c); hasTestMsgType(msgs, "matched") {
		t.Fatalf("c should not be matched: %v", msgs)
	}

	// cancel 后 c 不在队列
	gameHub.mu.Lock()
	gameHub.removeFromMatchQueueLocked(c)
	gameHub.mu.Unlock()
	if c.inMatch {
		t.Fatal("c should not be in match after cancel")
	}
}

func makeGameTestToken(t *testing.T, userID uint, username string) string {
	t.Helper()
	claims := &models.Claims{
		ID: userID, Username: username, Role: "user",
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
		},
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	s, err := tok.SignedString([]byte(config.AppConfig.JWTSecret))
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestWsGameRequiresAuthAndWorksOverSocket(t *testing.T) {
	router := setupGameTestEnv(t)

	// 无 token → 401
	req := httptest.NewRequest("GET", "/ws/game?gameId=10", nil)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, req)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("no token should 401, got %d", w.Code)
	}
	// 缺 gameId → 400
	req = httptest.NewRequest("GET", "/ws/game", nil)
	w = httptest.NewRecorder()
	router.ServeHTTP(w, req)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("missing gameId should 400, got %d", w.Code)
	}
	// 未知游戏 → 404
	req = httptest.NewRequest("GET", "/ws/game?gameId=999", nil)
	w = httptest.NewRecorder()
	router.ServeHTTP(w, req)
	if w.Code != http.StatusNotFound {
		t.Fatalf("unknown game should 404, got %d", w.Code)
	}

	// 真实 WebSocket 握手 + room.create
	gin.SetMode(gin.TestMode)
	wsRouter := gin.New()
	wsRouter.GET("/ws/game", WsGame)
	srv := httptest.NewServer(wsRouter)
	defer srv.Close()

	token := makeGameTestToken(t, 1, "alice")
	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws/game?gameId=10&token=" + token
	ws, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("dial ws: %v", err)
	}
	defer ws.Close()

	// 建连后首个事件应为 online
	_ = ws.SetReadDeadline(time.Now().Add(2 * time.Second))
	_, raw, err := ws.ReadMessage()
	if err != nil {
		t.Fatalf("read online event: %v", err)
	}
	var first map[string]interface{}
	if json.Unmarshal(raw, &first) != nil || first["type"] != "online" {
		t.Fatalf("expected online event, got %s", raw)
	}

	if err := ws.WriteMessage(websocket.TextMessage, []byte(`{"type":"room.create","id":1,"data":{"mode":"pvp"}}`)); err != nil {
		t.Fatalf("write room.create: %v", err)
	}
	roomCode := ""
	deadline := time.Now().Add(3 * time.Second)
	for roomCode == "" {
		_ = ws.SetReadDeadline(deadline)
		_, raw, err = ws.ReadMessage()
		if err != nil {
			t.Fatalf("read ack: %v", err)
		}
		var m map[string]interface{}
		if json.Unmarshal(raw, &m) != nil {
			continue
		}
		if m["type"] == "ack" {
			if m["ok"] != true || m["id"].(float64) != 1 {
				t.Fatalf("unexpected ack: %s", raw)
			}
			roomCode, _ = m["data"].(map[string]interface{})["code"].(string)
		}
	}
	if len(roomCode) != 6 {
		t.Fatalf("room code from ws = %q", roomCode)
	}

	// 无效 token 握手失败 401
	_, resp, dialErr := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(srv.URL, "http")+"/ws/game?gameId=10&token=bad", nil)
	if dialErr == nil {
		t.Fatal("bad token should fail handshake")
	}
	if resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("bad token should 401, got %v", resp)
	}
}
