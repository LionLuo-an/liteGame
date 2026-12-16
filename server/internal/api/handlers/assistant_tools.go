package handlers

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"lite-game-go/internal/config"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"
)

type scope struct{ Kind, Path, File, Hash string }

type dbGameChange struct {
	ID      uint                       `json:"id"`
	Changes map[string]json.RawMessage `json:"changes"`
}

type dbProposal struct {
	Action  string                     `json:"action"`
	ID      uint                       `json:"id,omitempty"`
	IDs     []uint                     `json:"ids,omitempty"`
	Changes map[string]json.RawMessage `json:"changes,omitempty"`
	Items   []dbGameChange             `json:"items,omitempty"`
	To      string                     `json:"to,omitempty"`
}

type proposal struct {
	Answer string      `json:"answer,omitempty"`
	Before string      `json:"before,omitempty"`
	After  string      `json:"after,omitempty"`
	From   string      `json:"from,omitempty"`
	To     string      `json:"to,omitempty"`
	DB     *dbProposal `json:"db,omitempty"`
}

type snapshot struct{ Text, Hash string }

var invalidScope = errors.New("仅支持已添加游戏目录或明确授权目录内的游戏文件，请检查路径、类型及大小")

const maxText = 64 << 10

func entryName(name string) bool {
	return filepath.IsLocal(name) && !strings.ContainsAny(name, "/\\:") && !strings.HasPrefix(name, ".") && strings.TrimSpace(name) == name && !isPrivateOrSystemFolder(name)
}

func readArchive(ctx context.Context, f *os.File, size int64) (string, error) {
	var b strings.Builder
	if strings.EqualFold(filepath.Ext(f.Name()), ".zip") {
		z, e := zip.NewReader(f, size)
		if e != nil {
			return "", errors.New("ZIP 目录读取失败，可能损坏或分卷不完整")
		}
		fmt.Fprintf(&b, "ZIP 共 %d 项，以下最多 200 项（解压后字节数）\n", len(z.File))
		for i, v := range z.File {
			if i >= 200 || b.Len() > 32000 {
				break
			}
			fmt.Fprintf(&b, "%q %d\n", v.Name, v.UncompressedSize64)
		}
		return b.String(), nil
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	var bin string
	for _, name := range []string{"7zz", "7z"} {
		if p, e := exec.LookPath(name); e == nil {
			bin = p
			break
		}
	}
	if bin == "" {
		return "", errors.New("请在服务器安装 7zz 或 7z 以查看 RAR 和 7z")
	}
	cmd := exec.CommandContext(ctx, bin, "l", "-ba", "-p-", "--", f.Name())
	out, e := cmd.StdoutPipe()
	if e != nil {
		return "", e
	}
	if e = cmd.Start(); e != nil {
		return "", errors.New("无法启动本地压缩工具")
	}
	data, e := io.ReadAll(io.LimitReader(out, maxText+1))
	if len(data) > maxText || e != nil {
		cancel()
	}
	if cmd.Wait() != nil || e != nil {
		return "", errors.New("清单过大、加密、超时或格式不受支持")
	}
	return string(data), nil
}

type dbGameRow struct {
	ID           uint   `json:"id"`
	Name         string `json:"name"`
	GameType     string `json:"game_type"`
	CategoryID   uint   `json:"category_id"`
	Category     string `json:"category,omitempty"`
	SortOrder    int    `json:"sort_order"`
	IsHidden     int    `json:"is_hidden"`
	IsLandscape  int    `json:"is_landscape"`
	Tag          string `json:"tag,omitempty"`
	MountPath    string `json:"mount_path,omitempty"`
	ResolvedPath string `json:"resolved_path,omitempty"`
}

func oneLine(s string, limit int) string {
	s = strings.Join(strings.Fields(s), " ")
	r := []rune(s)
	if len(r) > limit {
		return string(r[:limit]) + "…"
	}
	return s
}

func databaseSummary(id uint, kind string) (string, error) {
	if kind == "games" || kind == "database" {
		var cats []models.Category
		if err := database.DB.Order("sort_order asc, id asc").Find(&cats).Error; err != nil {
			return "", err
		}
		catNames := make(map[uint]string, len(cats))
		for _, c := range cats {
			catNames[c.ID] = c.Name
		}
		var total int64
		if err := database.DB.Model(&models.Game{}).Count(&total).Error; err != nil {
			return "", err
		}
		var games []models.Game
		if err := database.DB.Select("id,name,game_type,category_id,mount_path,sort_order,is_hidden,is_landscape,tag").Order("id asc").Limit(1000).Find(&games).Error; err != nil {
			return "", err
		}
		rows := make([]dbGameRow, 0, len(games))
		for _, g := range games {
			row := dbGameRow{
				ID: g.ID, Name: g.Name, GameType: g.GameType, CategoryID: g.CategoryID,
				Category: catNames[g.CategoryID], SortOrder: g.SortOrder,
				IsHidden: g.IsHidden, IsLandscape: g.IsLandscape, Tag: g.Tag, MountPath: g.MountPath,
			}
			if strings.TrimSpace(g.MountPath) != "" && (filepath.IsAbs(g.MountPath) || config.AppConfig != nil) {
				row.ResolvedPath = filepath.ToSlash(filepath.Clean(resolveGamePath(g.MountPath)))
			}
			rows = append(rows, row)
		}
		payload := gin.H{
			"说明":    "来自 LiteGame 数据库：已添加游戏、分类及挂载路径。resolved_path 为服务器解析后的实际目录或文件路径。",
			"游戏总数": total,
			"分类":    cats,
		}
		if kind == "database" {
			count := func(m any) int64 {
				var n int64
				if database.DB.Model(m).Count(&n).Error != nil {
					return 0
				}
				return n
			}
			var settings []models.Setting
			_ = database.DB.Select("key,value").Order("key asc").Limit(50).Find(&settings).Error
			safeSettings := make([]gin.H, 0, len(settings))
			for _, s := range settings {
				safeSettings = append(safeSettings, gin.H{"key": s.Key, "value": oneLine(s.Value, 120)})
			}
			payload["数据库统计"] = gin.H{
				"用户": count(&models.User{}), "分类": len(cats), "游戏": total,
				"聊天消息": count(&models.ChatMessage{}), "存档备份": count(&models.UserSaveBackup{}),
				"用户偏好": count(&models.UserPreference{}), "子游戏统计": count(&models.SubGameStat{}),
			}
			payload["系统设置"] = safeSettings
		}
		for {
			payload["列出游戏数"] = len(rows)
			if omitted := int(total) - len(rows); omitted > 0 {
				payload["已省略游戏数"] = omitted
			} else {
				delete(payload, "已省略游戏数")
			}
			payload["游戏"] = rows
			b, err := json.Marshal(payload)
			if err != nil {
				return "", err
			}
			if len(b) <= maxText {
				return string(b), nil
			}
			if len(rows) == 0 {
				return "", invalidScope
			}
			next := len(rows) * 3 / 4
			if next >= len(rows) {
				next = len(rows) - 1
			}
			rows = rows[:next]
		}
	}
	type stats struct {
		ID          uint
		Time, Bytes int64
		Valid       bool
	}
	var backups []stats
	var cloud []stats
	if e := database.DB.Model(&models.UserSaveBackup{}).Select("id, created_at AS time, length(cast(data as blob)) AS bytes, json_valid(data) AS valid").Where("user_id=?", id).Order("id desc").Limit(30).Find(&backups).Error; e != nil {
		return "", e
	}
	if e := database.DB.Model(&models.UserPreference{}).Select("updated_at AS time,length(cast(value as blob)) AS bytes,json_valid(value) AS valid").Where("user_id=? AND key=?", id, "cloud_save_localstorage").Find(&cloud).Error; e != nil {
		return "", e
	}
	data := gin.H{"云存档": cloud, "最近备份": backups, "说明": "Time 为毫秒时间戳，Valid 为 JSON 格式有效性，Bytes 为字节数"}
	b, e := json.MarshalIndent(data, "", "  ")
	return string(b), e
}

// databaseOverview 为普通对话自动注入一份紧凑的游戏库概览，避免每次都手动选择资料。
func databaseOverview(maxBytes int) string {
	if database.DB == nil || maxBytes <= 0 {
		return ""
	}
	if !database.DB.Migrator().HasTable(&models.Category{}) || !database.DB.Migrator().HasTable(&models.Game{}) {
		return ""
	}
	var cats []models.Category
	if err := database.DB.Order("sort_order asc, id asc").Find(&cats).Error; err != nil {
		return ""
	}
	var total int64
	if err := database.DB.Model(&models.Game{}).Count(&total).Error; err != nil {
		return ""
	}
	var games []models.Game
	if err := database.DB.Select("id,name,game_type,category_id,mount_path,is_hidden,is_landscape,tag").Order("id asc").Limit(1000).Find(&games).Error; err != nil {
		return ""
	}
	var b strings.Builder
	fmt.Fprintf(&b, "游戏共 %d 款，分类 %d 个。\n分类：", total, len(cats))
	for i, c := range cats {
		if i > 0 {
			b.WriteString("；")
		}
		fmt.Fprintf(&b, "%d=%s", c.ID, oneLine(c.Name, 40))
	}
	b.WriteString("\n游戏（ID | 名称 | 类型 | 分类ID | 隐藏 | 竖屏 | 标签 | 挂载路径）：\n")
	included := 0
	for _, g := range games {
		line := fmt.Sprintf("%d | %s | %s | %d | %d | %d | %s | %s\n",
			g.ID, oneLine(g.Name, 60), oneLine(g.GameType, 20), g.CategoryID, g.IsHidden, g.IsLandscape,
			oneLine(g.Tag, 20), oneLine(g.MountPath, 180))
		if b.Len()+len(line) > maxBytes {
			break
		}
		b.WriteString(line)
		included++
	}
	if omitted := int(total) - included; omitted > 0 {
		fmt.Fprintf(&b, "其余 %d 款未列出，可选择「游戏库」或「数据库」资料查看完整内容并申请修改。\n", omitted)
	}
	return b.String()
}

func sameCleanPath(a, b string) bool {
	if runtime.GOOS == "windows" {
		return strings.EqualFold(a, b)
	}
	return a == b
}

func underDataGames(p string) bool {
	if config.AppConfig == nil || strings.TrimSpace(config.AppConfig.DataDir) == "" {
		return false
	}
	base, err := filepath.Abs(filepath.Join(config.AppConfig.DataDir, "games"))
	if err != nil {
		return false
	}
	abs, err := filepath.Abs(p)
	if err != nil {
		return false
	}
	rel, err := filepath.Rel(base, abs)
	if err != nil {
		return false
	}
	return rel == "." || filepath.IsLocal(rel)
}

// gameRoots 返回数据库中已添加游戏对应的实际目录；单个 ROM 文件则授权其所在目录。
func gameRoots() []string {
	if database.DB == nil {
		return nil
	}
	var mounts []string
	if database.DB.Model(&models.Game{}).Where("mount_path <> ''").Pluck("mount_path", &mounts).Error != nil {
		return nil
	}
	seen := map[string]bool{}
	roots := make([]string, 0, len(mounts))
	for _, m := range mounts {
		m = strings.TrimSpace(m)
		if m == "" || (!filepath.IsAbs(m) && config.AppConfig == nil) {
			continue
		}
		resolved, err := filepath.Abs(filepath.Clean(resolveGamePath(m)))
		if err != nil {
			continue
		}
		real, err := filepath.EvalSymlinks(resolved)
		if err != nil || !sameCleanPath(filepath.Clean(real), resolved) {
			continue
		}
		info, err := os.Stat(resolved)
		if err != nil {
			continue
		}
		dir := resolved
		if !info.IsDir() {
			if !info.Mode().IsRegular() {
				continue
			}
			dir = filepath.Dir(resolved)
		}
		if isPrivateOrSystemFolder(dir) && !underDataGames(dir) {
			continue
		}
		key := dir
		if runtime.GOOS == "windows" {
			key = strings.ToLower(dir)
		}
		if !seen[key] {
			seen[key] = true
			roots = append(roots, dir)
		}
	}
	return roots
}

func assistantRoots() []string {
	seen := map[string]bool{}
	roots := make([]string, 0)
	add := func(p string) {
		if strings.TrimSpace(p) == "" {
			return
		}
		cleaned := filepath.ToSlash(filepath.Clean(filepath.FromSlash(p)))
		key := cleaned
		if runtime.GOOS == "windows" {
			key = strings.ToLower(cleaned)
		}
		if !seen[key] {
			seen[key] = true
			roots = append(roots, cleaned)
		}
	}
	for _, r := range collectRootPaths(false) {
		add(r)
	}
	for _, r := range gameRoots() {
		add(r)
	}
	return roots
}

// assistantPath 允许访问显式授权目录，以及数据库中已添加游戏的目录。
func assistantPath(raw string) (string, error) {
	denied := errors.New("仅允许访问已添加游戏的目录或显式授权目录，不能使用符号链接")
	roots := assistantRoots()
	if len(roots) == 0 || !filepath.IsAbs(raw) || hasPathTraversalSegment(raw) {
		return "", denied
	}
	p := filepath.Clean(raw)
	real, err := filepath.EvalSymlinks(p)
	if err != nil || !sameCleanPath(filepath.Clean(real), p) {
		return "", denied
	}
	if isPrivateOrSystemFolder(p) && !underDataGames(p) {
		return "", denied
	}
	for _, root := range roots {
		rel, e := filepath.Rel(root, p)
		if e == nil && (rel == "." || filepath.IsLocal(rel)) {
			return p, nil
		}
	}
	return "", denied
}

func pathInRoots(target string, roots []string) bool {
	normalizedTarget := filepath.ToSlash(filepath.Clean(target))
	for _, root := range roots {
		normalizedRoot := filepath.ToSlash(filepath.Clean(root))
		if len(normalizedRoot) == 2 && normalizedRoot[1] == ':' {
			normalizedRoot += "/"
		}
		if runtime.GOOS == "windows" {
			t, r := strings.ToLower(normalizedTarget), strings.ToLower(normalizedRoot)
			if t == r || t == strings.TrimSuffix(r, "/") {
				return true
			}
			if strings.HasSuffix(r, "/") {
				if strings.HasPrefix(t, r) {
					return true
				}
			} else if strings.HasPrefix(t, r+"/") {
				return true
			}
		} else if normalizedTarget == normalizedRoot || normalizedTarget == strings.TrimSuffix(normalizedRoot, "/") ||
			strings.HasPrefix(normalizedTarget, strings.TrimSuffix(normalizedRoot, "/")+"/") {
			return true
		}
	}
	return false
}

func validateGameChanges(id uint, changes map[string]json.RawMessage) error {
	if id == 0 || len(changes) == 0 {
		return invalidScope
	}
	var g models.Game
	if database.DB.First(&g, id).Error != nil {
		return invalidScope
	}
	for key, raw := range changes {
		switch key {
		case "name":
			var v string
			if json.Unmarshal(raw, &v) != nil || !validTitle(v) {
				return invalidScope
			}
		case "category_id":
			var v uint
			if json.Unmarshal(raw, &v) != nil {
				return invalidScope
			}
			if v != 0 {
				var n int64
				if database.DB.Model(&models.Category{}).Where("id = ?", v).Count(&n).Error != nil || n == 0 {
					return invalidScope
				}
			}
		case "is_hidden", "is_landscape":
			var v int
			if json.Unmarshal(raw, &v) != nil || (v != 0 && v != 1) {
				return invalidScope
			}
		case "tag":
			var v string
			if json.Unmarshal(raw, &v) != nil || utf8.RuneCountInString(strings.TrimSpace(v)) > 20 {
				return invalidScope
			}
		case "sort_order":
			var v int
			if json.Unmarshal(raw, &v) != nil {
				return invalidScope
			}
		default:
			return invalidScope
		}
	}
	return nil
}

func validateCategoryChanges(id uint, changes map[string]json.RawMessage) error {
	if id == 0 || len(changes) == 0 {
		return invalidScope
	}
	var c models.Category
	if database.DB.First(&c, id).Error != nil {
		return invalidScope
	}
	for key, raw := range changes {
		switch key {
		case "name":
			var v string
			if json.Unmarshal(raw, &v) != nil || !validTitle(v) {
				return invalidScope
			}
		case "sort_order":
			var v int
			if json.Unmarshal(raw, &v) != nil {
				return invalidScope
			}
		default:
			return invalidScope
		}
	}
	return nil
}

// gameMovePaths 校验移动游戏文件夹的源目录、目标路径与授权范围，返回规范化后的源和目标绝对路径。
func gameMovePaths(id uint, to string) (string, string, error) {
	var g models.Game
	if id == 0 || database.DB.First(&g, id).Error != nil || strings.TrimSpace(g.MountPath) == "" {
		return "", "", invalidScope
	}
	if !filepath.IsAbs(g.MountPath) && config.AppConfig == nil {
		return "", "", invalidScope
	}
	old, err := filepath.Abs(filepath.Clean(resolveGamePath(g.MountPath)))
	if err != nil {
		return "", "", invalidScope
	}
	oldReal, err := filepath.EvalSymlinks(old)
	if err != nil || !sameCleanPath(filepath.Clean(oldReal), old) {
		return "", "", invalidScope
	}
	info, err := os.Stat(old)
	if err != nil || (!info.IsDir() && !info.Mode().IsRegular()) {
		return "", "", invalidScope
	}
	to = strings.TrimSpace(to)
	if to == "" || !filepath.IsAbs(to) || hasPathTraversalSegment(to) || strings.ContainsRune(to, 0) {
		return "", "", invalidScope
	}
	dest := filepath.Clean(to)
	if sameCleanPath(old, dest) {
		return "", "", invalidScope
	}
	if _, err := os.Lstat(dest); !os.IsNotExist(err) {
		return "", "", invalidScope
	}
	parent := filepath.Dir(dest)
	parentInfo, err := os.Stat(parent)
	if err != nil || !parentInfo.IsDir() {
		return "", "", invalidScope
	}
	parentReal, err := filepath.EvalSymlinks(parent)
	if err != nil || !sameCleanPath(filepath.Clean(parentReal), parent) {
		return "", "", invalidScope
	}
	if isPrivateOrSystemFolder(parent) && !underDataGames(parent) {
		return "", "", invalidScope
	}
	if info.IsDir() {
		if rel, err := filepath.Rel(old, dest); err == nil && (rel == "." || filepath.IsLocal(rel)) {
			return "", "", invalidScope
		}
	}
	allowed := sameCleanPath(filepath.Dir(old), parent) || underDataGames(parent) || pathInRoots(filepath.ToSlash(parent), assistantRoots())
	if !allowed {
		return "", "", invalidScope
	}
	// 移动目录时不能把该目录内其他已添加游戏的挂载路径一起搬走。
	if info.IsDir() {
		var otherMounts []string
		if database.DB.Model(&models.Game{}).Where("id <> ? AND mount_path <> ''", id).Pluck("mount_path", &otherMounts).Error == nil {
			for _, m := range otherMounts {
				if !filepath.IsAbs(m) && config.AppConfig == nil {
					continue
				}
				other, e := filepath.Abs(filepath.Clean(resolveGamePath(m)))
				if e != nil {
					continue
				}
				if rel, e := filepath.Rel(old, other); e == nil && (rel == "." || filepath.IsLocal(rel)) {
					return "", "", invalidScope
				}
			}
		}
	}
	return old, dest, nil
}

func mountPathForMove(original, dest string) string {
	if !filepath.IsAbs(original) && config.AppConfig != nil && strings.TrimSpace(config.AppConfig.DataDir) != "" {
		gamesRoot := filepath.Clean(filepath.Join(config.AppConfig.DataDir, "games"))
		if rel, err := filepath.Rel(gamesRoot, dest); err == nil && rel != "." && filepath.IsLocal(rel) {
			return filepath.ToSlash(rel)
		}
	}
	return filepath.ToSlash(filepath.Clean(dest))
}

func validateDBProposal(db *dbProposal) error {
	if db == nil {
		return invalidScope
	}
	switch db.Action {
	case "update_game":
		if db.ID == 0 || len(db.IDs) > 0 || len(db.Items) > 0 || db.To != "" {
			return invalidScope
		}
		return validateGameChanges(db.ID, db.Changes)
	case "batch_update_games":
		if db.ID != 0 || db.To != "" {
			return invalidScope
		}
		if len(db.Items) > 0 && (len(db.IDs) > 0 || len(db.Changes) > 0) {
			return invalidScope
		}
		if len(db.Items) > 0 {
			if len(db.Items) > 200 {
				return invalidScope
			}
			seen := map[uint]bool{}
			for _, item := range db.Items {
				if item.ID == 0 || seen[item.ID] {
					return invalidScope
				}
				seen[item.ID] = true
				if err := validateGameChanges(item.ID, item.Changes); err != nil {
					return err
				}
			}
			return nil
		}
		if len(db.IDs) == 0 || len(db.IDs) > 200 || len(db.Changes) == 0 {
			return invalidScope
		}
		seen := map[uint]bool{}
		for _, id := range db.IDs {
			if id == 0 || seen[id] {
				return invalidScope
			}
			seen[id] = true
			if err := validateGameChanges(id, db.Changes); err != nil {
				return err
			}
		}
		return nil
	case "update_category":
		if db.ID == 0 || len(db.IDs) > 0 || len(db.Items) > 0 || db.To != "" {
			return invalidScope
		}
		return validateCategoryChanges(db.ID, db.Changes)
	case "move_game_folder":
		if db.ID == 0 || len(db.Changes) > 0 || len(db.IDs) > 0 || len(db.Items) > 0 || strings.TrimSpace(db.To) == "" {
			return invalidScope
		}
		_, _, err := gameMovePaths(db.ID, db.To)
		return err
	default:
		return invalidScope
	}
}

func applyGameChanges(g *models.Game, changes map[string]json.RawMessage) error {
	for key, raw := range changes {
		switch key {
		case "name":
			var v string
			if err := json.Unmarshal(raw, &v); err != nil {
				return err
			}
			g.Name = strings.TrimSpace(v)
		case "category_id":
			var v uint
			if err := json.Unmarshal(raw, &v); err != nil {
				return err
			}
			g.CategoryID = v
		case "is_hidden":
			var v int
			if err := json.Unmarshal(raw, &v); err != nil {
				return err
			}
			g.IsHidden = v
		case "is_landscape":
			var v int
			if err := json.Unmarshal(raw, &v); err != nil {
				return err
			}
			g.IsLandscape = v
		case "tag":
			var v string
			if err := json.Unmarshal(raw, &v); err != nil {
				return err
			}
			g.Tag = strings.TrimSpace(v)
		case "sort_order":
			var v int
			if err := json.Unmarshal(raw, &v); err != nil {
				return err
			}
			g.SortOrder = v
		default:
			return invalidScope
		}
	}
	return nil
}

func applyCategoryChanges(c *models.Category, changes map[string]json.RawMessage) error {
	for key, raw := range changes {
		switch key {
		case "name":
			var v string
			if err := json.Unmarshal(raw, &v); err != nil {
				return err
			}
			c.Name = strings.TrimSpace(v)
		case "sort_order":
			var v int
			if err := json.Unmarshal(raw, &v); err != nil {
				return err
			}
			c.SortOrder = v
		default:
			return invalidScope
		}
	}
	return nil
}

func applyDBProposal(p proposal) error {
	if err := validateDBProposal(p.DB); err != nil {
		return err
	}
	switch p.DB.Action {
	case "update_game":
		return database.DB.Transaction(func(tx *gorm.DB) error {
			var g models.Game
			if err := tx.First(&g, p.DB.ID).Error; err != nil {
				return err
			}
			if err := applyGameChanges(&g, p.DB.Changes); err != nil {
				return err
			}
			return tx.Save(&g).Error
		})
	case "batch_update_games":
		return database.DB.Transaction(func(tx *gorm.DB) error {
			update := func(id uint, changes map[string]json.RawMessage) error {
				var g models.Game
				if err := tx.First(&g, id).Error; err != nil {
					return err
				}
				if err := applyGameChanges(&g, changes); err != nil {
					return err
				}
				return tx.Save(&g).Error
			}
			if len(p.DB.Items) > 0 {
				for _, item := range p.DB.Items {
					if err := update(item.ID, item.Changes); err != nil {
						return err
					}
				}
				return nil
			}
			for _, id := range p.DB.IDs {
				if err := update(id, p.DB.Changes); err != nil {
					return err
				}
			}
			return nil
		})
	case "update_category":
		return database.DB.Transaction(func(tx *gorm.DB) error {
			var item models.Category
			if err := tx.First(&item, p.DB.ID).Error; err != nil {
				return err
			}
			if err := applyCategoryChanges(&item, p.DB.Changes); err != nil {
				return err
			}
			return tx.Save(&item).Error
		})
	case "move_game_folder":
		old, dest, err := gameMovePaths(p.DB.ID, p.DB.To)
		if err != nil {
			return err
		}
		var g models.Game
		if err := database.DB.First(&g, p.DB.ID).Error; err != nil {
			return err
		}
		if err := os.Rename(old, dest); err != nil {
			return err
		}
		g.MountPath = mountPathForMove(g.MountPath, dest)
		if err := database.DB.Save(&g).Error; err != nil {
			_ = os.Rename(dest, old)
			return err
		}
		return nil
	}
	return invalidScope
}

func inspect(c *gin.Context, s scope) (snapshot, error) {
	text, e := inspectText(c, s)
	if e != nil {
		return snapshot{}, e
	}
	if len(text) > maxText || !utf8.ValidString(text) || strings.ContainsRune(text, 0) {
		return snapshot{}, invalidScope
	}
	return snapshot{text, fmt.Sprintf("%x", sha256.Sum256([]byte(text)))}, nil
}
func inspectText(c *gin.Context, s scope) (string, error) {
	if !validInspectScope(s.Kind) {
		return "", invalidScope
	}
	if s.Kind == "games" || s.Kind == "database" || s.Kind == "saves" {
		return databaseSummary(c.GetUint("assistantID"), s.Kind)
	}
	path, e := assistantPath(s.Path)
	if e != nil {
		return "", e
	}
	root, e := os.OpenRoot(path)
	if e != nil {
		return "", invalidScope
	}
	defer root.Close()
	if s.Kind == "directory" {
		dir, e := root.Open(".")
		if e != nil {
			return "", e
		}
		defer dir.Close()
		entries, e := dir.ReadDir(200)
		if e != nil && e != io.EOF {
			return "", e
		}
		var b strings.Builder
		b.WriteString("当前目录前 200 项\n")
		for _, v := range entries {
			if !entryName(v.Name()) || v.Type()&os.ModeSymlink != 0 {
				continue
			}
			if v.IsDir() {
				fmt.Fprintf(&b, "目录 %q %s\n", v.Name(), detectFolder(filepath.Join(path, v.Name())))
			} else if info, e := v.Info(); e == nil && info.Mode().IsRegular() {
				fmt.Fprintf(&b, "文件 %q %d B\n", v.Name(), info.Size())
			}
		}
		return b.String(), nil
	}
	if !entryName(s.File) {
		return "", invalidScope
	}
	info, e := root.Lstat(s.File)
	if e != nil || !info.Mode().IsRegular() {
		return "", invalidScope
	}
	f, e := root.Open(s.File)
	if e != nil {
		return "", invalidScope
	}
	defer f.Close()
	ext := strings.ToLower(filepath.Ext(s.File))
	if s.Kind == "archive" && (ext == ".zip" || ext == ".rar" || ext == ".7z") {
		return readArchive(c.Request.Context(), f, info.Size())
	}
	if s.Kind != "file" || !strings.Contains("|.html|.htm|.css|.js|.mjs|.json|", "|"+ext+"|") || info.Size() > maxText {
		return "", invalidScope
	}
	b, e := io.ReadAll(io.LimitReader(f, maxText+1))
	return string(b), e
}
func AIInspect(c *gin.Context) {
	var s scope
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 8192)
	if c.ShouldBindJSON(&s) != nil || !validInspectScope(s.Kind) {
		c.JSON(400, gin.H{"error": "资料参数无效或当前智能体不支持该资料类型"})
		return
	}
	info, e := inspect(c, s)
	if e != nil {
		c.JSON(400, gin.H{"error": "无法查看，请检查目录权限、文件大小、格式或本地 7z 工具"})
		return
	}
	c.JSON(200, info)
}

var editLock sync.Mutex

func AIApply(c *gin.Context) {
	var r struct {
		Scope    scope
		Proposal proposal
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 512<<10)
	if c.ShouldBindJSON(&r) != nil || !validInspectScope(r.Scope.Kind) {
		c.JSON(400, gin.H{"error": "修改参数无效或当前智能体不支持该资料类型"})
		return
	}
	editLock.Lock()
	defer editLock.Unlock()
	s, p := r.Scope, r.Proposal
	info, e := inspect(c, s)
	if e != nil || info.Hash != s.Hash {
		c.JSON(409, gin.H{"error": "资料已变化，请重新查看"})
		return
	}
	if s.Kind == "games" || s.Kind == "database" {
		if p.DB == nil {
			c.JSON(400, gin.H{"error": "修改参数无效"})
			return
		}
		if e = applyDBProposal(p); e != nil {
			c.JSON(409, gin.H{"error": "未应用。请检查游戏、分类是否存在，修改字段是否合法，或移动目标路径是否可用（不能跨磁盘、覆盖已有目录或越权）。"})
			return
		}
		next, err := inspect(c, s)
		if err != nil {
			c.JSON(200, gin.H{"ok": true})
			return
		}
		c.JSON(200, gin.H{"ok": true, "snapshot": next})
		return
	}
	base, e := assistantPath(s.Path)
	if e != nil {
		c.JSON(403, gin.H{"error": "目录授权无效"})
		return
	}
	root, e := os.OpenRoot(base)
	if e != nil {
		c.JSON(400, gin.H{"error": "无法打开目录"})
		return
	}
	defer root.Close()
	switch s.Kind {
	case "file":
		e = patchFile(root, s.File, info.Text, p)
	case "directory":
		e = renameFolder(root, base, p)
	default:
		e = invalidScope
	}
	if e != nil {
		c.JSON(409, gin.H{"error": "未应用。请检查原文是否唯一、文件权限、目录重名或已有挂载。"})
		return
	}
	next, err := inspect(c, s)
	if err != nil {
		c.JSON(200, gin.H{"ok": true})
		return
	}
	c.JSON(200, gin.H{"ok": true, "snapshot": next})
}

func patchFile(root *os.Root, name, old string, p proposal) error {
	if p.Before == "" || strings.Count(old, p.Before) != 1 {
		return invalidScope
	}
	updated := strings.Replace(old, p.Before, p.After, 1)
	if len(updated) > maxText || strings.TrimSpace(updated) == "" || updated == old || strings.ContainsRune(updated, 0) {
		return invalidScope
	}
	if strings.EqualFold(filepath.Ext(name), ".json") && !json.Valid([]byte(updated)) {
		return invalidScope
	}
	info, e := root.Lstat(name)
	if e != nil || !info.Mode().IsRegular() {
		return invalidScope
	}
	tmp := fmt.Sprintf(".litegame-edit-%d", time.Now().UnixNano())
	f, e := root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, info.Mode().Perm())
	if e != nil {
		return e
	}
	defer root.Remove(tmp)
	_, e = f.WriteString(updated)
	closeErr := f.Close()
	if e != nil || closeErr != nil {
		return invalidScope
	}
	return root.Rename(tmp, name)
}

func renameFolder(root *os.Root, base string, p proposal) error {
	if !entryName(p.From) || !entryName(p.To) {
		return invalidScope
	}
	info, e := root.Lstat(p.From)
	if e != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return invalidScope
	}
	if _, e = root.Lstat(p.To); !os.IsNotExist(e) {
		return invalidScope
	}
	var mounts []string
	if e = database.DB.Model(&models.Game{}).Pluck("mount_path", &mounts).Error; e != nil {
		return e
	}
	src := filepath.Join(base, p.From)
	for _, m := range mounts {
		if m == "" {
			continue
		}
		absolute, e := filepath.Abs(resolveGamePath(m))
		if e != nil {
			return e
		}
		if rel, e := filepath.Rel(src, absolute); e == nil && filepath.IsLocal(rel) {
			return invalidScope
		}
	}
	return root.Rename(p.From, p.To)
}
