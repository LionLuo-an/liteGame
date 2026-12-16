package handlers

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"lite-game-go/internal/config"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"
)

type assistantTransport func(*http.Request) (*http.Response, error)

func (f assistantTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestAssistantWorkflow(t *testing.T) {
	root, e := filepath.EvalSymlinks(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	old, conf := database.DB, config.AppConfig
	defer func() { database.DB = old; config.AppConfig = conf }()
	config.AppConfig = &config.Config{JWTSecret: "test", DataDir: t.TempDir()}
	t.Setenv("ACCESSIBLE_PATHS", root)
	db, e := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if e != nil {
		t.Fatal(e)
	}
	database.DB = db
	sqlDB, _ := db.DB()
	defer sqlDB.Close()
	if e = db.AutoMigrate(&models.Game{}, &models.User{}, &models.AIChannel{}, &models.AIConversation{}, &models.AIExchange{}, &models.UserSaveBackup{}, &models.UserPreference{}); e != nil {
		t.Fatal(e)
	}
	u := models.User{Role: "admin", Username: "test"}
	if e = db.Create(&u).Error; e != nil {
		t.Fatal(e)
	}
	previous := http.DefaultTransport
	defer func() { http.DefaultTransport = previous }()
	http.DefaultTransport = assistantTransport(func(r *http.Request) (*http.Response, error) {
		if r.Header.Get("Authorization") != "Bearer fake-test" {
			t.Error("channel selection")
		}
		b, _ := json.Marshal(gin.H{"choices": []gin.H{{"message": turn{"assistant", "{\"answer\":\"suggestion\",\"before\":\"old\",\"after\":\"new\"}"}}}})
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(b))}, nil
	})
	channels["test"] = "https://test.invalid/"
	defer delete(channels, "test")
	router := gin.New()
	router.Use(func(c *gin.Context) { c.Set("userID", u.ID) }, RequireCurrentAdmin)
	router.Any("/settings", AISettings)
	router.POST("/chat", AIChat)
	router.POST("/inspect", AIInspect)
	router.POST("/apply", AIApply)
	call := func(method, action string, r any, want int) []byte {
		t.Helper()
		b, _ := json.Marshal(r)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(method, "/"+action, bytes.NewReader(b)))
		if w.Code != want {
			t.Fatalf("%s: %d %s", action, w.Code, w.Body.String())
		}
		return w.Body.Bytes()
	}
	call("PUT", "settings", gin.H{"provider": "test", "model": "test", "key": "fake-test"}, 200)
	var stored models.AIChannel
	if db.First(&stored).Error != nil || bytes.Contains(stored.Secret, []byte("fake-test")) {
		t.Fatal("configuration")
	}
	if strings.Contains(string(call("GET", "settings", nil, 200)), "Secret") {
		t.Fatal("settings response")
	}
	path := filepath.Join(root, "demo.js")
	if e = os.WriteFile(path, []byte("const old=1"), 0600); e != nil {
		t.Fatal(e)
	}
	s := scope{Kind: "file", File: "demo.js", Path: root}
	var info snapshot
	if e = json.Unmarshal(call("POST", "inspect", s, 200), &info); e != nil {
		t.Fatal(e)
	}
	s.Hash = info.Hash
	var response struct{ Proposal proposal }
	if e = json.Unmarshal(call("POST", "chat", gin.H{"messages": []turn{{"user", "edit"}}, "scope": s}, 200), &response); e != nil {
		t.Fatal(e)
	}
	apply := gin.H{"scope": s, "proposal": response.Proposal}
	call("POST", "apply", apply, 200)
	call("POST", "apply", apply, 409)
	if b, e := os.ReadFile(path); e != nil || string(b) != "const new=1" {
		t.Fatal("patch")
	}
	call("POST", "inspect", scope{Kind: "saves"}, 200)
	call("POST", "inspect", scope{Kind: "games"}, 200)
	z, e := os.Create(filepath.Join(root, "demo.zip"))
	if e != nil {
		t.Fatal(e)
	}
	zw := zip.NewWriter(z)
	zw.Create("index.html")
	zw.Close()
	z.Close()
	if !bytes.Contains(call("POST", "inspect", scope{Kind: "archive", Path: root, File: "demo.zip"}, 200), []byte("index.html")) {
		t.Fatal("index missing")
	}
	if e = os.Mkdir(filepath.Join(root, "old"), 0700); e != nil {
		t.Fatal(e)
	}
	dir := scope{Kind: "directory", Path: root}
	json.Unmarshal(call("POST", "inspect", dir, 200), &info)
	dir.Hash = info.Hash
	call("POST", "apply", gin.H{"scope": dir, "proposal": proposal{From: "old", To: "new"}}, 200)
	if _, e = os.Stat(filepath.Join(root, "new")); e != nil {
		t.Fatal(e)
	}
	db.Model(&u).Update("role", "user")
	call("GET", "settings", nil, 403)
}
