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
	"gorm.io/gorm"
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
	if err := tx.Where("user_id = ?", id).Delete(&models.UserCloudGameSave{}).Error; err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to delete user game saves"})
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

const legacyCloudSaveKey = "cloud_save_localstorage"
const cloudSaveGlobalKey = "cloud_save_global"
const cloudSaveUnmappedKey = "cloud_save_legacy_unmapped"
const h5SavePrefix = "__lg_g"

func cloudSaveSystemKey(key string) bool {
	switch key {
	case "_client_updated_at", "_server_updated_at", "_not_modified",
		"user", "token", "app_theme", "saved_username", "recent_games_list",
		"cache_games_list", "cache_categories_list", "cache_games_stats", "cache_categories_stats",
		"litegame_user", "litegame_token", "litegame_app_theme", "litegame_saved_username",
		"litegame_recent_games_list", "litegame_cache_games_list", "litegame_cache_categories_list",
		"litegame_cache_games_stats", "litegame_cache_categories_stats", "litegame_h5_key_map",
		"litegame_server_config", "server_config", "litegame_last_server_url", "litegame_cloud_save_server_time":
		return true
	default:
		return strings.HasPrefix(key, "litegallery_")
	}
}

func parseGameIDFromSaveKey(key string) (uint, string) {
	var rawID, saveKey string
	switch {
	case strings.HasPrefix(key, h5SavePrefix):
		parts := strings.SplitN(strings.TrimPrefix(key, h5SavePrefix), "_", 2)
		if len(parts) == 2 {
			rawID, saveKey = parts[0], key
		}
	case strings.HasPrefix(key, "litegame_save_"):
		parts := strings.SplitN(strings.TrimPrefix(key, "litegame_save_"), "_", 2)
		if len(parts) == 2 {
			rawID, saveKey = parts[0], key
		}
	case strings.HasPrefix(key, "litegame_flash_vpad_"):
		parts := strings.SplitN(strings.TrimPrefix(key, "litegame_flash_vpad_"), "_", 2)
		rawID, saveKey = parts[0], key
	}
	id, _ := strconv.ParseUint(rawID, 10, 32)
	return uint(id), saveKey
}

func decodeKeyMap(value interface{}) map[string]string {
	result := make(map[string]string)
	var parsed map[string]interface{}
	switch v := value.(type) {
	case string:
		_ = json.Unmarshal([]byte(v), &parsed)
	case map[string]interface{}:
		parsed = v
	}
	for key, value := range parsed {
		if id, ok := value.(string); ok {
			result[key] = id
		} else if number, ok := value.(float64); ok {
			result[key] = strconv.FormatInt(int64(number), 10)
		}
	}
	return result
}

func splitCloudSavePayload(payload map[string]interface{}) (map[uint]map[string]interface{}, map[string]interface{}) {
	keyMap := decodeKeyMap(payload["litegame_h5_key_map"])
	perGame := make(map[uint]map[string]interface{})
	global := make(map[string]interface{})
	for key, value := range payload {
		if cloudSaveSystemKey(key) {
			continue
		}
		gameID, saveKey := parseGameIDFromSaveKey(key)
		if gameID == 0 {
			if id, err := strconv.ParseUint(keyMap[key], 10, 32); err == nil {
				gameID, saveKey = uint(id), h5SavePrefix+keyMap[key]+"_"+key
			}
		}
		if gameID == 0 {
			global[key] = value
			continue
		}
		if perGame[gameID] == nil {
			perGame[gameID] = make(map[string]interface{})
		}
		perGame[gameID][saveKey] = value
	}
	return perGame, global
}

func migrateLegacyCloudSaves(userID uint) error {
	tx := database.DB.Begin()
	if tx.Error != nil {
		return tx.Error
	}
	var legacy models.UserPreference
	if err := tx.Where("user_id = ? AND key = ?", userID, legacyCloudSaveKey).First(&legacy).Error; err != nil {
		tx.Rollback()
		if err == gorm.ErrRecordNotFound {
			return nil
		}
		return err
	}
	var payload map[string]interface{}
	if err := json.Unmarshal([]byte(legacy.Value), &payload); err != nil {
		tx.Rollback()
		return err
	}
	perGame, global := splitCloudSavePayload(payload)
	for gameID, data := range perGame {
		var current models.UserCloudGameSave
		err := tx.Where("user_id = ? AND game_id = ?", userID, gameID).First(&current).Error
		if err == nil {
			currentData := make(map[string]interface{})
			if unmarshalErr := json.Unmarshal([]byte(current.DataJSON), &currentData); unmarshalErr != nil {
				tx.Rollback()
				return unmarshalErr
			}
			for key, value := range data {
				if _, exists := currentData[key]; !exists {
					currentData[key] = value
				}
			}
			data = currentData
		} else if err != gorm.ErrRecordNotFound {
			tx.Rollback()
			return err
		}
		encoded, marshalErr := json.Marshal(data)
		if marshalErr != nil {
			tx.Rollback()
			return marshalErr
		}
		row := models.UserCloudGameSave{UserID: userID, GameID: gameID, DataJSON: string(encoded), UpdatedAt: legacy.UpdatedAt}
		if err == nil {
			err = tx.Save(&row).Error
		} else {
			err = tx.Create(&row).Error
		}
		if err != nil {
			tx.Rollback()
			return err
		}
	}
	if len(global) > 0 {
		encoded, _ := json.Marshal(global)
		var current models.UserPreference
		err := tx.Where("user_id = ? AND key = ?", userID, cloudSaveUnmappedKey).First(&current).Error
		if err == gorm.ErrRecordNotFound {
			if err = tx.Create(&models.UserPreference{UserID: userID, Key: cloudSaveUnmappedKey, Value: string(encoded), UpdatedAt: legacy.UpdatedAt}).Error; err != nil {
				tx.Rollback()
				return err
			}
		} else if err == nil {
			currentGlobal := make(map[string]interface{})
			if unmarshalErr := json.Unmarshal([]byte(current.Value), &currentGlobal); unmarshalErr != nil {
				tx.Rollback()
				return unmarshalErr
			}
			for key, value := range global {
				if _, exists := currentGlobal[key]; !exists {
					currentGlobal[key] = value
				}
			}
			merged, _ := json.Marshal(currentGlobal)
			current.Value = string(merged)
			if err = tx.Save(&current).Error; err != nil {
				tx.Rollback()
				return err
			}
		} else {
			tx.Rollback()
			return err
		}
	}
	if err := tx.Delete(&legacy).Error; err != nil {
		tx.Rollback()
		return err
	}
	if err := tx.Commit().Error; err != nil {
		return err
	}
	return nil
}

func loadCloudGameSaves(userID uint, gameID uint) (map[string]interface{}, models.UserCloudGameSave, error) {
	var row models.UserCloudGameSave
	if err := database.DB.Where("user_id = ? AND game_id = ?", userID, gameID).First(&row).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return map[string]interface{}{}, row, nil
		}
		return nil, row, err
	}
	data := make(map[string]interface{})
	if err := json.Unmarshal([]byte(row.DataJSON), &data); err != nil {
		return nil, row, err
	}
	return data, row, nil
}

func saveCloudGameData(userID uint, gameID uint, data map[string]interface{}, updatedAt int64) error {
	encoded, err := json.Marshal(data)
	if err != nil {
		return err
	}
	row := models.UserCloudGameSave{UserID: userID, GameID: gameID, DataJSON: string(encoded), UpdatedAt: updatedAt}
	return database.DB.Save(&row).Error
}

func composeLegacyCloudSave(userID uint) (map[string]interface{}, int64, error) {
	if err := migrateLegacyCloudSaves(userID); err != nil {
		return nil, 0, err
	}
	result := make(map[string]interface{})
	var rows []models.UserCloudGameSave
	if err := database.DB.Where("user_id = ?", userID).Find(&rows).Error; err != nil {
		return nil, 0, err
	}
	var latest int64
	for _, row := range rows {
		if row.UpdatedAt > latest {
			latest = row.UpdatedAt
		}
		var data map[string]interface{}
		if json.Unmarshal([]byte(row.DataJSON), &data) == nil {
			for key, value := range data {
				result[key] = value
			}
		}
	}
	var globals []models.UserPreference
	if err := database.DB.Where("user_id = ? AND key IN ?", userID, []string{cloudSaveGlobalKey, cloudSaveUnmappedKey}).Find(&globals).Error; err != nil {
		return nil, 0, err
	}
	for _, pref := range globals {
		if pref.UpdatedAt > latest {
			latest = pref.UpdatedAt
		}
		var data map[string]interface{}
		if json.Unmarshal([]byte(pref.Value), &data) == nil {
			for key, value := range data {
				result[key] = value
			}
		}
	}
	return result, latest, nil
}

// GetUserSave 保留旧版整包接口，读取时由独立游戏记录重新组合旧格式。
func GetUserSave(c *gin.Context) {
	userID, _ := c.Get("userID")
	uid := userID.(uint)
	saveData, updatedAt, err := composeLegacyCloudSave(uid)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to load cloud saves"})
		return
	}
	if clientTS, parseErr := strconv.ParseInt(c.Query("client_updated_at"), 10, 64); parseErr == nil && clientTS > 0 && updatedAt <= clientTS {
		c.JSON(http.StatusOK, gin.H{"_not_modified": true, "_server_updated_at": updatedAt})
		return
	}
	saveData["_server_updated_at"] = updatedAt
	c.JSON(http.StatusOK, saveData)
}

// UpdateUserSave 兼容旧客户端上传整包，并在服务端拆分为按游戏独立记录。
func UpdateUserSave(c *gin.Context) {
	userID, _ := c.Get("userID")
	uid := userID.(uint)
	var payload map[string]interface{}
	if err := c.ShouldBindJSON(&payload); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid JSON payload"})
		return
	}
	perGame, global := splitCloudSavePayload(payload)
	now := time.Now().UnixMilli()
	for gameID, data := range perGame {
		current, _, err := loadCloudGameSaves(uid, gameID)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to load cloud save"})
			return
		}
		for key, value := range data {
			current[key] = value
		}
		if err := saveCloudGameData(uid, gameID, current, now); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to save cloud game data"})
			return
		}
	}
	if len(global) > 0 {
		encoded, _ := json.Marshal(global)
		pref := models.UserPreference{UserID: uid, Key: cloudSaveGlobalKey}
		database.DB.Where("user_id = ? AND key = ?", uid, cloudSaveGlobalKey).First(&pref)
		pref.Value, pref.UpdatedAt = string(encoded), now
		if err := database.DB.Save(&pref).Error; err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to save cloud preferences"})
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{"message": "Cloud saves synced", "updated_at": now})
}

func applyCloudSaveSnapshot(userID uint, payload map[string]interface{}) error {
	perGame, global := splitCloudSavePayload(payload)
	now := time.Now().UnixMilli()
	tx := database.DB.Begin()
	if tx.Error != nil {
		return tx.Error
	}
	if err := tx.Where("user_id = ?", userID).Delete(&models.UserCloudGameSave{}).Error; err != nil {
		tx.Rollback()
		return err
	}
	for gameID, data := range perGame {
		encoded, err := json.Marshal(data)
		if err != nil {
			tx.Rollback()
			return err
		}
		if err = tx.Create(&models.UserCloudGameSave{UserID: userID, GameID: gameID, DataJSON: string(encoded), UpdatedAt: now}).Error; err != nil {
			tx.Rollback()
			return err
		}
	}
	encoded, err := json.Marshal(global)
	if err != nil {
		tx.Rollback()
		return err
	}
	pref := models.UserPreference{UserID: userID, Key: cloudSaveGlobalKey, Value: string(encoded), UpdatedAt: now}
	if err = tx.Save(&pref).Error; err != nil {
		tx.Rollback()
		return err
	}
	return tx.Commit().Error
}

// ListUserGameSaves 返回已拆分的云存档，管理界面按游戏展示。
func ListUserGameSaves(c *gin.Context) {
	userID, _ := c.Get("userID")
	uid := userID.(uint)
	if err := migrateLegacyCloudSaves(uid); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Legacy cloud save migration failed"})
		return
	}
	var rows []models.UserCloudGameSave
	if err := database.DB.Where("user_id = ?", uid).Order("game_id asc").Find(&rows).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to list game saves"})
		return
	}
	result := make([]gin.H, 0, len(rows))
	for _, row := range rows {
		data := make(map[string]interface{})
		if json.Unmarshal([]byte(row.DataJSON), &data) != nil {
			continue
		}
		result = append(result, gin.H{"game_id": row.GameID, "data": data, "updated_at": row.UpdatedAt})
	}
	c.JSON(http.StatusOK, result)
}

func GetUserGameSave(c *gin.Context) {
	userID, _ := c.Get("userID")
	gameID, err := strconv.ParseUint(c.Param("gameId"), 10, 32)
	if err != nil || gameID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid game ID"})
		return
	}
	uid := userID.(uint)
	if err := migrateLegacyCloudSaves(uid); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Legacy cloud save migration failed"})
		return
	}
	data, row, err := loadCloudGameSaves(uid, uint(gameID))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to load game save"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"game_id": uint(gameID), "data": data, "updated_at": row.UpdatedAt})
}

func UpdateUserGameSave(c *gin.Context) {
	userID, _ := c.Get("userID")
	gameID, err := strconv.ParseUint(c.Param("gameId"), 10, 32)
	if err != nil || gameID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid game ID"})
		return
	}
	var request struct {
		Data          map[string]interface{} `json:"data"`
		BaseUpdatedAt int64                  `json:"base_updated_at"`
	}
	if err := c.ShouldBindJSON(&request); err != nil || request.Data == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid game save payload"})
		return
	}
	uid := userID.(uint)
	if err := migrateLegacyCloudSaves(uid); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Legacy cloud save migration failed"})
		return
	}
	_, current, err := loadCloudGameSaves(uid, uint(gameID))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to load game save"})
		return
	}
	if request.BaseUpdatedAt > 0 && current.UpdatedAt > request.BaseUpdatedAt+2000 {
		c.JSON(http.StatusConflict, gin.H{"error": "Cloud game save is newer", "updated_at": current.UpdatedAt})
		return
	}
	now := time.Now().UnixMilli()
	if err := saveCloudGameData(uid, uint(gameID), request.Data, now); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to save game data"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"game_id": uint(gameID), "updated_at": now})
}

// PatchUserGameSave 只更新发生变化的键，避免关闭游戏时重复上传整包存档。
func PatchUserGameSave(c *gin.Context) {
	userID, _ := c.Get("userID")
	gameID, err := strconv.ParseUint(c.Param("gameId"), 10, 32)
	if err != nil || gameID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid game ID"})
		return
	}
	var request struct {
		Changes       map[string]interface{} `json:"changes"`
		Deleted       []string               `json:"deleted"`
		BaseUpdatedAt int64                  `json:"base_updated_at"`
	}
	if err := c.ShouldBindJSON(&request); err != nil || request.Changes == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid game save patch"})
		return
	}
	uid := userID.(uint)
	if err := migrateLegacyCloudSaves(uid); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Legacy cloud save migration failed"})
		return
	}
	current, row, err := loadCloudGameSaves(uid, uint(gameID))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to load game save"})
		return
	}
	if request.BaseUpdatedAt > 0 && row.UpdatedAt > request.BaseUpdatedAt+2000 {
		c.JSON(http.StatusConflict, gin.H{"error": "Cloud game save is newer", "updated_at": row.UpdatedAt})
		return
	}
	for key, value := range request.Changes {
		current[key] = value
	}
	for _, key := range request.Deleted {
		delete(current, key)
	}
	now := time.Now().UnixMilli()
	if err := saveCloudGameData(uid, uint(gameID), current, now); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to patch game data"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"game_id": uint(gameID), "updated_at": now})
}

func DeleteUserGameSave(c *gin.Context) {
	userID, _ := c.Get("userID")
	gameID, err := strconv.ParseUint(c.Param("gameId"), 10, 32)
	if err != nil || gameID == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid game ID"})
		return
	}
	if err := database.DB.Where("user_id = ? AND game_id = ?", userID, uint(gameID)).Delete(&models.UserCloudGameSave{}).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to delete game save"})
		return
	}
	c.Status(http.StatusNoContent)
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

	// 备份仍导出旧版兼容格式，实际云端数据按游戏独立存储。
	snapshot, _, err := composeLegacyCloudSave(userID.(uint))
	if err != nil || len(snapshot) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "No cloud save found to backup"})
		return
	}
	data, err := json.Marshal(snapshot)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to serialize cloud save"})
		return
	}

	backup := models.UserSaveBackup{
		UserID:    userID.(uint),
		Title:     req.Title,
		Data:      string(data),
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

	var payload map[string]interface{}
	if err := json.Unmarshal([]byte(backup.Data), &payload); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Backup data is invalid"})
		return
	}
	if err := applyCloudSaveSnapshot(userID.(uint), payload); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to restore cloud save"})
		return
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
