package handlers

import (
	"encoding/json"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"lite-game-go/internal/database"
	"lite-game-go/internal/models"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
)

func GetUserProfile(c *gin.Context) {
	userID, _ := c.Get("userID")
	var user models.User
	if err := database.DB.First(&user, userID).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "User not found"})
		return
	}
	c.JSON(http.StatusOK, user)
}

func UpdateUserProfile(c *gin.Context) {
	userID, _ := c.Get("userID")
	var req struct {
		Nickname string `json:"nickname"`
		Password string `json:"password"`
		Avatar   string `json:"avatar"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}

	var user models.User
	if err := database.DB.First(&user, userID).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "User not found"})
		return
	}

	if req.Nickname != "" {
		user.Nickname = req.Nickname
	}
	if req.Avatar != "" {
		user.Avatar = req.Avatar
	}
	if req.Password != "" {
		hashed, _ := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
		user.Password = string(hashed)
	}

	database.DB.Save(&user)
	c.JSON(http.StatusOK, gin.H{"message": "Profile updated successfully", "avatar": user.Avatar})
}

func ListUsers(c *gin.Context) {
	var users []models.User
	database.DB.Find(&users)
	c.JSON(http.StatusOK, users)
}

func UpdateUser(c *gin.Context) {
	id := c.Param("id")
	var req struct {
		Role                string `json:"role"`
		CategoryPermissions string `json:"category_permissions"`
		Password            string `json:"password"` // 👈 补上密码接收字段
		IsMuted             *int   `json:"is_muted"` // 👈 新增：接收禁言状态
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}

	var user models.User
	if err := database.DB.First(&user, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "User not found"})
		return
	}

	if req.Role != "" {
		user.Role = req.Role
	}
	if req.CategoryPermissions != "" {
		user.CategoryPermissions = req.CategoryPermissions
	} else if req.CategoryPermissions == "" && c.Request.ContentLength > 0 {
		// 如果前端显式传了空字符串，则重置为空权限数组
		user.CategoryPermissions = "[]"
	}
	
	// 👈 补上密码哈希与更新逻辑
	if req.Password != "" {
		hashed, _ := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
		user.Password = string(hashed)
	}

	// 👈 新增：更新禁言状态
	if req.IsMuted != nil {
		user.IsMuted = *req.IsMuted
	}

	// 👈 核心关键：显式刷新 UpdatedAt，确保用户下一次请求 stats 时立即感知到权限变动并重新拉取！
	user.UpdatedAt = time.Now().UnixMilli()
	database.DB.Save(&user)
	c.JSON(http.StatusOK, gin.H{"message": "User updated successfully"})
}

func DeleteUser(c *gin.Context) {
	id := c.Param("id")
	if id == "1" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Cannot delete system admin"})
		return
	}

	tx := database.DB.Begin()

	// 1. 删除关联的偏好设置/云存档
	if err := tx.Where("user_id = ?", id).Delete(&models.UserPreference{}).Error; err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to delete user preferences"})
		return
	}

	// 2. 删除关联的存档备份
	if err := tx.Where("user_id = ?", id).Delete(&models.UserSaveBackup{}).Error; err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to delete user backups"})
		return
	}

	if err := removeConversations(tx, id, ""); err != nil {
		tx.Rollback()
		c.JSON(500, gin.H{"error": "Failed to delete conversations"})
		return
	}
	if err := tx.Where("user_id = ?", id).Delete(&models.AIChannel{}).Error; err != nil {
		tx.Rollback()
		c.JSON(500, gin.H{"error": "Failed to delete AI settings"})
		return
	}

	// 3. 删除用户本身
	if err := tx.Delete(&models.User{}, id).Error; err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to delete user"})
		return
	}

	tx.Commit()
	c.JSON(http.StatusOK, gin.H{"message": "User and associated saves/backups deleted successfully"})
}

// GetUserSave 获取用户的云端游戏存档（支持轻量对比检查，无需每次全量拉取）
func GetUserSave(c *gin.Context) {
	userID, _ := c.Get("userID")
	var pref models.UserPreference
	
	// 查找该用户的全局云存档
	if err := database.DB.Where("user_id = ? AND key = ?", userID, "cloud_save_localstorage").First(&pref).Error; err != nil {
		// 如果没有找到，返回空对象
		c.JSON(http.StatusOK, gin.H{
			"_server_updated_at": 0,
		})
		return
	}

	// 👈 核心优化：轻量对比检查模式。客户端传入本地已知最新服务端时间戳
	clientUpdatedAtStr := c.Query("client_updated_at")
	if clientUpdatedAtStr != "" {
		clientTS, err := strconv.ParseInt(clientUpdatedAtStr, 10, 64)
		if err == nil && clientTS > 0 && pref.UpdatedAt <= clientTS {
			// 云端无更新，毫秒级直接响应，不读大文本、不反序列化，极大节省网络与性能
			c.JSON(http.StatusOK, gin.H{
				"_not_modified":      true,
				"_server_updated_at": pref.UpdatedAt,
			})
			return
		}
	}

	var saveData map[string]interface{}
	if err := json.Unmarshal([]byte(pref.Value), &saveData); err != nil {
		c.JSON(http.StatusOK, gin.H{})
		return
	}
	
	// 附带服务端最新更新时间戳
	saveData["_server_updated_at"] = pref.UpdatedAt
	
	c.JSON(http.StatusOK, saveData)
}

// UpdateUserSave 同步本地存档到云端
func UpdateUserSave(c *gin.Context) {
	userID, _ := c.Get("userID")
	
	// 接收前端传来的整个 LocalStorage 键值对
	var payload map[string]interface{}
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid JSON payload"})
		return
	}

	var clientUpdatedAt int64
	if ts, ok := payload["_client_updated_at"].(float64); ok {
		clientUpdatedAt = int64(ts)
	}

	var pref models.UserPreference
	result := database.DB.Where("user_id = ? AND key = ?", userID, "cloud_save_localstorage").First(&pref)
	
	// 防踩踏安全防护：若云端存档存在，且云端更新时间比客户端提交的基线更新时间晚 2 秒以上，返回 409 冲突
	if result.Error == nil && clientUpdatedAt > 0 && pref.UpdatedAt > (clientUpdatedAt+2000) {
		c.JSON(http.StatusConflict, gin.H{
			"error": "Cloud save is newer than client payload",
			"server_updated_at": pref.UpdatedAt,
		})
		return
	}

	// 清理辅助控制字段再落盘
	delete(payload, "_client_updated_at")

	saveBytes, _ := json.Marshal(payload)
	saveStr := string(saveBytes)
	now := time.Now().UnixMilli()

	if result.Error != nil {
		// 不存在则创建新存档
		pref = models.UserPreference{
			UserID:    userID.(uint),
			Key:       "cloud_save_localstorage",
			Value:     saveStr,
			UpdatedAt: now,
		}
		database.DB.Create(&pref)
	} else {
		// 存在则更新最新存档
		pref.Value = saveStr
		pref.UpdatedAt = now
		database.DB.Save(&pref)
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Cloud save synced successfully",
		"updated_at": now,
	})
}

// RecordPlayTime 记录游戏游玩时间（同时更新用户总时长、游戏热度和模拟器子 ROM 热度）
func RecordPlayTime(c *gin.Context) {
	userID, _ := c.Get("userID")

	var req struct {
		GameID   uint    `json:"game_id" binding:"required"`
		RomName  string  `json:"rom_name"`
		Duration float64 `json:"duration" binding:"required"` // 前端传来的分钟数
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid payload"})
		return
	}

	// 1. 累加到该用户的总游玩时间中
	var user models.User
	if err := database.DB.First(&user, userID).Error; err == nil {
		user.TotalPlayTime += req.Duration
		database.DB.Save(&user)
	}

	// 2. 累加到该游戏的总热度(HotTime)中
	var game models.Game
	if err := database.DB.First(&game, req.GameID).Error; err == nil {
		game.HotTime += req.Duration
		database.DB.Save(&game)

		// 3. 如果是模拟器类型的子 ROM 游戏，记录并累加子 ROM 独立热度
		cleanRomName := req.RomName
		if cleanRomName != "" {
			cleanRomName = filepath.Base(cleanRomName)
			ext := filepath.Ext(cleanRomName)
			if ext != "" {
				cleanRomName = cleanRomName[:len(cleanRomName)-len(ext)]
			}
		}

		rawType := strings.ToUpper(game.GameType)
		isH5 := rawType == "" || rawType == "H5" || rawType == "WEB" || rawType == "HTML5" || rawType == "WEB_GAME"

		if !isH5 && cleanRomName != "" {
			var subStat models.SubGameStat
			err := database.DB.Where("game_id = ? AND rom_name = ?", req.GameID, req.RomName).First(&subStat).Error
			if err != nil {
				subStat = models.SubGameStat{
					GameID:    req.GameID,
					RomName:   req.RomName,
					CleanName: cleanRomName,
					HotTime:   req.Duration,
				}
				database.DB.Create(&subStat)
			} else {
				subStat.CleanName = cleanRomName
				subStat.HotTime += req.Duration
				database.DB.Save(&subStat)
			}
		}
	}

	c.JSON(http.StatusOK, gin.H{"message": "Playtime recorded successfully"})
}

// --- 存档备份管理 ---

// ListSaveBackups 获取备份列表
func ListSaveBackups(c *gin.Context) {
	userID, _ := c.Get("userID")

	type BackupListItem struct {
		ID        uint   `json:"id"`
		UserID    uint   `json:"user_id"`
		Title     string `json:"title"`
		Size      int64  `json:"size"`
		CreatedAt int64  `json:"created_at"`
	}

	list := make([]BackupListItem, 0)
	database.DB.Model(&models.UserSaveBackup{}).
		Select("id, user_id, title, LENGTH(data) as size, created_at").
		Where("user_id = ?", userID).
		Order("created_at DESC").
		Scan(&list)

	c.JSON(http.StatusOK, list)
}

// CreateSaveBackup 创建存档备份
func CreateSaveBackup(c *gin.Context) {
	userID, _ := c.Get("userID")
	var req struct {
		Title string `json:"title" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request"})
		return
	}

	// 先获取当前用户的实时云存档数据
	var pref models.UserPreference
	if err := database.DB.Where("user_id = ? AND key = ?", userID, "cloud_save_localstorage").First(&pref).Error; err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "No cloud save found to backup"})
		return
	}

	backup := models.UserSaveBackup{
		UserID:    userID.(uint),
		Title:     req.Title,
		Data:      pref.Value,
		CreatedAt: time.Now().UnixMilli(),
	}

	if err := database.DB.Create(&backup).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create backup"})
		return
	}

	c.JSON(http.StatusOK, backup)
}

// UpdateSaveBackupTitle 更新备份标题
func UpdateSaveBackupTitle(c *gin.Context) {
	userID, _ := c.Get("userID")
	id := c.Param("id")
	var req struct {
		Title string `json:"title" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request"})
		return
	}

	if err := database.DB.Model(&models.UserSaveBackup{}).Where("id = ? AND user_id = ?", id, userID).Update("title", req.Title).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update backup"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "Backup title updated"})
}

// DeleteSaveBackup 删除备份
func DeleteSaveBackup(c *gin.Context) {
	userID, _ := c.Get("userID")
	id := c.Param("id")

	if err := database.DB.Where("id = ? AND user_id = ?", id, userID).Delete(&models.UserSaveBackup{}).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to delete backup"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "Backup deleted"})
}

// ImportSaveBackup 导入备份文件
func ImportSaveBackup(c *gin.Context) {
	userID, _ := c.Get("userID")
	file, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "No file uploaded"})
		return
	}

	f, err := file.Open()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to open file"})
		return
	}
	defer f.Close()

	var backupData map[string]interface{}
	if err := json.NewDecoder(f).Decode(&backupData); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid backup file format"})
		return
	}

	// 验证必要字段
	data, ok := backupData["data"].(string)
	title, _ := backupData["title"].(string)
	if !ok || data == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid backup data content"})
		return
	}

	if title == "" {
		title = "Imported Backup " + time.Now().Format("2006-01-02 15:04")
	}

	backup := models.UserSaveBackup{
		UserID:    userID.(uint),
		Title:     title,
		Data:      data,
		CreatedAt: time.Now().UnixMilli(),
	}

	if err := database.DB.Create(&backup).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to import backup"})
		return
	}

	c.JSON(http.StatusOK, backup)
}

// RestoreSaveBackup 还原备份到云端
func RestoreSaveBackup(c *gin.Context) {
	userID, _ := c.Get("userID")
	id := c.Param("id")

	var backup models.UserSaveBackup
	if err := database.DB.Where("id = ? AND user_id = ?", id, userID).First(&backup).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Backup not found"})
		return
	}

	var pref models.UserPreference
	result := database.DB.Where("user_id = ? AND key = ?", userID, "cloud_save_localstorage").First(&pref)

	if result.Error != nil {
		pref = models.UserPreference{
			UserID:    userID.(uint),
			Key:       "cloud_save_localstorage",
			Value:     backup.Data,
			UpdatedAt: time.Now().UnixMilli(),
		}
		database.DB.Create(&pref)
	} else {
		pref.Value = backup.Data
		pref.UpdatedAt = time.Now().UnixMilli()
		database.DB.Save(&pref)
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Backup restored successfully",
		"data":    backup.Data,
	})
}

// ExportSaveBackup 导出备份为文件
func ExportSaveBackup(c *gin.Context) {
	userID, _ := c.Get("userID")
	id := c.Param("id")

	var backup models.UserSaveBackup
	if err := database.DB.Where("id = ? AND user_id = ?", id, userID).First(&backup).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Backup not found"})
		return
	}

	// 导出 JSON 文件
	exportData := gin.H{
		"title":      backup.Title,
		"data":       backup.Data,
		"created_at": backup.CreatedAt,
		"app":        "lite.game",
		"type":       "save_backup",
	}

	c.Header("Content-Disposition", "attachment; filename=save_backup_"+id+".json")
	c.JSON(http.StatusOK, exportData)
}