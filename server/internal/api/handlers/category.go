package handlers

import (
	"encoding/json"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"
)

func ListCategories(c *gin.Context) {
	user, ok := getRequestUser(c)
	if !ok {
		return
	}

	query := database.DB.Model(&models.Category{})
	if user.Role != "admin" {
		var allowedCategories []uint
		if user.CategoryPermissions != "" && user.CategoryPermissions != "[]" {
			_ = json.Unmarshal([]byte(user.CategoryPermissions), &allowedCategories)
		}
		if len(allowedCategories) > 0 {
			query = query.Where("id IN ?", allowedCategories)
		} else {
			c.JSON(http.StatusOK, []models.Category{})
			return
		}
	}

	var categories []models.Category
	if err := query.Order("sort_order asc").Find(&categories).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to fetch categories"})
		return
	}
	c.JSON(http.StatusOK, categories)
}

func GetCategoriesStats(c *gin.Context) {
	user, ok := getRequestUser(c)
	if !ok {
		return
	}

	query := database.DB.Model(&models.Category{})
	if user.Role != "admin" {
		var allowedCategories []uint
		if user.CategoryPermissions != "" && user.CategoryPermissions != "[]" {
			_ = json.Unmarshal([]byte(user.CategoryPermissions), &allowedCategories)
		}
		if len(allowedCategories) > 0 {
			query = query.Where("id IN ?", allowedCategories)
		} else {
			c.JSON(http.StatusOK, gin.H{
				"count":        0,
				"last_updated": user.UpdatedAt,
			})
			return
		}
	}

	var stats struct {
		Count       int64 `json:"count"`
		LastUpdated int64 `json:"last_updated"`
	}

	query.Count(&stats.Count)

	var maxTime int64
	query.Select("COALESCE(MAX(updated_at), 0)").Scan(&maxTime)
	stats.LastUpdated = maxTime

	if user.UpdatedAt > stats.LastUpdated {
		stats.LastUpdated = user.UpdatedAt
	}

	c.JSON(http.StatusOK, stats)
}

func CreateCategory(c *gin.Context) {
	var req struct {
		Name      string `json:"name" binding:"required"`
		SortOrder int    `json:"sort_order"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	category := models.Category{
		Name:      req.Name,
		SortOrder: req.SortOrder,
	}

	if err := database.DB.Create(&category).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create category"})
		return
	}
	c.JSON(http.StatusOK, category)
}

func UpdateCategory(c *gin.Context) {
	id := c.Param("id")
	var req struct {
		Name      string `json:"name" binding:"required"`
		SortOrder int    `json:"sort_order"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	var category models.Category
	if err := database.DB.First(&category, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Category not found"})
		return
	}

	category.Name = req.Name
	category.SortOrder = req.SortOrder

	if err := database.DB.Save(&category).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update category"})
		return
	}
	c.JSON(http.StatusOK, category)
}

func DeleteCategory(c *gin.Context) {
	id := c.Param("id")

	tx := database.DB.Begin()
	if tx.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to start category delete transaction"})
		return
	}

	var affectedGameIDs []uint
	if err := tx.Model(&models.Game{}).Where("category_id = ?", id).Pluck("id", &affectedGameIDs).Error; err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to read affected games"})
		return
	}

	if err := tx.Model(&models.Game{}).Where("category_id = ?", id).Updates(map[string]interface{}{
		"category_id": 0,
		"updated_at":  time.Now().UnixMilli(),
	}).Error; err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to move games to default category"})
		return
	}

	if err := upsertGameChangeStates(tx, affectedGameIDs, "upsert"); err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to mark changed games"})
		return
	}

	if err := tx.Delete(&models.Category{}, id).Error; err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to delete category"})
		return
	}

	if err := tx.Commit().Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to commit category deletion"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "Category deleted"})
}
