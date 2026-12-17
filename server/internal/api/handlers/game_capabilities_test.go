package handlers

import (
	"os"
	"path/filepath"
	"testing"

	"lite-game-go/internal/database"
	"lite-game-go/internal/models"
)

func TestGameCapabilitiesManifestAndFallback(t *testing.T) {
	router := setupGameTestEnv(t)

	// 无 manifest：默认 standalone，所有 features=false；server 能力仍完整
	code, body := gameTestDo(t, router, 1, "GET", "/api/game/20/capabilities", nil)
	if code != 200 {
		t.Fatalf("capabilities without manifest: %d %v", code, body)
	}
	d := mustGameData(t, body)
	declared := d["declared"].(map[string]interface{})
	if declared["mode"] != "standalone" {
		t.Fatalf("default mode should be standalone, got %v", declared)
	}
	df := declared["features"].(map[string]interface{})
	for _, key := range []string{"netplay", "online", "rank", "save"} {
		if df[key] != false {
			t.Fatalf("default feature %s should be false, got %v", key, df)
		}
	}
	eff := d["effective"].(map[string]interface{})
	if eff["mode"] != "standalone" {
		t.Fatalf("effective mode should be standalone, got %v", eff)
	}
	server := d["server"].(map[string]interface{})
	if server["wsGame"] != true || server["save"] != true || server["rank"] != true || server["netplay"] != true {
		t.Fatalf("server capabilities should be all true, got %v", server)
	}

	// 游戏 10 加 hybrid 清单
	dir := t.TempDir()
	manifest := `{"mode":"hybrid","features":{"netplay":true,"online":true,"rank":true,"save":true}}`
	if err := os.WriteFile(filepath.Join(dir, "litegame.json"), []byte(manifest), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := database.DB.Model(&models.Game{}).Where("id = ?", 10).Update("mount_path", dir).Error; err != nil {
		t.Fatal(err)
	}
	code, body = gameTestDo(t, router, 1, "GET", "/api/game/10/capabilities", nil)
	if code != 200 {
		t.Fatalf("capabilities with manifest: %d %v", code, body)
	}
	eff = mustGameData(t, body)["effective"].(map[string]interface{})
	if eff["mode"] != "hybrid" {
		t.Fatalf("effective mode should be hybrid, got %v", eff)
	}
	ef := eff["features"].(map[string]interface{})
	if ef["netplay"] != true || ef["save"] != true || ef["rank"] != true || ef["online"] != true {
		t.Fatalf("effective features should all be true, got %v", ef)
	}

	// 非法 manifest → 安全降级 standalone
	dir2 := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir2, "litegame.json"), []byte("{not-json"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := database.DB.Model(&models.Game{}).Where("id = ?", 20).Update("mount_path", dir2).Error; err != nil {
		t.Fatal(err)
	}
	code, body = gameTestDo(t, router, 1, "GET", "/api/game/20/capabilities", nil)
	if code != 200 {
		t.Fatalf("capabilities invalid manifest: %d %v", code, body)
	}
	eff = mustGameData(t, body)["effective"].(map[string]interface{})
	if eff["mode"] != "standalone" {
		t.Fatalf("invalid manifest should fallback standalone, got %v", eff)
	}

	// mode=online 但 netplay=false → effective standalone（强制降级）
	dir3 := t.TempDir()
	manifest3 := `{"mode":"online","features":{"netplay":false,"online":true,"rank":true,"save":true}}`
	if err := os.WriteFile(filepath.Join(dir3, "litegame.json"), []byte(manifest3), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := database.DB.Model(&models.Game{}).Where("id = ?", 10).Update("mount_path", dir3).Error; err != nil {
		t.Fatal(err)
	}
	code, body = gameTestDo(t, router, 1, "GET", "/api/game/10/capabilities", nil)
	if code != 200 {
		t.Fatalf("capabilities netplay=false: %d %v", code, body)
	}
	eff = mustGameData(t, body)["effective"].(map[string]interface{})
	if eff["mode"] != "standalone" {
		t.Fatalf("netplay=false should be effective standalone, got %v", eff)
	}

	// 未知游戏 404
	code, _ = gameTestDo(t, router, 1, "GET", "/api/game/999/capabilities", nil)
	if code != 404 {
		t.Fatalf("unknown game capabilities should 404, got %d", code)
	}
}
