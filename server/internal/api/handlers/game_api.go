package handlers

import (
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"lite-game-go/internal/database"
	"lite-game-go/internal/models"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

const (
	gameSaveMaxBytes    = 1 << 20 // 1 MB / slot
	gameScoreMaxAbs     = 1e15
	gameRankLimitDef    = 50
	gameRankLimitMax    = 100
	gameScoreThrottleMs = 2000
)

// errGameSaveConflict 是云存档事务内部的冲突哨兵错误（用于回滚事务并返回 409）。
var errGameSaveConflict = errors.New("cloud save revision conflict")

// gameScoreThrottle 按 (userId, gameId) 限制分数上报频率，防止刷榜。
var gameScoreThrottle = struct {
	mu   sync.Mutex
	last map[string]int64
}{last: make(map[string]int64)}

func gameAPIError(c *gin.Context, status int, code, message string) {
	c.JSON(status, gin.H{"code": 1, "error": code, "message": message})
}

func parseGameIDParam(c *gin.Context) (uint, bool) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		gameAPIError(c, http.StatusBadRequest, "INVALID_PARAM", "game id is invalid")
		return 0, false
	}
	return uint(id), true
}

func gameExists(id uint) bool {
	var g models.Game
	return database.DB.Select("id").First(&g, id).Error == nil
}

// validGameMode 校验 mode/slot：1~32 位小写字母、数字、下划线或连字符。
func validGameMode(v string) bool {
	if len(v) == 0 || len(v) > 32 {
		return false
	}
	for _, r := range v {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '_' || r == '-' {
			continue
		}
		return false
	}
	return true
}

func allowGameScoreSubmit(userID, gameID uint) bool {
	now := time.Now().UnixMilli()
	key := strconv.FormatUint(uint64(userID), 10) + ":" + strconv.FormatUint(uint64(gameID), 10)
	gameScoreThrottle.mu.Lock()
	defer gameScoreThrottle.mu.Unlock()
	if last, ok := gameScoreThrottle.last[key]; ok && now-last < gameScoreThrottleMs {
		return false
	}
	if len(gameScoreThrottle.last) > 10000 {
		for k, v := range gameScoreThrottle.last {
			if now-v > 60000 {
				delete(gameScoreThrottle.last, k)
			}
		}
	}
	gameScoreThrottle.last[key] = now
	return true
}

// upsertGameScore 仅在分数更高时更新，返回最终行与是否发生更新。
func upsertGameScore(gameID, userID uint, mode string, score float64, extra string) (*models.GameScore, bool, error) {
	now := time.Now().UnixMilli()
	where := "game_id = ? AND mode = ? AND user_id = ?"
	for attempt := 0; attempt < 2; attempt++ {
		var row models.GameScore
		err := database.DB.Where(where, gameID, mode, userID).First(&row).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			row = models.GameScore{
				GameID: gameID, UserID: userID, Mode: mode, Score: score,
				Extra: extra, CreatedAt: now, UpdatedAt: now,
			}
			if createErr := database.DB.Create(&row).Error; createErr == nil {
				return &row, true, nil
			}
			// 并发创建冲突：重读后走更新分支
			continue
		}
		if err != nil {
			return nil, false, err
		}
		if score <= row.Score {
			return &row, false, nil
		}
		res := database.DB.Model(&models.GameScore{}).
			Where("id = ? AND score < ?", row.ID, score).
			Updates(map[string]interface{}{"score": score, "extra": extra, "updated_at": now})
		if res.Error != nil {
			return nil, false, res.Error
		}
		if res.RowsAffected > 0 {
			row.Score = score
			row.Extra = extra
			row.UpdatedAt = now
			return &row, true, nil
		}
		// 并发下旧分已被提高：重读最终行
	}
	var row models.GameScore
	if err := database.DB.Where(where, gameID, mode, userID).First(&row).Error; err != nil {
		return nil, false, err
	}
	return &row, false, nil
}

// gameRankOf 按排行规则（score 降序、updated_at 升序、id 升序）计算某条记录的 1-based 名次。
func gameRankOf(gameID uint, mode string, score float64, updatedAt int64, id uint) int {
	var higher int64
	database.DB.Model(&models.GameScore{}).
		Where("game_id = ? AND mode = ? AND (score > ? OR (score = ? AND (updated_at < ? OR (updated_at = ? AND id < ?))))",
			gameID, mode, score, score, updatedAt, updatedAt, id).
		Count(&higher)
	return int(higher) + 1
}

// SubmitGameScore POST /api/game/:id/score —— 上报分数（best-only + 限频）。
func SubmitGameScore(c *gin.Context) {
	gameID, ok := parseGameIDParam(c)
	if !ok {
		return
	}
	var req struct {
		Mode  string          `json:"mode"`
		Score *float64        `json:"score"`
		Extra json.RawMessage `json:"extra"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.Score == nil {
		gameAPIError(c, http.StatusBadRequest, "INVALID_PARAM", "score is required")
		return
	}
	score := *req.Score
	if math.IsNaN(score) || math.IsInf(score, 0) || math.Abs(score) > gameScoreMaxAbs {
		gameAPIError(c, http.StatusBadRequest, "SCORE_OUT_OF_RANGE", "score is out of range")
		return
	}
	mode := strings.TrimSpace(req.Mode)
	if mode == "" {
		mode = "default"
	}
	if !validGameMode(mode) {
		gameAPIError(c, http.StatusBadRequest, "INVALID_PARAM", "mode is invalid")
		return
	}
	extra := "{}"
	if len(req.Extra) > 0 {
		if len(req.Extra) > 4096 || !json.Valid(req.Extra) {
			gameAPIError(c, http.StatusBadRequest, "INVALID_PARAM", "extra is invalid or too large")
			return
		}
		extra = string(req.Extra)
	}
	if !gameExists(gameID) {
		gameAPIError(c, http.StatusNotFound, "GAME_NOT_FOUND", "game not found")
		return
	}
	userID := c.GetUint("userID")
	if userID == 0 {
		gameAPIError(c, http.StatusUnauthorized, "UNAUTHORIZED", "unauthorized")
		return
	}
	if !allowGameScoreSubmit(userID, gameID) {
		gameAPIError(c, http.StatusTooManyRequests, "RATE_LIMITED", "too many score submissions")
		return
	}
	row, updated, err := upsertGameScore(gameID, userID, mode, score, extra)
	if err != nil {
		gameAPIError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to save score")
		return
	}
	rank := gameRankOf(gameID, mode, row.Score, row.UpdatedAt, row.ID)
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
		"best":    row.Score,
		"updated": updated,
		"rank":    rank,
		"mode":    mode,
	}})
}

type gameRankRow struct {
	UserID    uint    `gorm:"column:user_id"`
	Score     float64 `gorm:"column:score"`
	Extra     string  `gorm:"column:extra"`
	UpdatedAt int64   `gorm:"column:updated_at"`
	Nickname  string  `gorm:"column:nickname"`
	Username  string  `gorm:"column:username"`
	Avatar    string  `gorm:"column:avatar"`
}

// GetGameRank GET /api/game/:id/rank?mode=&limit= —— 按 gameId+mode 隔离的排行榜。
func GetGameRank(c *gin.Context) {
	gameID, ok := parseGameIDParam(c)
	if !ok {
		return
	}
	mode := strings.TrimSpace(c.DefaultQuery("mode", "default"))
	if !validGameMode(mode) {
		gameAPIError(c, http.StatusBadRequest, "INVALID_PARAM", "mode is invalid")
		return
	}
	limit := gameRankLimitDef
	if raw := strings.TrimSpace(c.Query("limit")); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 {
			gameAPIError(c, http.StatusBadRequest, "INVALID_PARAM", "limit is invalid")
			return
		}
		if n > gameRankLimitMax {
			n = gameRankLimitMax
		}
		limit = n
	}
	if !gameExists(gameID) {
		gameAPIError(c, http.StatusNotFound, "GAME_NOT_FOUND", "game not found")
		return
	}

	var rows []gameRankRow
	if err := database.DB.Table("game_scores AS gs").
		Select("gs.user_id, gs.score, gs.extra, gs.updated_at, u.nickname, u.username, u.avatar").
		Joins("JOIN users u ON u.id = gs.user_id").
		Where("gs.game_id = ? AND gs.mode = ?", gameID, mode).
		Order("gs.score DESC, gs.updated_at ASC, gs.id ASC").
		Limit(limit).Scan(&rows).Error; err != nil {
		gameAPIError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to load rank")
		return
	}

	entries := make([]gin.H, 0, len(rows))
	for i, r := range rows {
		nickname := r.Nickname
		if nickname == "" {
			nickname = r.Username
		}
		var extra interface{} = json.RawMessage("{}")
		if len(r.Extra) > 0 && json.Valid([]byte(r.Extra)) {
			extra = json.RawMessage(r.Extra)
		}
		entries = append(entries, gin.H{
			"rank":      i + 1,
			"userId":    r.UserID,
			"nickname":  nickname,
			"avatar":    r.Avatar,
			"score":     r.Score,
			"extra":     extra,
			"updatedAt": r.UpdatedAt,
		})
	}
	data := gin.H{"gameId": gameID, "mode": mode, "entries": entries}
	userID := c.GetUint("userID")
	var me models.GameScore
	if userID > 0 && database.DB.Where("game_id = ? AND mode = ? AND user_id = ?", gameID, mode, userID).First(&me).Error == nil {
		data["me"] = gin.H{"rank": gameRankOf(gameID, mode, me.Score, me.UpdatedAt, me.ID), "score": me.Score}
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": data})
}

// GetGameOnline GET /api/game/:id/online —— 该游戏当前在线玩家（按连接归属 gameId）。
func GetGameOnline(c *gin.Context) {
	gameID, ok := parseGameIDParam(c)
	if !ok {
		return
	}
	if !gameExists(gameID) {
		gameAPIError(c, http.StatusNotFound, "GAME_NOT_FOUND", "game not found")
		return
	}
	players := gameHub.OnlinePlayers(gameID)
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
		"gameId":  gameID,
		"count":   len(players),
		"players": players,
	}})
}

// GetGameSave GET /api/game/:id/save?slot= —— 读取当前用户在该游戏的云存档。
func GetGameSave(c *gin.Context) {
	gameID, ok := parseGameIDParam(c)
	if !ok {
		return
	}
	slot := strings.TrimSpace(c.DefaultQuery("slot", "default"))
	if slot == "" {
		slot = "default"
	}
	if !validGameMode(slot) {
		gameAPIError(c, http.StatusBadRequest, "INVALID_PARAM", "slot is invalid")
		return
	}
	if !gameExists(gameID) {
		gameAPIError(c, http.StatusNotFound, "GAME_NOT_FOUND", "game not found")
		return
	}
	userID := c.GetUint("userID")
	if userID == 0 {
		gameAPIError(c, http.StatusUnauthorized, "UNAUTHORIZED", "unauthorized")
		return
	}
	var row models.GameSave
	err := database.DB.Where("user_id = ? AND game_id = ? AND slot = ?", userID, gameID, slot).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
			"gameId": gameID, "slot": slot, "revision": 0, "schemaVersion": 0, "updatedAt": 0, "data": nil,
		}})
		return
	}
	if err != nil {
		gameAPIError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to load save")
		return
	}
	data := json.RawMessage(row.DataJSON)
	if !json.Valid(data) {
		data = json.RawMessage("{}")
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
		"gameId":        gameID,
		"slot":          slot,
		"revision":      row.Revision,
		"schemaVersion": row.SchemaVersion,
		"updatedAt":     row.UpdatedAt,
		"data":          data,
	}})
}

// PutGameSave PUT /api/game/:id/save —— 写入云存档（baseRevision 乐观锁 + 1MB 限额）。
func PutGameSave(c *gin.Context) {
	gameID, ok := parseGameIDParam(c)
	if !ok {
		return
	}
	var req struct {
		Slot          string          `json:"slot"`
		Data          json.RawMessage `json:"data"`
		BaseRevision  *int64          `json:"baseRevision"`
		SchemaVersion int             `json:"schemaVersion"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		gameAPIError(c, http.StatusBadRequest, "INVALID_PARAM", "invalid request body")
		return
	}
	slot := strings.TrimSpace(req.Slot)
	if slot == "" {
		slot = "default"
	}
	if !validGameMode(slot) {
		gameAPIError(c, http.StatusBadRequest, "INVALID_PARAM", "slot is invalid")
		return
	}
	if len(req.Data) == 0 || !json.Valid(req.Data) {
		gameAPIError(c, http.StatusBadRequest, "INVALID_PARAM", "data is required")
		return
	}
	if len(req.Data) > gameSaveMaxBytes {
		gameAPIError(c, http.StatusRequestEntityTooLarge, "SAVE_TOO_LARGE", "save data exceeds 1MB")
		return
	}
	base := int64(0)
	if req.BaseRevision != nil {
		base = *req.BaseRevision
	}
	if base < 0 {
		gameAPIError(c, http.StatusBadRequest, "INVALID_PARAM", "baseRevision is invalid")
		return
	}
	schemaVersion := req.SchemaVersion
	if schemaVersion <= 0 {
		schemaVersion = 1
	}
	if !gameExists(gameID) {
		gameAPIError(c, http.StatusNotFound, "GAME_NOT_FOUND", "game not found")
		return
	}
	userID := c.GetUint("userID")
	if userID == 0 {
		gameAPIError(c, http.StatusUnauthorized, "UNAUTHORIZED", "unauthorized")
		return
	}

	now := time.Now().UnixMilli()
	conflict := false
	var conflictRevision, conflictUpdatedAt int64
	err := database.DB.Transaction(func(tx *gorm.DB) error {
		var row models.GameSave
		err := tx.Where("user_id = ? AND game_id = ? AND slot = ?", userID, gameID, slot).First(&row).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			if base != 0 {
				conflict = true
				return errGameSaveConflict
			}
			row = models.GameSave{
				UserID: userID, GameID: gameID, Slot: slot, DataJSON: string(req.Data),
				SchemaVersion: schemaVersion, Revision: 1, UpdatedAt: now,
			}
			if createErr := tx.Create(&row).Error; createErr != nil {
				var cur models.GameSave
				if qerr := tx.Where("user_id = ? AND game_id = ? AND slot = ?", userID, gameID, slot).First(&cur).Error; qerr == nil {
					conflict = true
					conflictRevision, conflictUpdatedAt = cur.Revision, cur.UpdatedAt
					return errGameSaveConflict
				}
				return createErr
			}
			return nil
		}
		if err != nil {
			return err
		}
		if row.Revision != base {
			conflict = true
			conflictRevision, conflictUpdatedAt = row.Revision, row.UpdatedAt
			return errGameSaveConflict
		}
		res := tx.Model(&models.GameSave{}).
			Where("user_id = ? AND game_id = ? AND slot = ? AND revision = ?", userID, gameID, slot, base).
			Updates(map[string]interface{}{
				"data_json":      string(req.Data),
				"schema_version": schemaVersion,
				"revision":       base + 1,
				"updated_at":     now,
			})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			conflict = true
			conflictRevision, conflictUpdatedAt = row.Revision, row.UpdatedAt
			return errGameSaveConflict
		}
		return nil
	})
	if errors.Is(err, errGameSaveConflict) || conflict {
		c.JSON(http.StatusConflict, gin.H{
			"code":    1,
			"error":   "SAVE_CONFLICT",
			"message": "cloud save revision conflict",
			"data":    gin.H{"revision": conflictRevision, "updatedAt": conflictUpdatedAt},
		})
		return
	}
	if err != nil {
		gameAPIError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "failed to save")
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
		"gameId": gameID, "slot": slot, "revision": base + 1, "updatedAt": now,
	}})
}
