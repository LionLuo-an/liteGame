package main

import (
	"log"
	"mime"
	"os"
	"path/filepath"
	"strings"
	"time"

	"lite-game-go/internal/api"
	"lite-game-go/internal/config"
	"lite-game-go/internal/database"

	"github.com/gin-gonic/gin"
)

// 日志瘦身保护机制，防止 info.log 撑爆硬盘
func checkAndCleanLog() {
	logFile := "info.log"
	if pkgVar := os.Getenv("TRIM_PKGVAR"); pkgVar != "" {
		logFile = filepath.Join(pkgVar, "info.log")
	}

	info, err := os.Stat(logFile)
	if err != nil {
		return
	}

	const maxSize = 10 * 1024 * 1024

	if info.Size() > maxSize {
		err = os.Truncate(logFile, 0)
		if err != nil {
			log.Printf("[⚠️ WARN] 尝试清理 %s 失败: %v\n", logFile, err)
		} else {
			log.Printf("[✅ OK] %s 文件体积过大 (超过10MB)，已自动清空重置！\n", logFile)
		}
	}
}

func startLogCleanupTicker() {
	go func() {
		// 每 2 小时自动检查并清理一次日志
		ticker := time.NewTicker(4 * time.Hour)
		defer ticker.Stop()
		for range ticker.C {
			checkAndCleanLog()
		}
	}()
}

func main() {
	checkAndCleanLog()
	startLogCleanupTicker()

	// 确保 WASM 与模拟器静态资源在 Docker / Alpine 等极简环境下的 MIME 类型正确
	mime.AddExtensionType(".wasm", "application/wasm")
	mime.AddExtensionType(".data", "application/octet-stream")
	mime.AddExtensionType(".nes", "application/octet-stream")
	mime.AddExtensionType(".gba", "application/octet-stream")
	mime.AddExtensionType(".sfc", "application/octet-stream")
	mime.AddExtensionType(".smc", "application/octet-stream")
	mime.AddExtensionType(".gb", "application/octet-stream")
	mime.AddExtensionType(".gbc", "application/octet-stream")
	mime.AddExtensionType(".md", "application/octet-stream")
	mime.AddExtensionType(".bin", "application/octet-stream")
	mime.AddExtensionType(".iso", "application/octet-stream")
	mime.AddExtensionType(".cue", "text/plain")
	mime.AddExtensionType(".json", "application/json")
	mime.AddExtensionType(".js", "application/javascript")
	mime.AddExtensionType(".css", "text/css")

	// Load config
	config.Load()
	if config.AppConfig.JWTSecret == "default-insecure-secret" {
		log.Printf("WARNING: JWT_SECRET is using an insecure default; set JWT_SECRET or provide jwt.secret")
	}

	if strings.TrimSpace(os.Getenv("GIN_MODE")) == "" {
		gin.SetMode(gin.ReleaseMode)
	}

	// Init DB
	database.Init()

	// Init Router
	r := gin.New()
	r.Use(gin.Logger(), gin.Recovery())
	api.SetupRouter(r)

	// Start server
	addr := ":" + config.AppConfig.Port
	if len(config.AppConfig.Port) > 0 && config.AppConfig.Port[0] == ':' {
		addr = config.AppConfig.Port
	}
	
	log.Printf("Starting server on %s", addr)
	r.Run(addr)
}
