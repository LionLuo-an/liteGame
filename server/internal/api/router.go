package api

import (
	"path/filepath"
	"strings"

	"lite-game-go/internal/api/handlers"
	"lite-game-go/internal/api/middleware"
	"lite-game-go/internal/config"

	"github.com/gin-gonic/gin"
)

func SetupRouter(r *gin.Engine) {
	r.SetTrustedProxies(nil)

	// CORS Middleware (strict same-origin + loopback + explicit whitelist)
	r.Use(func(c *gin.Context) {
		origin := c.GetHeader("Origin")
		if origin != "" {
			if middleware.IsOriginAllowed(c.Request, origin) {
				c.Writer.Header().Set("Access-Control-Allow-Origin", origin)
				c.Writer.Header().Set("Access-Control-Allow-Credentials", "true")
				c.Writer.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS, HEAD")
				requestHeaders := c.GetHeader("Access-Control-Request-Headers")
				if requestHeaders != "" {
					c.Writer.Header().Set("Access-Control-Allow-Headers", requestHeaders)
				} else {
					c.Writer.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, Range, Origin, Accept, X-Requested-With")
				}
			}
			c.Writer.Header().Set("Vary", "Origin")
		}

		// 仅在模拟器相关路径中，且开启配置时，才下发 COOP & COEP 隔离头部（避免阻断普通外链 H5 游戏资源）
		if config.AppConfig.EnableCoopCoep && strings.HasPrefix(c.Request.URL.Path, "/emulator") {
			c.Writer.Header().Set("Cross-Origin-Opener-Policy", "same-origin")
			c.Writer.Header().Set("Cross-Origin-Embedder-Policy", "require-corp")
		}

		if c.Request.Method == "OPTIONS" {
			c.AbortWithStatus(204)
			return
		}
		c.Next()
	})

	// Public routes
	auth := r.Group("/api/auth")
	{
		auth.POST("/login", handlers.Login)
		auth.POST("/register", handlers.Register)
		auth.POST("/logout", handlers.Logout)
		auth.GET("/verify", handlers.Verify) // 👈 移除中间件，改为在 handler 内部静默处理
	}

	// Public System Settings & Version
	r.GET("/api/public/settings", handlers.GetPublicSettings)
	r.GET("/api/public/version", func(c *gin.Context) {
		c.JSON(200, gin.H{"version": "1.1.0"})
	})

	// PWA Profile (方案 A: 动态公开 API 路由，彻底避开 manifest 关键字与 .json 后缀拦截)
	r.GET("/api/public/pwa-profile", func(c *gin.Context) {
		c.Header("Content-Type", "application/manifest+json; charset=utf-8")
		c.JSON(200, gin.H{
			"name":             "轻游戏",
			"short_name":       "轻游戏",
			"start_url":        "/",
			"scope":            "/",
			"display":          "standalone",
			"background_color": "#000000",
			"theme_color":      "#000000",
			"icons": []gin.H{
				{
					"src":   "/icon_192.png",
					"sizes": "192x192",
					"type":  "image/png",
				},
			},
		})
	})

	// WebSocket Chat & Netplay Routes
	r.GET("/ws/chat", handlers.WsChat)
	r.GET("/ws/netplay", handlers.WsNetplay)
	r.GET("/ws/game", handlers.WsGame)

	// Protected routes
	api := r.Group("/api")
	api.Use(middleware.AuthMiddleware(), handlers.GuardGameWrites)
	{
		api.GET("/netplay/rooms", handlers.ListNetplayRooms)
		api.POST("/netplay/rooms/:id/verify", handlers.VerifyNetplayRoomPassword)
		api.GET("/leaderboard/playtime", handlers.GetPlayTimeLeaderboard)
		api.GET("/leaderboard/hotgames", handlers.GetHotGamesLeaderboard)

		// 通用游戏接口（按 gameId 隔离；仅新增，不影响现有路由/数据）
		handlers.RegisterGameSocial(api)
		api.POST("/game/:id/score", handlers.SubmitGameScore)
		api.GET("/game/:id/rank", handlers.GetGameRank)
		api.GET("/game/:id/online", handlers.GetGameOnline)
		api.GET("/game/:id/save", handlers.GetGameSave)
		api.PUT("/game/:id/save", handlers.PutGameSave)
		api.GET("/game/:id/capabilities", handlers.GetGameCapabilities)
		api.POST("/game/:id/ws-ticket", handlers.IssueGameWSTicket)

		// Games
		api.GET("/games", handlers.ListGames)
		api.GET("/games/stats", handlers.GetGamesStats)
		api.GET("/games/changes", handlers.GetGameChanges)
		api.GET("/games/:id/cover", handlers.GetGameCover)
		api.GET("/games/:id/roms", handlers.GetGameRoms) // 👈 新增：获取 GBA/FC ROM 列表接口
		api.POST("/games/:id/roms", middleware.AdminMiddleware(), handlers.UploadGameRom)
		api.POST("/games", middleware.AdminMiddleware(), handlers.CreateGame)
		api.PUT("/games/:id", middleware.AdminMiddleware(), handlers.UpdateGame)
		api.DELETE("/games/:id", middleware.AdminMiddleware(), handlers.DeleteGame)
		api.GET("/game-data", middleware.AdminMiddleware(), handlers.ScanGameData)
		api.POST("/game-data/:id/purge", middleware.AdminMiddleware(), handlers.PurgeGameData)
		api.POST("/games/:id/package", middleware.AdminMiddleware(), handlers.ReplaceGamePackage)
		api.POST("/games/import", middleware.AdminMiddleware(), handlers.ImportGame)
		api.GET("/games/:id/export", middleware.AdminMiddleware(), handlers.ExportGame)
		api.POST("/games/batch-export", middleware.AdminMiddleware(), handlers.BatchExportGames)

		// Categories
		api.GET("/categories", handlers.ListCategories)
		api.GET("/categories/stats", handlers.GetCategoriesStats)
		api.POST("/categories", middleware.AdminMiddleware(), handlers.CreateCategory)
		api.PUT("/categories/:id", middleware.AdminMiddleware(), handlers.UpdateCategory)
		api.DELETE("/categories/:id", middleware.AdminMiddleware(), handlers.DeleteCategory)
		api.GET("/chat/history", handlers.GetChatHistory)

		// User
		api.GET("/user/profile", handlers.GetUserProfile)
		api.PUT("/user/profile", handlers.UpdateUserProfile)
		api.POST("/user/playtime", handlers.RecordPlayTime) // 👈 新增这一行：游玩时间上报接口

		// Save
		api.GET("/user/save", handlers.GetUserSave)
		api.POST("/user/save", handlers.UpdateUserSave)
		api.GET("/user/game-saves", handlers.ListUserGameSaves)
		api.GET("/user/game-saves/:gameId", handlers.GetUserGameSave)
		api.PUT("/user/game-saves/:gameId", handlers.UpdateUserGameSave)
		api.PATCH("/user/game-saves/:gameId", handlers.PatchUserGameSave)
		api.DELETE("/user/game-saves/:gameId", handlers.DeleteUserGameSave)
		api.GET("/user/backups", handlers.ListSaveBackups)
		api.POST("/user/backups", handlers.CreateSaveBackup)
		api.PUT("/user/backups/:id", handlers.UpdateSaveBackupTitle)
		api.DELETE("/user/backups/:id", handlers.DeleteSaveBackup)
		api.POST("/user/backups/:id/restore", handlers.RestoreSaveBackup)
		api.GET("/user/backups/:id/export", handlers.ExportSaveBackup)
		api.POST("/user/backups/import", handlers.ImportSaveBackup)

		// Admin
		admin := api.Group("/admin")
		admin.Use(middleware.AdminMiddleware())
		{
			// Users management
			admin.GET("/users", handlers.ListUsers)
			admin.PUT("/users/:id", handlers.UpdateUser)
			admin.DELETE("/users/:id", handlers.DeleteUser)

			// System settings
			admin.GET("/settings", handlers.GetSettings)
			admin.PUT("/settings", handlers.UpdateSetting)
			admin.GET("/hardware", handlers.GetHardwareInfo)

			admin.DELETE("/chat", handlers.ClearChatHistory)
			admin.POST("/leaderboards/reset", handlers.ResetLeaderboards)

			// Accessible Paths (Directory Picker)
			admin.POST("/library/:action", handlers.RequireCurrentAdmin, handlers.LibraryBatch)
			ai := admin.Group("/ai", handlers.RequireCurrentAdmin)
			ai.GET("/agent", handlers.AIAgent)
			ai.GET("/settings", handlers.AISettings)
			ai.PUT("/settings", handlers.AISettings)
			ai.PATCH("/settings", handlers.AISettings)
			ai.DELETE("/settings", handlers.AISettings)
			ai.POST("/chat", handlers.AIChat)
			ai.GET("/history", handlers.ListAIHistory)
			ai.GET("/history/:id", handlers.GetAIHistory)
			ai.POST("/history/:id/compress", handlers.CompressAIHistory)
			ai.DELETE("/history/:id", handlers.DeleteAIHistory)
			ai.DELETE("/history", handlers.DeleteAIHistory)
			ai.POST("/inspect", handlers.AIInspect)
			ai.POST("/apply", handlers.AIApply)
			admin.GET("/accessible-paths", handlers.GetAccessiblePaths)
			admin.GET("/accessible-paths/browse", handlers.BrowseAccessiblePath)
		}
	}

	// 静态资源与 HTML 无缓存中间件（HTML 禁止强缓存确保更新即时生效；模拟器核心 .data/.wasm 允许长缓存提速）
	r.Use(func(c *gin.Context) {
		p := c.Request.URL.Path
		if strings.HasPrefix(p, "/assets/") {
			c.Header("Cache-Control", "public, max-age=31536000, immutable")
		} else if strings.HasPrefix(p, "/emulator/core/") {
			c.Header("Cache-Control", "public, max-age=2592000")
		} else if strings.HasSuffix(p, ".html") || strings.HasSuffix(p, ".htm") || p == "/" || !strings.Contains(p, ".") {
			c.Header("Cache-Control", "no-cache, no-store, must-revalidate, max-age=0")
			c.Header("Pragma", "no-cache")
			c.Header("Expires", "0")
		}
		c.Next()
	})

	// Serve Frontend Static Files
	r.Static("/assets", "../ui/assets")
	r.Static("/emulator", "../ui/emulator") // 👈 新增：放行模拟器页面的静态路由，避免回退到 SPA 导致白屏
	r.StaticFile("/icon_64.png", "../ui/icon_64.png")
	r.StaticFile("/ICON.PNG", "../ui/ICON.PNG")
	r.StaticFile("/icon_192.png", "../ui/icon_192.png")
	r.StaticFile("/manifest.json", "../ui/manifest.json")
	r.StaticFile("/site.webmanifest", "../ui/site.webmanifest")
	r.StaticFile("/favicon.ico", "../ui/icon_64.png")
	r.StaticFile("/litegame-sdk.js", "../ui/litegame-sdk.js")
	r.StaticFile("/h5-bridge.html", "../ui/h5-bridge.html")

	// 👈 核心修复：手动放行这两张赞赏二维码图片
	r.StaticFile("/alipay.png", "../ui/alipay.png")
	r.StaticFile("/wechat.png", "../ui/wechat.png")

	// 游戏文件动态服务（支持绝对路径和相对路径的 mount_path，同时支持 GET 和 HEAD 探针探测）
	// 路由 /play/:id/index.html 会根据数据库中的 mount_path 动态定位文件
	r.GET("/play/:id/*filepath", middleware.AuthMiddleware(), handlers.ServeGameFile)
	r.HEAD("/play/:id/*filepath", middleware.AuthMiddleware(), handlers.ServeGameFile)

	// 保留旧的静态目录兼容（用于相对路径模式）
	gamesDir := filepath.Join(config.AppConfig.DataDir, "games")
	r.Static("/games_data", gamesDir)

	// SPA Fallback
	r.NoRoute(func(c *gin.Context) {
		if len(c.Request.URL.Path) >= 4 && c.Request.URL.Path[:4] == "/api" {
			c.JSON(404, gin.H{"error": "API not found"})
			return
		}
		c.Header("Cache-Control", "no-cache, no-store, must-revalidate, max-age=0")
		c.Header("Pragma", "no-cache")
		c.Header("Expires", "0")
		c.File("../ui/index.html")
	})
}
