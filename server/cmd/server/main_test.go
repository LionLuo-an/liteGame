package main

import (
	"lite-game-go/internal/api/handlers"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func TestNetworkAccess(t *testing.T) {
	for _, tc := range []struct {
		peer, forwarded string
		v4, v6, allow   bool
	}{
		{"192.168.1.2:42", "", false, false, true},
		{"[fd00::1]:42", "", false, false, true},
		{"[::ffff:203.0.113.2]:42", "", false, true, false},
		{"203.0.113.2:42", "127.0.0.1", false, false, false},
		{"203.0.113.2:42", "", true, false, true},
		{"[2001:db8::2]:42", "", true, false, false},
		{"[2001:db8::2]:42", "", false, true, true},
		{"127.0.0.1:42", "192.168.0.2, 203.0.113.2", false, false, false},
	} {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = tc.peer
		if tc.forwarded != "" {
			r.Header.Set("X-Forwarded-For", tc.forwarded)
		}
		w := httptest.NewRecorder()
		accessHandler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) }), tc.v4, tc.v6).ServeHTTP(w, r)
		if (w.Code == 200) != tc.allow {
			t.Errorf("%+v: %d", tc, w.Code)
		}
	}
}

func TestIPv6Setting(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	old := database.DB
	database.DB = db
	defer func() { database.DB = old }()
	if err := db.AutoMigrate(&models.Setting{}); err != nil {
		t.Fatal(err)
	}
	if publicEnabled("ipv6") {
		t.Fatal("IPv6 enabled by default")
	}
	r := gin.New()
	dir := t.TempDir()
	t.Setenv("TRIM_PKGVAR", dir)
	for _, value := range []string{"true", "false", "true"} {
		if err := os.WriteFile(filepath.Join(dir, ".install_ipv6"), []byte(value+"\n"), 0600); err != nil {
			t.Fatal(err)
		}
		if err := applyInstallAccess("ipv6"); err != nil {
			t.Fatal(err)
		}
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		handlers.GetSettings(c)
		if !strings.Contains(w.Body.String(), `"ipv6_enabled":"`+value+`"`) || publicEnabled("ipv6") != (value == "true") {
			t.Fatalf("installation setting mismatch: %s", w.Body)
		}
	}
	r.PUT("/settings", handlers.UpdateSetting)
	for _, value := range []string{"true", "false"} {
		body := strings.NewReader(`{"key":"ipv6_enabled","value":"` + value + `"}`)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("PUT", "/settings", body))
		if err := applyInstallAccess("ipv6"); err != nil {
			t.Fatal(err)
		}
		if w.Code != 200 || publicEnabled("ipv6") != (value == "true") {
			t.Fatalf("unexpected startup setting after saving %s: %s", value, w.Body)
		}
	}
}
