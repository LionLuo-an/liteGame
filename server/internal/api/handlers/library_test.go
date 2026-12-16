package handlers

import (
	"bytes"
	"encoding/json"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"lite-game-go/internal/config"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLibraryBatch(t *testing.T) {
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	old, conf := database.DB, config.AppConfig
	defer func() { database.DB = old; config.AppConfig = conf }()
	config.AppConfig = &config.Config{DataDir: t.TempDir()}
	t.Setenv("ACCESSIBLE_PATHS", root)
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	database.DB = db
	sqlDB, _ := db.DB()
	defer sqlDB.Close()
	if err = db.AutoMigrate(&models.Game{}, &models.Category{}, &models.GameChangeState{}); err != nil {
		t.Fatal(err)
	}
	cat := models.Category{Name: "demo"}
	if err = db.Create(&cat).Error; err != nil {
		t.Fatal(err)
	}
	for folder, file := range map[string]string{"demo": "index.html", "rom": "demo.gba", "other": "readme.txt"} {
		dir := filepath.Join(root, folder)
		if err = os.Mkdir(dir, 0700); err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(filepath.Join(dir, file), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	router := gin.New()
	router.POST("/:action", LibraryBatch)
	call := func(action string, r libraryRequest, want int) []byte {
		b, _ := json.Marshal(r)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest("POST", "/"+action, bytes.NewReader(b)))
		if w.Code != want {
			t.Fatalf("%s: %d %s", action, w.Code, w.Body.String())
		}
		return w.Body.Bytes()
	}
	call("preview", libraryRequest{Path: t.TempDir()}, 403)
	r := libraryRequest{Path: root, Category: cat.ID}
	var preview struct{ Items []candidate }
	raw := call("preview", r, 200)
	if json.Unmarshal(raw, &preview) != nil || len(preview.Items) != 2 {
		t.Fatalf("%s", raw)
	}
	r.Items = preview.Items
	call("import", r, 200)
	call("import", r, 409)
	if err = db.Model(&models.Game{}).Where("name=?", "demo").UpdateColumn("cover_path", "data:image/png;base64,AAA").Error; err != nil {
		t.Fatal(err)
	}
	var games []models.Game
	if err = db.Select(gameListColumns).Order("name").Find(&games).Error; err != nil || len(games) != 2 || !strings.HasPrefix(games[0].CoverPath, "/api/games/") {
		t.Fatalf("%v %v", err, games)
	}
}
