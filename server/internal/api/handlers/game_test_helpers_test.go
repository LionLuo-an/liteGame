package handlers

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"

	"lite-game-go/internal/config"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"
)

// setupGameTestEnv 初始化内存数据库与仅包含新接口的路由；不改动任何现有全局状态（结束后恢复）。
func setupGameTestEnv(t *testing.T) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)

	oldDB, oldCfg := database.DB, config.AppConfig
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open memory db: %v", err)
	}
	database.DB = db
	config.AppConfig = &config.Config{JWTSecret: "test-secret", AuthCookieName: "litegame_auth_token"}

	if err := db.AutoMigrate(
		&models.User{}, &models.Game{}, &models.GameChangeState{},
		&models.GameOutcome{}, &models.GameScore{}, &models.GameSave{},
	); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	if err := db.AutoMigrate(models.SocialTables()...); err != nil {
		t.Fatal(err)
	}
	for _, u := range []models.User{
		{ID: 1, Username: "alice", Nickname: "Alice", Password: "x"},
		{ID: 2, Username: "bob", Nickname: "Bob", Password: "x"},
		{ID: 3, Username: "carol", Nickname: "", Password: "x"},
	} {
		if err := db.Create(&u).Error; err != nil {
			t.Fatalf("create user: %v", err)
		}
	}
	for _, g := range []models.Game{
		{ID: 10, Name: "GameA", GameType: "H5"},
		{ID: 20, Name: "GameB", GameType: "H5"},
	} {
		if err := db.Create(&g).Error; err != nil {
			t.Fatalf("create game: %v", err)
		}
	}

	resetScoreThrottleForTest()
	resetGameHubForTest()
	sqlDB, _ := db.DB()

	router := gin.New()
	router.Use(func(c *gin.Context) {
		if raw := c.GetHeader("X-Test-User"); raw != "" {
			if n, err := strconv.Atoi(raw); err == nil && n > 0 {
				c.Set("userID", uint(n))
				c.Set("user", &models.Claims{ID: uint(n)})
			}
		}
	})
	RegisterGameSocial(router.Group("/api"))
	router.POST("/api/game/:id/score", SubmitGameScore)
	router.GET("/api/game/:id/rank", GetGameRank)
	router.GET("/api/game/:id/online", GetGameOnline)
	router.GET("/api/game/:id/save", GetGameSave)
	router.PUT("/api/game/:id/save", PutGameSave)
	router.GET("/api/game/:id/capabilities", GetGameCapabilities)
	router.GET("/ws/game", WsGame)

	t.Cleanup(func() {
		database.DB = oldDB
		config.AppConfig = oldCfg
		resetGameHubForTest()
		resetScoreThrottleForTest()
		_ = sqlDB.Close()
	})
	return router
}

func gameTestDo(t *testing.T, router *gin.Engine, userID int, method, path string, body interface{}) (int, map[string]interface{}) {
	t.Helper()
	var payload []byte
	if body != nil {
		var err error
		payload, err = json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal body: %v", err)
		}
	}
	req := httptest.NewRequest(method, path, bytes.NewReader(payload))
	req.Header.Set("Content-Type", "application/json")
	if userID > 0 {
		req.Header.Set("X-Test-User", strconv.Itoa(userID))
	}
	w := httptest.NewRecorder()
	router.ServeHTTP(w, req)
	var out map[string]interface{}
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	return w.Code, out
}

func resetScoreThrottleForTest() {
	gameScoreThrottle.mu.Lock()
	gameScoreThrottle.last = make(map[string]int64)
	gameScoreThrottle.mu.Unlock()
}

func resetGameHubForTest() {
	gameHub.mu.Lock()
	gameHub.connsByGame = make(map[uint]map[*gameConn]struct{})
	gameHub.rooms = make(map[uint]map[string]*gameRoom)
	gameHub.matchQueues = make(map[uint]map[string][]*gameConn)
	gameHub.mu.Unlock()
}

func newTestGameConn(gameID, userID uint, nickname string) *gameConn {
	return &gameConn{
		gameID: gameID, userID: userID, nickname: nickname,
		connectedAt: time.Now().UnixMilli(),
		send:        make(chan []byte, 256),
		done:        make(chan struct{}),
	}
}

func drainTestMessages(c *gameConn) []map[string]interface{} {
	var out []map[string]interface{}
	for {
		select {
		case raw := <-c.send:
			var m map[string]interface{}
			if json.Unmarshal(raw, &m) == nil {
				out = append(out, m)
			}
		default:
			return out
		}
	}
}

func hasTestMsgType(msgs []map[string]interface{}, typ string) bool {
	for _, m := range msgs {
		if m["type"] == typ {
			return true
		}
	}
	return false
}
