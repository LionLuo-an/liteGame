package handlers

import (
	"net/http"

	"lite-game-go/internal/database"
	"lite-game-go/internal/models"

	"github.com/gin-gonic/gin"
)

// GetPublicSettings 获取公开的系统设置（供未登录界面的访客使用，如登录页）
func GetPublicSettings(c *gin.Context) {
	var setting models.Setting
	// 默认允许注册
	allowReg := "true"

	// 从数据库读取 allow_registration 的值
	if err := database.DB.Where("key = ?", "allow_registration").First(&setting).Error; err == nil {
		allowReg = setting.Value
	}

	// 返回给前端
	c.JSON(http.StatusOK, gin.H{
		"allow_registration": allowReg,
	})
}

// GetSettings 获取后台所有设置（供管理员面板使用）
func GetSettings(c *gin.Context) {
	var settings []models.Setting
	if err := database.DB.Find(&settings).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to load settings"})
		return
	}

	res := gin.H{
		"ipv4_enabled":                 "false",
		"ipv6_enabled":                 "false",
		"allow_registration":           "true",
		"default_category_permissions": "[]",
	}

	for _, s := range settings {
		res[s.Key] = s.Value
	}

	c.JSON(http.StatusOK, res)
}

// UpdateSetting 更新系统设置（仅限管理员）
func UpdateSetting(c *gin.Context) {
	var req struct {
		Key   string `json:"key" binding:"required"`
		Value string `json:"value" binding:"required"`
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request body"})
		return
	}

	if (req.Key == "ipv6_enabled" || req.Key == "ipv4_enabled") && req.Value != "true" && req.Value != "false" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid public access setting"})
		return
	}
	setting := models.Setting{
		Key:   req.Key,
		Value: req.Value,
	}

	// 存入或更新数据库 (Gorm 的 Save 在主键存在时会更新，不存在时会插入)
	if err := database.DB.Save(&setting).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update setting"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "Setting updated successfully"})
}

// GetHardwareInfo 获取硬件信息（预留接口，如果不需要可暂时保持空实现）
func GetHardwareInfo(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"cpu": "Unknown",
		"ram": "Unknown",
	})
}

// 清除所有聊天记录
func ClearChatHistory(c *gin.Context) {
	if err := database.DB.Exec("DELETE FROM chat_messages").Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to clear chat"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "聊天记录已清空"})
}

// 重置排行榜 (清空所有用户的游玩时间和游戏的热度)
func ResetLeaderboards(c *gin.Context) {
	tx := database.DB.Begin()
	if tx.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to start reset transaction"})
		return
	}

	if err := tx.Model(&models.User{}).Where("1 = 1").Update("total_play_time", 0).Error; err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to reset user playtime"})
		return
	}

	if err := tx.Model(&models.Game{}).Where("1 = 1").Update("hot_time", 0).Error; err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to reset game hot score"})
		return
	}

	if err := tx.Model(&models.SubGameStat{}).Where("1 = 1").Update("hot_time", 0).Error; err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to reset sub-game hot score"})
		return
	}

	if err := tx.Commit().Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to commit leaderboard reset"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "排行榜已重置"})
}
