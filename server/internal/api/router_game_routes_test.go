package api

import (
	"testing"

	"lite-game-go/internal/config"

	"github.com/gin-gonic/gin"
)

func TestGameRoutesRegistered(t *testing.T) {
	oldCfg := config.AppConfig
	config.AppConfig = &config.Config{DataDir: t.TempDir()}
	t.Cleanup(func() { config.AppConfig = oldCfg })

	gin.SetMode(gin.TestMode)
	r := gin.New()
	SetupRouter(r)

	want := map[string]bool{
		"POST /api/game/:id/score":       true,
		"GET /api/game/:id/rank":         true,
		"GET /api/game/:id/online":       true,
		"GET /api/game/:id/save":         true,
		"PUT /api/game/:id/save":         true,
		"GET /api/game/:id/capabilities": true,
		"GET /ws/game":                   true,
		// 现有路由保持不动
		"GET /ws/netplay":               true,
		"GET /ws/chat":                  true,
		"GET /api/user/save":            true,
		"POST /api/user/save":           true,
		"GET /api/leaderboard/playtime": true,
		"GET /api/leaderboard/hotgames": true,
		"GET /api/netplay/rooms":        true,
	}
	for _, ri := range r.Routes() {
		delete(want, ri.Method+" "+ri.Path)
	}
	if len(want) != 0 {
		t.Fatalf("missing routes: %v", want)
	}
}
