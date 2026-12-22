package handlers

import (
	"context"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"lite-game-go/internal/database"
	"lite-game-go/internal/models"
)

func TestGameWSSDK(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil || exec.Command(node, "-e", "process.exit(typeof WebSocket==='function'?0:1)").Run() != nil {
		t.Skip("requires Node with WebSocket")
	}
	router := setupGameTestEnv(t)
	router.POST("/api/game/:id/ws-ticket", IssueGameWSTicket)
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "litegame.json"), []byte(`{"mode":"hybrid","features":{"netplay":true}}`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := database.DB.Model(&models.Game{}).Where("id = ?", 10).Update("mount_path", dir).Error; err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(router)
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, node, "testdata/sdk.mjs", srv.URL)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
}
