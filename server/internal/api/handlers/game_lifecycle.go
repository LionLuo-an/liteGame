package handlers

import (
	"archive/zip"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"
)

// Serialize removal with game-specific writes, including WebSocket frames.
var lifecycle sync.RWMutex

func GuardGameWrites(c *gin.Context) {
	if c.Request.Method != "GET" && (strings.HasPrefix(c.FullPath(), "/api/game/") || c.FullPath() == "/api/user/playtime" || c.FullPath() == "/api/games/:id" && c.Request.Method == "PUT") {
		lifecycle.RLock()
		defer lifecycle.RUnlock()
	}
	c.Next()
}

var playerTables = map[string]any{
	"scores": &models.GameScore{}, "saves": &models.GameSave{}, "cloud": &models.UserCloudGameSave{},
	"results": &models.GameOutcome{}, "profiles": &models.GameProfile{}, "friends": &models.GameFriend{},
	"interactions": &models.GameInteraction{}, "daily": &models.GameDailyRecord{}, "broadcasts": &models.GameBroadcast{}, "romStats": &models.SubGameStat{},
}

type dataReport struct {
	models.GameArchive
	Counts map[string]int64 `json:"counts"`
	Total  int64            `json:"total"`
}

func scanGameData(db *gorm.DB) (map[uint]*dataReport, error) {
	result := map[uint]*dataReport{}
	var archives []models.GameArchive
	if err := db.Where("purged=false AND game_id NOT IN (SELECT id FROM games)").Find(&archives).Error; err != nil {
		return nil, err
	}
	for _, a := range archives {
		result[a.GameID] = &dataReport{GameArchive: a, Counts: map[string]int64{}}
	}
	for key, model := range playerTables {
		var rows []struct {
			GameID uint
			N      int64
		}
		if err := db.Model(model).Select("game_id,count(*) AS n").Where("game_id>0 AND game_id NOT IN (SELECT id FROM games)").Group("game_id").Scan(&rows).Error; err != nil {
			return nil, err
		}
		for _, row := range rows {
			r := result[row.GameID]
			if r == nil {
				r = &dataReport{GameArchive: models.GameArchive{GameID: row.GameID}, Counts: map[string]int64{}}
				result[row.GameID] = r
			}
			r.Counts[key] = row.N
			r.Total += row.N
		}
	}
	return result, legacyGameKeys(db, 0, result)
}
func ScanGameData(c *gin.Context) {
	var rows map[uint]*dataReport
	err := database.DB.Transaction(func(tx *gorm.DB) error { var err error; rows, err = scanGameData(tx); return err })
	if err != nil {
		c.JSON(500, gin.H{"error": "扫描失败"})
		return
	}
	c.JSON(200, gin.H{"games": rows})
}
func eraseGameData(tx *gorm.DB, id uint) error {
	for _, model := range playerTables {
		if err := tx.Where("game_id=?", id).Delete(model).Error; err != nil {
			return err
		}
	}
	if err := legacyGameKeys(tx, id, nil); err != nil {
		return err
	}
	return tx.Clauses(clause.OnConflict{UpdateAll: true}).Create(&models.GameArchive{GameID: id, Purged: true}).Error
}
func PurgeGameData(c *gin.Context) {
	id, ok := parseGameIDParam(c)
	if !ok {
		return
	}
	var body struct {
		Confirm uint
		Total   int64
	}
	if c.ShouldBindJSON(&body) != nil || body.Confirm != id {
		c.JSON(400, gin.H{"error": "请确认游戏 ID"})
		return
	}
	lifecycle.Lock()
	defer lifecycle.Unlock()
	err := database.DB.Transaction(func(tx *gorm.DB) error {
		rows, err := scanGameData(tx)
		if err != nil {
			return err
		}
		if rows[id] == nil || rows[id].Total != body.Total {
			return gorm.ErrRecordNotFound
		}
		return eraseGameData(tx, id)
	})
	if err != nil {
		c.JSON(409, gin.H{"error": "未清理，请重新扫描并确认"})
		return
	}
	disconnectGame(id)
	c.JSON(200, gin.H{"id": id})
}

func disconnectGame(id uint) {
	gameHub.mu.Lock()
	for p := range gameHub.connsByGame[id] {
		p.close()
	}
	delete(gameHub.connsByGame, id)
	delete(gameHub.rooms, id)
	delete(gameHub.matchQueues, id)
	gameHub.mu.Unlock()
	gameWSTickets.mu.Lock()
	for k, v := range gameWSTickets.entries {
		if v.GameID == id {
			delete(gameWSTickets.entries, k)
		}
	}
	gameWSTickets.mu.Unlock()
}
func releaseMount(path string) {
	if path == "" {
		return
	}
	full := resolveGamePath(path)
	gameManifestCache.Lock()
	delete(gameManifestCache.entries, full)
	gameManifestCache.Unlock()
	// Never remove external mounts, the games root, or a shared directory.
	if !filepath.IsLocal(path) || filepath.Clean(path) == "." || filepath.Base(path) != path {
		return
	}
	var games []models.Game
	if database.DB.Select("mount_path").Find(&games).Error != nil {
		return
	}
	for _, g := range games {
		other := resolveGamePath(g.MountPath)
		if strings.EqualFold(full, other) || strings.HasPrefix(strings.ToLower(other), strings.ToLower(full)+string(os.PathSeparator)) {
			return
		}
	}
	if err := os.RemoveAll(full); err != nil {
		log.Printf("game files retained: %v", err)
	}
}

func DeleteGame(c *gin.Context) {
	id, ok := parseGameIDParam(c)
	if !ok {
		return
	}
	purge := c.Query("purge") == "true"
	lifecycle.Lock()
	defer lifecycle.Unlock()
	var game models.Game
	err := database.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.First(&game, id).Error; err != nil {
			return err
		}
		if purge {
			if err := eraseGameData(tx, id); err != nil {
				return err
			}
		} else {
			if err := tx.Create(&models.GameArchive{GameID: id, Name: game.Name, GameType: game.GameType}).Error; err != nil {
				return err
			}
		}
		return tx.Delete(&game).Error
	})
	if errors.Is(err, gorm.ErrRecordNotFound) {
		c.JSON(http.StatusNotFound, gin.H{"error": "游戏不存在"})
		return
	}
	if err != nil {
		c.JSON(500, gin.H{"error": "删除失败，数据库操作已回滚"})
		return
	}
	disconnectGame(id)
	releaseMount(game.MountPath)
	c.JSON(200, gin.H{"id": id, "purged": purge})
}

// ReplaceGamePackage stages the complete package before switching the database pointer.
func ReplaceGamePackage(c *gin.Context) {
	id, ok := parseGameIDParam(c)
	if !ok {
		return
	}
	restore := c.Query("restore") == "true"
	file, _, err := c.Request.FormFile("file")
	if err != nil {
		c.JSON(400, gin.H{"error": "请选择 ZIP 文件"})
		return
	}
	defer file.Close()
	size, err := file.Seek(0, io.SeekEnd)
	if err != nil {
		c.JSON(400, gin.H{"error": "无法读取文件"})
		return
	}
	z, err := zip.NewReader(file, size)
	if err != nil {
		c.JSON(400, gin.H{"error": "无效 ZIP 文件"})
		return
	}
	root := resolveGamePath("")
	if os.MkdirAll(root, 0755) != nil {
		c.JSON(500, gin.H{"error": "无法创建游戏目录"})
		return
	}
	dir, err := os.MkdirTemp(root, "game_")
	if err != nil {
		c.JSON(500, gin.H{"error": "无法创建临时目录"})
		return
	}
	committed := false
	defer func() {
		if !committed {
			os.RemoveAll(dir)
		}
	}()
	if err := stageH5(z, dir); err != nil {
		c.JSON(400, gin.H{"error": err.Error()})
		return
	}
	lifecycle.Lock()
	defer lifecycle.Unlock()
	var game models.Game
	var previous string
	err = database.DB.Transaction(func(tx *gorm.DB) error {
		if restore {
			var saved models.GameArchive
			if err := tx.Where("game_id=? AND purged=false", id).First(&saved).Error; err != nil {
				return err
			}
			if !isLocalH5(saved.GameType) {
				return errors.New("unsupported game type")
			}
			game = models.Game{ID: id, Name: saved.Name, GameType: "H5", MountPath: filepath.Base(dir)}
			if err := tx.Create(&game).Error; err != nil {
				return err
			}
			return tx.Delete(&saved).Error
		}
		if err := tx.First(&game, id).Error; err != nil {
			return err
		}
		if !isLocalH5(game.GameType) && !supportsGameNetplay(game.MountPath) {
			return errors.New("unsupported game type")
		}
		previous = game.MountPath
		game.MountPath = filepath.Base(dir)
		return tx.Model(&game).Update("mount_path", game.MountPath).Error
	})
	if err != nil {
		c.JSON(409, gin.H{"error": "游戏状态或类型已变化，未替换文件"})
		return
	}
	committed = true
	disconnectGame(id)
	releaseMount(previous)
	c.JSON(200, gin.H{"id": id})
}

func isLocalH5(t string) bool {
	switch strings.ToUpper(t) {
	case "", "H5", "WEB", "H5_GAME", "HTML5", "WEB_GAME":
		return true
	}
	return false
}

func stageH5(z *zip.Reader, dir string) error {
	bad := errors.New("请选择单个 H5 游戏包，根目录或 game_files 中需有非空 index.html")
	prefix := ""
	found := false
	for _, f := range z.File {
		name := f.Name
		if f.FileInfo().IsDir() || strings.HasPrefix(name, "__MACOSX/") {
			continue
		}
		if !fs.ValidPath(name) || !filepath.IsLocal(name) || strings.ContainsAny(name, "\\:") || !f.Mode().IsRegular() {
			return bad
		}
		if path.Base(name) != "index.html" || f.UncompressedSize64 == 0 {
			continue
		}
		parent := strings.TrimSuffix(name, "index.html")
		if !found || len(parent) < len(prefix) {
			prefix = parent
			found = true
		}
	}
	if !found || (prefix != "" && prefix != "game_files/" && !strings.HasSuffix(prefix, "/game_files/") && strings.Count(prefix, "/") != 1) {
		return bad
	}
	for _, f := range z.File {
		if f.FileInfo().IsDir() || strings.HasPrefix(f.Name, "__MACOSX/") {
			continue
		}
		if !strings.HasPrefix(f.Name, prefix) {
			if path.Base(f.Name) == "index.html" {
				return bad
			}
			continue
		}
		target := filepath.Join(dir, filepath.FromSlash(strings.TrimPrefix(f.Name, prefix)))
		if err := os.MkdirAll(filepath.Dir(target), 0755); err != nil {
			return bad
		}
		src, err := f.Open()
		if err != nil {
			return bad
		}
		dst, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
		if err != nil {
			src.Close()
			return bad
		}
		_, copyErr := io.Copy(dst, src)
		src.Close()
		if err := dst.Close(); err != nil || copyErr != nil {
			return bad
		}
	}
	return nil
}

// Legacy cloud snapshots can contain multiple games. Preserve unrelated values
// byte-for-byte at the JSON value level, including large integer identifiers.
func legacyGameKeys(db *gorm.DB, purge uint, reports map[uint]*dataReport) error {
	var prefs []models.UserPreference
	if err := db.Where("key=?", legacyCloudSaveKey).Find(&prefs).Error; err != nil {
		return err
	}
	if len(prefs) == 0 {
		return nil
	}
	var ids []uint
	if err := db.Model(&models.Game{}).Pluck("id", &ids).Error; err != nil {
		return err
	}
	live := map[uint]bool{}
	for _, id := range ids {
		live[id] = true
	}
	for _, pref := range prefs {
		var values map[string]json.RawMessage
		if json.Unmarshal([]byte(pref.Value), &values) != nil {
			continue
		}
		const mapping = "litegame_h5_key_map"
		var original any
		_ = json.Unmarshal(values[mapping], &original)
		mapped := decodeKeyMap(original)
		changed := false
		mapChanged := false
		for k := range values {
			if k == mapping || cloudSaveSystemKey(k) {
				continue
			}
			id, _ := parseGameIDFromSaveKey(k)
			if id == 0 {
				v, e := strconv.ParseUint(mapped[k], 10, 32)
				if e != nil {
					continue
				}
				id = uint(v)
			}
			if id == 0 {
				continue
			}
			if purge != 0 {
				if id != purge {
					continue
				}
				delete(values, k)
				if _, ok := mapped[k]; ok {
					delete(mapped, k)
					mapChanged = true
				}
				changed = true
			} else if !live[id] {
				if reports[id] == nil {
					reports[id] = &dataReport{GameArchive: models.GameArchive{GameID: id}, Counts: map[string]int64{}}
				}
				reports[id].Counts["legacy"]++
				reports[id].Total++
			}
		}
		if !changed {
			continue
		}
		if mapChanged {
			raw, err := json.Marshal(mapped)
			if err != nil {
				return err
			}
			if _, ok := original.(string); ok {
				raw, _ = json.Marshal(string(raw))
			}
			values[mapping] = raw
		}
		raw, err := json.Marshal(values)
		if err != nil {
			return err
		}
		if err := db.Model(&pref).Update("value", string(raw)).Error; err != nil {
			return err
		}
	}
	return nil
}
