package database

import (
	"path/filepath"
	"testing"

	"lite-game-go/internal/config"
	"lite-game-go/internal/models"
)

func TestInitCreatesGameTablesAndIndex(t *testing.T) {
	oldDB, oldCfg := DB, config.AppConfig
	dir := t.TempDir()
	config.AppConfig = &config.Config{
		DBPath: filepath.Join(dir, "litegame.sqlite"), DataDir: dir, PkgVarDir: dir,
		AdminUser: "admin", AdminPass: "admin123", JWTSecret: "test-secret",
	}
	t.Cleanup(func() {
		if DB != nil {
			if sqlDB, err := DB.DB(); err == nil {
				_ = sqlDB.Close()
			}
		}
		DB = oldDB
		config.AppConfig = oldCfg
	})

	Init()
	if DB == nil {
		t.Fatal("DB not initialized")
	}
	for _, table := range models.SocialTables() {
		if !DB.Migrator().HasTable(table) {
			t.Fatalf("missing social table %T", table)
		}
	}
	if !DB.Migrator().HasTable(&models.GameOutcome{}) || !DB.Migrator().HasIndex(&models.GameOutcome{}, "idx_outcome_owner") {
		t.Fatal("game outcome table or owner index missing")
	}
	if !DB.Migrator().HasTable(&models.GameScore{}) {
		t.Fatal("game_scores table missing after Init")
	}
	if !DB.Migrator().HasTable(&models.GameSave{}) {
		t.Fatal("game_saves table missing after Init")
	}

	var indexes []struct {
		Name string
	}
	if err := DB.Raw("PRAGMA index_list('game_scores')").Scan(&indexes).Error; err != nil {
		t.Fatalf("read index list: %v", err)
	}
	found := false
	for _, idx := range indexes {
		if idx.Name == "idx_game_scores_rank" {
			found = true
		}
	}
	if !found {
		t.Fatalf("idx_game_scores_rank missing: %+v", indexes)
	}
}
