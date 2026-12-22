package handlers

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"lite-game-go/internal/database"
	"lite-game-go/internal/models"

	"github.com/gin-gonic/gin"
)

// gameDeclaredFeatures 游戏在 litegame.json 里声明的能力。
// 没有声明时一律视为 false，由 SDK 自动按单机模式运行。
type gameDeclaredFeatures struct {
	Netplay bool `json:"netplay"`
	Online  bool `json:"online"`
	Rank    bool `json:"rank"`
	Save    bool `json:"save"`
}

type gameManifest struct {
	Mode     string                `json:"mode"`
	Features *gameDeclaredFeatures `json:"features"`
}

const gameManifestMaxBytes = 8192

type gameManifestCacheEntry struct {
	modTime time.Time
	size    int64
	value   gameManifest
}

type gameManifestCacheStore struct {
	sync.RWMutex
	entries map[string]gameManifestCacheEntry
}

var gameManifestCache = gameManifestCacheStore{entries: make(map[string]gameManifestCacheEntry)}

// loadGameManifest 读取游戏根目录的 litegame.json。
// 文件缺失、非目录、超限、JSON 非法或 mode 非法时返回安全的 standalone 默认值。
func loadGameManifest(mountPath string) gameManifest {
	fallback := gameManifest{Mode: "standalone", Features: &gameDeclaredFeatures{}}
	root := resolveGamePath(strings.TrimSpace(mountPath))
	if root == "" {
		return fallback
	}
	info, err := os.Stat(root)
	if err != nil || !info.IsDir() {
		return fallback
	}
	manifestPath := filepath.Join(root, "litegame.json")
	manifestInfo, statErr := os.Stat(manifestPath)
	if statErr == nil {
		gameManifestCache.RLock()
		cached, ok := gameManifestCache.entries[root]
		gameManifestCache.RUnlock()
		if ok && cached.modTime.Equal(manifestInfo.ModTime()) && cached.size == manifestInfo.Size() {
			return cached.value
		}
	}
	raw, err := os.ReadFile(manifestPath)
	if err != nil {
		return fallback
	}
	if len(raw) > gameManifestMaxBytes {
		log.Printf("[GameAPI] litegame.json too large for game mount %q", mountPath)
		gameManifestCache.Store(root, manifestInfo, fallback)
		return fallback
	}
	var parsed gameManifest
	if err := json.Unmarshal(raw, &parsed); err != nil {
		log.Printf("[GameAPI] invalid litegame.json for game mount %q: %v", mountPath, err)
		gameManifestCache.Store(root, manifestInfo, fallback)
		return fallback
	}
	features := gameDeclaredFeatures{}
	if parsed.Features != nil {
		features = *parsed.Features
	}
	mode := strings.ToLower(strings.TrimSpace(parsed.Mode))
	if mode == "" {
		if features.Netplay {
			mode = "hybrid"
		} else {
			mode = "standalone"
		}
	}
	switch mode {
	case "standalone", "online", "hybrid":
	default:
		log.Printf("[GameAPI] unsupported mode %q in litegame.json for game mount %q", mode, mountPath)
		gameManifestCache.Store(root, manifestInfo, fallback)
		return fallback
	}
	result := gameManifest{Mode: mode, Features: &features}
	gameManifestCache.Store(root, manifestInfo, result)
	return result
}

func (c *gameManifestCacheStore) Store(root string, info os.FileInfo, value gameManifest) {
	if info == nil {
		return
	}
	c.Lock()
	c.entries[root] = gameManifestCacheEntry{modTime: info.ModTime(), size: info.Size(), value: value}
	c.Unlock()
}

// GetGameCapabilities GET /api/game/:id/capabilities
// 返回三层能力：declared（游戏清单声明）、server（当前后端能力）、effective（合并后的实际可用能力）。
// 旧版后端没有本路由会返回 404，SDK 收到后同样降级为单机模式。
func GetGameCapabilities(c *gin.Context) {
	gameID, ok := parseGameIDParam(c)
	if !ok {
		return
	}
	var game models.Game
	if err := database.DB.Select("id, mount_path").First(&game, gameID).Error; err != nil {
		gameAPIError(c, http.StatusNotFound, "GAME_NOT_FOUND", "game not found")
		return
	}
	manifest := loadGameManifest(game.MountPath)
	if manifest.Features == nil {
		manifest.Features = &gameDeclaredFeatures{}
	}

	serverCaps := struct {
		Community       bool `json:"community"`
		Interactions    bool `json:"interactions"`
		Daily           bool `json:"daily"`
		World           bool `json:"world"`
		ProtocolVersion int  `json:"protocolVersion"`
		Account         bool `json:"account"`
		Save            bool `json:"save"`
		Rank            bool `json:"rank"`
		Online          bool `json:"online"`
		Netplay         bool `json:"netplay"`
		WsGame          bool `json:"wsGame"`
	}{
		Community: true, Interactions: true, Daily: true, World: true,
		ProtocolVersion: 1,
		Account:         true,
		Save:            true,
		Rank:            true,
		Online:          true,
		Netplay:         true,
		WsGame:          true,
	}

	// effective = declared ∩ server：后端实际具备的能力才对游戏开放。
	effectiveMode := "standalone"
	effective := gameDeclaredFeatures{}
	if manifest.Mode != "standalone" {
		effective = gameDeclaredFeatures{
			Netplay: manifest.Features.Netplay && serverCaps.Netplay && serverCaps.WsGame,
			Online:  manifest.Features.Online && serverCaps.Online,
			Rank:    manifest.Features.Rank && serverCaps.Rank,
			Save:    manifest.Features.Save && serverCaps.Save,
		}
		if effective.Netplay {
			effectiveMode = manifest.Mode
		}
	}

	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
		"gameId":    gameID,
		"declared":  gin.H{"mode": manifest.Mode, "features": manifest.Features},
		"server":    serverCaps,
		"effective": gin.H{"mode": effectiveMode, "features": effective},
	}})
}
