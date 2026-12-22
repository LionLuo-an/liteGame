package models

import (
	"database/sql/driver"
	"encoding/json"
	"errors"
	"github.com/golang-jwt/jwt/v5"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"time"
)

type Claims struct {
	ID       uint   `json:"id"`
	Username string `json:"username"`
	Role     string `json:"role"`
	jwt.RegisteredClaims
}

// User 用户表
type User struct {
	ID                  uint    `gorm:"primaryKey;autoIncrement" json:"id"`
	Username            string  `gorm:"unique;not null" json:"username"`
	Password            string  `gorm:"not null" json:"-"`
	Nickname            string  `gorm:"type:text" json:"nickname"`
	Avatar              string  `gorm:"type:text" json:"avatar"`
	Role                string  `gorm:"type:text" json:"role"`
	TotalPlayTime       float64 `gorm:"default:0" json:"total_play_time"`
	CategoryPermissions string  `gorm:"type:text;default:'[]'" json:"category_permissions"`
	AllowedPlayTime     string  `gorm:"type:text;default:''" json:"allowed_play_time"`
	IsMuted             int     `gorm:"default:0" json:"is_muted"`
	CreatedAt           int64   `json:"created_at"`
	UpdatedAt           int64   `json:"updated_at"`
}

// Game 游戏表
type Game struct {
	ID             uint    `gorm:"primaryKey;autoIncrement" json:"id"`
	Name           string  `gorm:"type:text" json:"name"`
	CoverPath      string  `gorm:"type:text" json:"cover_path"`
	CoverIsAuto    int     `gorm:"default:0" json:"cover_is_auto"` // 1=系统自动生成的文字封面，0=真实封面/无封面
	MountPath      string  `gorm:"type:text" json:"mount_path"`
	CategoryID     uint    `json:"category_id"`
	SortOrder      int     `gorm:"default:0" json:"sort_order"`
	IsHidden       int     `gorm:"default:0" json:"is_hidden"`
	IsLandscape    int     `gorm:"default:0" json:"is_landscape"`
	Tag            string  `gorm:"type:text;default:'default'" json:"tag"` // default, hot, new
	HotTime        float64 `gorm:"default:0" json:"hot_time"`
	GameType       string  `gorm:"type:text;default:'H5'" json:"game_type"` // H5, GBA, FC, SNES, GB, GBC, MD, N64, NDS, ARCADE, DOS, WS, NGP, GG, SMS, A2600, A7800, LYNX, PSX, SATURN, SEGACD, SEGA32X, MAME, PCE, VB, 3DO, A5200, COLECO, PCFX, JAGUAR, FLASH
	CreatedAt      int64   `json:"created_at"`
	UpdatedAt      int64   `json:"updated_at"`
	NetplayEnabled bool    `gorm:"-" json:"netplay_enabled"`
}

// Category 游戏分类表
type Category struct {
	ID        uint   `gorm:"primaryKey;autoIncrement" json:"id"`
	Name      string `gorm:"type:text" json:"name"`
	SortOrder int    `gorm:"default:0" json:"sort_order"`
	CreatedAt int64  `json:"created_at"`
	UpdatedAt int64  `json:"updated_at"`
}

// Setting 系统设置
type Setting struct {
	Key   string `gorm:"primaryKey" json:"key"`
	Value string `gorm:"type:text" json:"value"`
}

// UserPreference 用户偏好设置
type UserPreference struct {
	UserID    uint   `gorm:"primaryKey" json:"user_id"`
	Key       string `gorm:"primaryKey" json:"key"`
	Value     string `gorm:"type:text" json:"value"`
	UpdatedAt int64  `json:"updated_at"`
}

// UserSaveBackup 用户存档手动备份表
type UserSaveBackup struct {
	ID        uint   `gorm:"primaryKey;autoIncrement" json:"id"`
	UserID    uint   `gorm:"index" json:"user_id"`
	Title     string `gorm:"type:text" json:"title"`
	Data      string `gorm:"type:text" json:"data"` // 存储 LocalStorage 的 JSON 字符串
	CreatedAt int64  `json:"created_at"`
}

// UserCloudGameSave 每个用户、每个游戏独立保存一份 H5/模拟器键值快照。
type UserCloudGameSave struct {
	UserID    uint   `gorm:"primaryKey;autoIncrement:false;uniqueIndex:idx_user_cloud_game_save,priority:1" json:"user_id"`
	GameID    uint   `gorm:"primaryKey;autoIncrement:false;uniqueIndex:idx_user_cloud_game_save,priority:2;index" json:"game_id"`
	DataJSON  string `gorm:"type:text;not null" json:"data"`
	UpdatedAt int64  `json:"updated_at"`
}

// JSONMap 用于处理 JSON 字段的辅助类型
type JSONMap map[string]interface{}

func (j JSONMap) Value() (driver.Value, error) {
	return json.Marshal(j)
}

func (j *JSONMap) Scan(value interface{}) error {
	bytes, ok := value.([]byte)
	if !ok {
		return errors.New("type assertion to []byte failed")
	}
	return json.Unmarshal(bytes, &j)
}

// ChatMessage 聊天记录表
type ChatMessage struct {
	ID        uint   `gorm:"primaryKey;autoIncrement" json:"id"`
	UserID    uint   `json:"user_id"`
	Username  string `json:"username"`
	Nickname  string `json:"nickname"`
	Avatar    string `json:"avatar"` // 👈 新增字段，用于广播时带上头像
	Content   string `json:"content"`
	Timestamp int64  `json:"timestamp"`
}

// SubGameStat 模拟器子 ROM 游玩热度记录表
type SubGameStat struct {
	ID        uint    `gorm:"primaryKey;autoIncrement" json:"id"`
	GameID    uint    `gorm:"index" json:"game_id"`
	RomName   string  `gorm:"type:text;index" json:"rom_name"`
	CleanName string  `gorm:"type:text" json:"clean_name"`
	HotTime   float64 `gorm:"default:0" json:"hot_time"`
}

// GameChangeState 游戏列表变更游标，用于前端增量同步
type GameChangeState struct {
	GameID    uint   `gorm:"primaryKey" json:"game_id"`
	Action    string `gorm:"type:text;default:'upsert'" json:"action"`
	ChangedAt int64  `gorm:"index" json:"changed_at"`
}

// GameScore 通用游戏分数（按 gameId + mode + user 隔离，每人每模式只保留最高分）
type GameScore struct {
	ID        uint    `gorm:"primaryKey;autoIncrement" json:"id"`
	GameID    uint    `gorm:"not null;uniqueIndex:idx_game_scores_user,priority:1" json:"game_id"`
	UserID    uint    `gorm:"not null;uniqueIndex:idx_game_scores_user,priority:3" json:"user_id"`
	Mode      string  `gorm:"type:text;not null;default:'default';uniqueIndex:idx_game_scores_user,priority:2" json:"mode"`
	Score     float64 `gorm:"not null" json:"score"`
	Extra     string  `gorm:"type:text;default:'{}'" json:"extra"`
	CreatedAt int64   `json:"created_at"`
	UpdatedAt int64   `json:"updated_at"`
}

// GameSave 通用云存档（按 user + game + slot 隔离，revision 乐观锁）
type GameSave struct {
	UserID        uint   `gorm:"primaryKey"`
	GameID        uint   `gorm:"primaryKey;index:idx_game_saves_game,priority:1"`
	Slot          string `gorm:"primaryKey;type:text;default:'default'"`
	DataJSON      string `gorm:"type:text;not null"`
	SchemaVersion int    `gorm:"default:1"`
	Revision      int64  `gorm:"default:1"`
	UpdatedAt     int64  `gorm:"index:idx_game_saves_game,priority:2"`
}

func (g *Game) BeforeCreate(tx *gorm.DB) error {
	now := time.Now().UnixMilli()
	if g.CreatedAt == 0 {
		g.CreatedAt = now
	}
	g.UpdatedAt = now
	return nil
}

func (g *Game) BeforeUpdate(tx *gorm.DB) error {
	g.UpdatedAt = time.Now().UnixMilli()
	return nil
}

func (g *Game) AfterCreate(tx *gorm.DB) error {
	return g.recordChange(tx, "upsert")
}

func (g *Game) AfterUpdate(tx *gorm.DB) error {
	return g.recordChange(tx, "upsert")
}

func (g *Game) AfterDelete(tx *gorm.DB) error {
	return g.recordChange(tx, "delete")
}

func (c *Category) BeforeCreate(tx *gorm.DB) error {
	now := time.Now().UnixMilli()
	if c.CreatedAt == 0 {
		c.CreatedAt = now
	}
	c.UpdatedAt = now
	return nil
}

func (c *Category) BeforeUpdate(tx *gorm.DB) error {
	c.UpdatedAt = time.Now().UnixMilli()
	return nil
}

func (g *Game) recordChange(tx *gorm.DB, action string) error {
	if g.ID == 0 {
		return nil
	}

	change := GameChangeState{
		GameID:    g.ID,
		Action:    action,
		ChangedAt: time.Now().UnixMilli(),
	}

	return tx.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "game_id"}},
		DoUpdates: clause.AssignmentColumns([]string{"action", "changed_at"}),
	}).Create(&change).Error
}

// JSON 字段名沿用 Go 默认大写（Provider/Model/Active），
// 与 Assistant.jsx / ConversationHistory.jsx 的读取保持一致。
type AIChannel struct {
	ID       uint   `gorm:"primaryKey;autoIncrement"`
	UserID   uint   `gorm:"index;not null" json:"-"`
	Provider string `gorm:"index;not null"`
	Model    string
	Secret   []byte `json:"-"`
	Active   bool
}

type AIConversation struct {
	ID         uint   `gorm:"primaryKey" json:"id"`
	UserID     uint   `gorm:"index" json:"-"`
	Title      string `json:"title"`
	UpdatedAt  int64  `gorm:"autoUpdateTime:milli" json:"updatedAt"`
	Revision   uint   `json:"revision"`
	Rounds     int    `json:"rounds"`
	Compressed int    `json:"compressed"`
	Summary    string `json:"-"`
}

// Keep completed pairs so a failed response cannot leave an orphan prompt.
type AIExchange struct {
	ConversationID uint `gorm:"primaryKey;autoIncrement:false"`
	Position       int  `gorm:"primaryKey;autoIncrement:false"`
	Question       string
	Answer         string
}

// GameOutcome stores a host-reported result for one participant.
type GameOutcome struct {
	ID        uint      `json:"id" gorm:"primaryKey"`
	GameID    uint      `json:"gameId" gorm:"index:idx_outcome_owner"`
	UserID    uint      `json:"userId" gorm:"index:idx_outcome_owner"`
	HostID    uint      `json:"hostId"`
	Mode      string    `json:"mode"`
	Outcome   string    `json:"outcome"`
	CreatedAt time.Time `json:"createdAt"`
}

// GameArchive reserves a removed game ID. Purged IDs retain no player data.
type GameArchive struct {
	GameID   uint   `gorm:"primaryKey;autoIncrement:false" json:"id"`
	Name     string `json:"name"`
	GameType string `json:"gameType"`
	Purged   bool   `json:"purged"`
}
