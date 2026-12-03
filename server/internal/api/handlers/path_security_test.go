package handlers

import (
	"os"
	"path/filepath"
	"testing"

	"lite-game-go/internal/config"
)

func TestValidateGameMountPathSecurity(t *testing.T) {
	tmpDir := t.TempDir()
	gamesDir := filepath.Join(tmpDir, "games")
	subGameDir := filepath.Join(gamesDir, "demo_game")
	if err := os.MkdirAll(subGameDir, 0755); err != nil {
		t.Fatalf("failed to create temp game dir: %v", err)
	}

	config.AppConfig = &config.Config{
		DataDir: tmpDir,
	}

	blockedInputs := []string{
		"../../../etc",
		`..\..\..\etc\passwd`,
		"..",
		".",
		"/etc",
		"/etc/passwd",
		"/proc",
		"/vol1",
		"/volume1",
		"/vol1/1000",
		"/vol1/home",
		"/",
		"C:/",
		"/vol1/@appdata/lite.game/../lite.game",
		"/vol1/@appshare/lite.game",
		tmpDir, // DataDir root itself must not be mountable
	}

	for _, in := range blockedInputs {
		if _, err := validateGameMountPath(in); err == nil {
			t.Errorf("expected path %q to be rejected, but it was allowed", in)
		}
	}

	// Valid relative game directory under DataDir/games
	if got, err := validateGameMountPath("demo_game"); err != nil || got != "demo_game" {
		t.Errorf("expected relative game dir 'demo_game' to be allowed, got (%q, %v)", got, err)
	}

	// Valid absolute path inside DataDir/games
	if _, err := validateGameMountPath(subGameDir); err != nil {
		t.Errorf("expected DataDir/games subdir %q to be allowed, got err=%v", subGameDir, err)
	}
}

