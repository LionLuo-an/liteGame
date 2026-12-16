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
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"
)

type scope struct{ Kind, Path, File, Hash string }
type proposal struct{ Answer, Before, After, From, To string }
type snapshot struct{ Text, Hash string }

var invalidScope = errors.New("仅支持明确授权目录内的游戏文件，请检查路径、类型及大小")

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

func databaseSummary(id uint, kind string) (string, error) {
	var data any
	if kind == "games" {
		var games []struct {
			ID             uint
			Name, GameType string
			CategoryID     uint
			IsHidden       int
		}
		if err := database.DB.Model(&models.Game{}).Select("id,name,game_type,category_id,is_hidden").Order("id desc").Limit(150).Find(&games).Error; err != nil {
			return "", err
		}
		data = games
	} else {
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
		data = gin.H{"云存档": cloud, "最近备份": backups, "说明": "Time 为毫秒时间戳，Valid 为 JSON 格式有效性，Bytes 为字节数"}
	}
	b, e := json.MarshalIndent(data, "", "  ")
	return string(b), e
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
	if s.Kind == "games" || s.Kind == "saves" {
		return databaseSummary(c.GetUint("assistantID"), s.Kind)
	}
	path, e := libraryPath(s.Path, collectRootPaths(false))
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
	if c.ShouldBindJSON(&s) != nil {
		c.JSON(400, gin.H{"error": "资料参数无效"})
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
	if c.ShouldBindJSON(&r) != nil {
		c.JSON(400, gin.H{"error": "修改参数无效"})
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
	base, e := libraryPath(s.Path, collectRootPaths(false))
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
