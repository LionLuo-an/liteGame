package handlers

import (
	"encoding/json"
	"lite-game-go/internal/database"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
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
	gameHub.relayBattleLocked(a, json.RawMessage(`{"frame":1}`), nil)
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
	_, e1, _ := gameHub.matchJoinLocked(x, "pvp", 0)
	gameHub.mu.Unlock()
	if e1 != "" {
		t.Fatalf("x match join: %s", e1)
	}
	gameHub.mu.Lock()
	_, e2, _ := gameHub.matchJoinLocked(a, "pvp", 0)
	gameHub.mu.Unlock()
	gameHub.mu.Lock()
	_, e3, _ := gameHub.matchJoinLocked(b, "pvp", 0)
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
	_, e4, _ := gameHub.matchJoinLocked(c, "pvp", 0)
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

func TestGameWSBattleDirectedSend(t *testing.T) {
	setupGameTestEnv(t)
	a := newTestGameConn(10, 1, "Alice") // 房主
	b := newTestGameConn(10, 2, "Bob")
	c := newTestGameConn(10, 3, "Carol")
	for _, conn := range []*gameConn{a, b, c} {
		gameHub.addConn(conn)
	}
	for _, conn := range []*gameConn{a, b, c} {
		drainTestMessages(conn)
	}

	// a 建 3 人房，b/c 加入
	gameHub.mu.Lock()
	created, ec, em := gameHub.createRoomLocked(a, gameCreateRoomReq{Mode: "doudizhu", MaxPlayers: 3})
	gameHub.mu.Unlock()
	if ec != "" {
		t.Fatalf("createRoom: %s %s", ec, em)
	}
	code := created["code"].(string)
	for _, conn := range []*gameConn{b, c} {
		gameHub.mu.Lock()
		_, ec, em = gameHub.joinRoomLocked(conn, gameJoinRoomReq{Code: code})
		gameHub.mu.Unlock()
		if ec != "" {
			t.Fatalf("joinRoom: %s %s", ec, em)
		}
	}
	drainTestMessages(a)
	drainTestMessages(b)
	drainTestMessages(c)

	// 定向发牌：房主只发给 b，c 不该收到，发送者自己也收不到
	gameHub.mu.RLock()
	gameHub.relayBattleLocked(a, json.RawMessage(`{"m":"deal","cards":[1,2,3]}`), []uint{2})
	gameHub.mu.RUnlock()
	bm := drainTestMessages(b)
	if len(bm) != 1 || bm[0]["type"] != "battle" {
		t.Fatalf("directed battle to b failed: %v", bm)
	}
	bd := bm[0]["data"].(map[string]interface{})
	if bd["from"].(float64) != 1 {
		t.Fatalf("directed battle from wrong: %v", bd)
	}
	if payload := bd["payload"].(map[string]interface{}); payload["m"] != "deal" {
		t.Fatalf("directed payload wrong: %v", bd)
	}
	if msgs := drainTestMessages(c); len(msgs) != 0 {
		t.Fatalf("c must not receive directed battle: %v", msgs)
	}
	if msgs := drainTestMessages(a); len(msgs) != 0 {
		t.Fatalf("sender must not receive own battle: %v", msgs)
	}

	// to 含非房内成员 + 重复 + 发送者本人 → 只投递合法目标一次
	gameHub.mu.RLock()
	gameHub.relayBattleLocked(a, json.RawMessage(`{"m":"play"}`), []uint{2, 2, 999, 1})
	gameHub.mu.RUnlock()
	if msgs := drainTestMessages(b); len(msgs) != 1 {
		t.Fatalf("dedup/ignore invalid targets failed, want 1, got %v", msgs)
	}
	if msgs := drainTestMessages(c); len(msgs) != 0 {
		t.Fatalf("c should still get nothing: %v", msgs)
	}

	// to 为空 → 广播给房内其他所有人（旧行为）
	gameHub.mu.RLock()
	gameHub.relayBattleLocked(a, json.RawMessage(`{"m":"broadcast"}`), nil)
	gameHub.mu.RUnlock()
	if msgs := drainTestMessages(b); len(msgs) != 1 {
		t.Fatalf("broadcast to b failed: %v", msgs)
	}
	if msgs := drainTestMessages(c); len(msgs) != 1 {
		t.Fatalf("broadcast to c failed: %v", msgs)
	}
	if msgs := drainTestMessages(a); len(msgs) != 0 {
		t.Fatalf("broadcast should exclude sender: %v", msgs)
	}
}

func TestGameWSMatchmakingThreePlayers(t *testing.T) {
	setupGameTestEnv(t)
	a := newTestGameConn(10, 1, "Alice")
	b := newTestGameConn(10, 2, "Bob")
	c := newTestGameConn(10, 3, "Carol")
	x := newTestGameConn(10, 4, "Dave")
	for _, conn := range []*gameConn{a, b, c, x} {
		gameHub.addConn(conn)
		drainTestMessages(conn)
	}

	// 3 人局：前两人入队不成房
	gameHub.mu.Lock()
	_, e1, _ := gameHub.matchJoinLocked(a, "doudizhu", 3)
	gameHub.mu.Unlock()
	if e1 != "" {
		t.Fatalf("a join: %s", e1)
	}
	gameHub.mu.Lock()
	_, e2, _ := gameHub.matchJoinLocked(b, "doudizhu", 3)
	gameHub.mu.Unlock()
	if e2 != "" {
		t.Fatalf("b join: %s", e2)
	}
	if len(gameHub.rooms[10]) != 0 {
		t.Fatalf("2 of 3 should not form a room yet")
	}
	if msgs := drainTestMessages(a); hasTestMsgType(msgs, "matched") {
		t.Fatalf("a should not be matched yet: %v", msgs)
	}

	// 第 3 人入队 → 成房，3 人拿到 matched，第 4 人仍排队
	gameHub.mu.Lock()
	_, e3, _ := gameHub.matchJoinLocked(c, "doudizhu", 3)
	gameHub.mu.Unlock()
	if e3 != "" {
		t.Fatalf("c join: %s", e3)
	}
	rooms := gameHub.rooms[10]
	if len(rooms) != 1 {
		t.Fatalf("should form 1 room, got %d", len(rooms))
	}
	var room *gameRoom
	for _, r := range rooms {
		room = r
	}
	if room.MaxPlayers != 3 || len(room.Players) != 3 {
		t.Fatalf("room should be 3 players: max=%d actual=%d", room.MaxPlayers, len(room.Players))
	}
	for _, conn := range []*gameConn{a, b, c} {
		if msgs := drainTestMessages(conn); !hasTestMsgType(msgs, "matched") {
			t.Fatalf("player %d should get matched: %v", conn.userID, msgs)
		}
		if conn.roomCode != room.Code {
			t.Fatalf("player %d roomCode wrong: %q", conn.userID, conn.roomCode)
		}
	}

	// 第 4 人入队：3 人队列空，不应被拉进已有房间
	gameHub.mu.Lock()
	_, e4, _ := gameHub.matchJoinLocked(x, "doudizhu", 3)
	gameHub.mu.Unlock()
	if e4 != "" || x.roomCode != "" {
		t.Fatalf("d should stay queued; err=%s room=%q", e4, x.roomCode)
	}
	if msgs := drainTestMessages(x); hasTestMsgType(msgs, "matched") {
		t.Fatalf("d should not be matched: %v", msgs)
	}

	// 2 人局默认键独立于 3 人键：新玩家按 2 人入队应正常 2 人成房
	y := newTestGameConn(10, 5, "Eve")
	gameHub.addConn(y)
	drainTestMessages(y)
	gameHub.mu.Lock()
	_, e5, _ := gameHub.matchJoinLocked(y, "doudizhu", 0)
	gameHub.mu.Unlock()
	if e5 != "" {
		t.Fatalf("y join: %s", e5)
	}
	gameHub.mu.Lock()
	_, e6, _ := gameHub.matchJoinLocked(x, "doudizhu", 3)
	gameHub.mu.Unlock()
	if e6 != "" {
		t.Fatalf("d rejoin: %s", e6)
	}
	gameHub.mu.RLock()
	q2 := gameHub.matchQueues[10][matchQueueKey("doudizhu", 2)]
	q3 := gameHub.matchQueues[10][matchQueueKey("doudizhu", 3)]
	gameHub.mu.RUnlock()
	if len(q2) != 1 || len(q3) != 1 {
		t.Fatalf("2p and 3p queues should be separate: q2=%d q3=%d", len(q2), len(q3))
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

	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "litegame.json"), []byte(`{"mode":"hybrid","features":{"netplay":true}}`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := database.DB.Model(&models.Game{}).Where("id = ?", 10).Update("mount_path", dir).Error; err != nil {
		t.Fatal(err)
	}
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
	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http") + "/ws/game?gameId=10"
	ws, _, err := websocket.DefaultDialer.Dial(wsURL, http.Header{"Authorization": {"Bearer " + token}})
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
