package handlers

import (
	"net/http"
	"sort"
	"strings"

	"lite-game-go/internal/database"
	"lite-game-go/internal/models"

	"github.com/gin-gonic/gin"
)

// 针对前端所需数据结构的响应载体
type PlayTimeRank struct {
	ID       uint    `json:"id"`
	Nickname string  `json:"nickname"`
	PlayTime float64 `json:"playTime"`
}

type HotGameRank struct {
	ID             uint    `json:"id"`
	GameID         uint    `json:"game_id"`
	Name           string  `json:"name"`
	CollectionName string  `json:"collection_name,omitempty"`
	GameType       string  `json:"game_type"`
	Score          float64 `json:"score"`
	Players        int     `json:"players"`
}

// GetPlayTimeLeaderboard 获取玩家总时长排行榜 (Top 50)
func GetPlayTimeLeaderboard(c *gin.Context) {
	var users []models.User
	if err := database.DB.Where("total_play_time > ?", 0).Order("total_play_time desc").Limit(50).Find(&users).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to fetch playtime leaderboard"})
		return
	}

	ranks := make([]PlayTimeRank, 0)
	for _, u := range users {
		name := u.Nickname
		if name == "" {
			name = u.Username
		}
		ranks = append(ranks, PlayTimeRank{
			ID:       u.ID,
			Nickname: name,
			PlayTime: u.TotalPlayTime,
		})
	}

	c.JSON(http.StatusOK, ranks)
}

// GetHotGamesLeaderboard 获取热门游戏排行榜 (Top 50，模拟器合集按独立子 ROM 展现)
func GetHotGamesLeaderboard(c *gin.Context) {
	ranks := make([]HotGameRank, 0)

	// 1. 获取所有非隐藏的游戏 map
	var allGames []models.Game
	if err := database.DB.Where("is_hidden = ?", 0).Find(&allGames).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to fetch hot games leaderboard"})
		return
	}

	gameMap := make(map[uint]models.Game)
	for _, g := range allGames {
		gameMap[g.ID] = g
	}

	// 2. 获取所有的子 ROM 热度记录 (Top 50)
	var subStats []models.SubGameStat
	database.DB.Where("hot_time > ?", 0).Order("hot_time desc").Limit(50).Find(&subStats)

	hasSubStatsMap := make(map[uint]bool)

	for _, sub := range subStats {
		parentGame, exists := gameMap[sub.GameID]
		if !exists || parentGame.IsHidden == 1 {
			continue
		}
		hasSubStatsMap[sub.GameID] = true

		ranks = append(ranks, HotGameRank{
			ID:             sub.ID,
			GameID:         sub.GameID,
			Name:           sub.CleanName,
			CollectionName: parentGame.Name,
			GameType:       parentGame.GameType,
			Score:          sub.HotTime,
			Players:        int(sub.HotTime/2.5) + 1,
		})
	}

	// 3. 处理 H5 游戏以及没有具体子 ROM 记录的模拟器合集
	for _, g := range allGames {
		if g.HotTime <= 0 {
			continue
		}
		rawType := strings.ToUpper(g.GameType)
		isH5 := rawType == "" || rawType == "H5" || rawType == "WEB" || rawType == "HTML5" || rawType == "WEB_GAME"

		if isH5 || !hasSubStatsMap[g.ID] {
			ranks = append(ranks, HotGameRank{
				ID:             g.ID * 100000,
				GameID:         g.ID,
				Name:           g.Name,
				CollectionName: "",
				GameType:       g.GameType,
				Score:          g.HotTime,
				Players:        int(g.HotTime/2.5) + 1,
			})
		}
	}

	// 4. 按 HotTime (Score) 降序排序
	sort.Slice(ranks, func(i, j int) bool {
		return ranks[i].Score > ranks[j].Score
	})

	// 5. 截取 Top 50
	if len(ranks) > 50 {
		ranks = ranks[:50]
	}

	c.JSON(http.StatusOK, ranks)
}