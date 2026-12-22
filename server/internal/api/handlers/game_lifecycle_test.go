package handlers

import (
	"archive/zip"
	"bytes"
	"mime/multipart"
	"net/http/httptest"
	"os"
	"path/filepath"

	"testing"

	"github.com/gin-gonic/gin"
	"lite-game-go/internal/config"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"
)

func lifecycleRouter(t *testing.T) *gin.Engine {
	r := setupGameTestEnv(t)
	config.AppConfig.DataDir = t.TempDir()
	if err := database.DB.AutoMigrate(&models.UserPreference{}, &models.GameArchive{}, &models.SubGameStat{}, &models.UserCloudGameSave{}); err != nil {
		t.Fatal(err)
	}
	r.DELETE("/games/:id", DeleteGame)
	r.POST("/games/:id/package", ReplaceGamePackage)
	r.GET("/data", ScanGameData)
	r.POST("/data/:id", PurgeGameData)
	return r
}
func TestGameLifecycle(t *testing.T) {
	r := lifecycleRouter(t)
	db := database.DB
	for _, id := range []uint{10, 20, 99} {
		for _, v := range []any{&models.GameScore{GameID: id, UserID: 1}, &models.UserCloudGameSave{GameID: id, UserID: 1, DataJSON: "{}"}, &models.GameProfile{GameID: id, UserID: 1}} {
			if err := db.Create(v).Error; err != nil {
				t.Fatal(err)
			}
		}
	}
	ext := t.TempDir()
	if err := db.Model(&models.Game{}).Where("id=10").Update("mount_path", ext).Error; err != nil {
		t.Fatal(err)
	}
	upload := func(entry, query string, want int) {
		t.Helper()
		var buf bytes.Buffer
		w := multipart.NewWriter(&buf)
		part, err := w.CreateFormFile("file", "update.zip")
		if err != nil {
			t.Fatal(err)
		}
		z := zip.NewWriter(part)
		f, err := z.Create(entry)
		if err != nil {
			t.Fatal(err)
		}
		f.Write([]byte("test"))
		if entry == "game_files/index.html" {
			config, _ := z.Create("config.json")
			config.Write([]byte(`{"name":"New","game_type":"H5"}`))
			manifest, _ := z.Create("game_files/litegame.json")
			manifest.Write([]byte(`{"mode":"hybrid","features":{"netplay":true}}`))
		}
		z.Close()
		w.Close()
		req := httptest.NewRequest("POST", "/games/10/package"+query, &buf)
		req.Header.Set("Content-Type", w.FormDataContentType())
		out := httptest.NewRecorder()
		r.ServeHTTP(out, req)
		if out.Code != want {
			t.Fatalf("%d %s", out.Code, out.Body.String())
		}
	}
	upload("no-entry.js", "", 400)
	var g models.Game
	if db.First(&g, 10).Error != nil || g.MountPath != ext {
		t.Fatal("invalid update replaced mount")
	}
	upload("game_files/index.html", "", 200)
	if db.First(&g, 10).Error != nil || g.MountPath == ext || g.Name != "GameA" {
		t.Fatal(g)
	}
	if _, err := os.Stat(ext); err != nil {
		t.Fatal(err)
	}
	old := resolveGamePath(g.MountPath)
	if !supportsGameNetplay(g.MountPath) {
		t.Fatal("manifest not detected")
	}
	if err := db.Model(&g).Update("game_type", "H5_WEB").Error; err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(old, "obsolete.js"), []byte("old"), 0644); err != nil {
		t.Fatal(err)
	}
	upload("game_files/index.html", "", 200)
	if _, err := os.Stat(old); !os.IsNotExist(err) {
		t.Fatal("obsolete version retained", err)
	}
	if db.First(&g, 10).Error != nil || !supportsGameNetplay(g.MountPath) || g.GameType != "H5_WEB" {
		t.Fatal("lost netplay or type")
	}
	if err := db.Model(&g).Update("game_type", "H5").Error; err != nil {
		t.Fatal(err)
	}
	client := newTestGameConn(10, 1, "Alice")
	gameHub.addConn(client)
	ticket, _, _ := issueGameWSTicket(1, 10)
	check := func(method, path string, body any, want int) {
		t.Helper()
		got, out := gameTestDo(t, r, 1, method, path, body)
		if got != want {
			t.Fatalf("%s %d %v", path, got, out)
		}
	}
	check("DELETE", "/games/10", nil, 200)
	if !client.isDone() {
		t.Fatal("socket retained")
	}
	if _, ok := consumeGameWSTicket(ticket, 10); ok {
		t.Fatal("ticket retained")
	}
	rows, err := scanGameData(db)
	if err != nil || rows[10] == nil || rows[10].Total != 3 || rows[10].Name != "GameA" || rows[99] == nil || rows[20] != nil {
		t.Fatal(rows, err)
	}
	check("GET", "/data", nil, 200)
	check("POST", "/data/20", gin.H{"confirm": 20, "total": 3}, 409)
	check("POST", "/data/99", gin.H{"confirm": 99, "total": 4}, 409)
	check("POST", "/data/99", gin.H{"confirm": 99, "total": 3}, 200)
	upload("index.html", "?restore=true", 200)
	if db.First(&g, 10).Error != nil || db.Where("game_id=10").First(&models.GameProfile{}).Error != nil {
		t.Fatal("restore failed")
	}
	check("DELETE", "/games/10?purge=true", nil, 200)
	upload("index.html", "?restore=true", 409)
	rows, err = scanGameData(db)
	if err != nil || len(rows) != 0 {
		t.Fatal(rows, err)
	}
	if db.Where("game_id=20").First(&models.GameProfile{}).Error != nil {
		t.Fatal("other game affected")
	}
}
func TestGamePurgeRollback(t *testing.T) {
	r := lifecycleRouter(t)
	db := database.DB
	if err := db.Create(&models.GameProfile{GameID: 10, UserID: 1}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("CREATE TRIGGER fail_delete BEFORE DELETE ON games BEGIN SELECT RAISE(ABORT,'test'); END").Error; err != nil {
		t.Fatal(err)
	}
	code, _ := gameTestDo(t, r, 1, "DELETE", "/games/10?purge=true", nil)
	if code != 500 || !gameExists(10) || db.Where("game_id=10").First(&models.GameProfile{}).Error != nil {
		t.Fatal("rollback failed", code)
	}
}

func TestPurgeLegacyKeys(t *testing.T) {
	r := lifecycleRouter(t)
	pref := models.UserPreference{UserID: 1, Key: legacyCloudSaveKey, Value: `{"__lg_g99_land":"old","__lg_g10_land":"live","coins":100,"litegame_h5_key_map":{"coins":"99"},"keep":9007199254740993}`}
	if err := database.DB.Create(&pref).Error; err != nil {
		t.Fatal(err)
	}
	code, body := gameTestDo(t, r, 1, "POST", "/data/99", gin.H{"confirm": 99, "total": 2})
	if code != 200 {
		t.Fatal(code, body)
	}
	var got models.UserPreference
	if err := database.DB.First(&got).Error; err != nil || got.Value != `{"__lg_g10_land":"live","keep":9007199254740993,"litegame_h5_key_map":{}}` {
		t.Fatal(got.Value, err)
	}
}
