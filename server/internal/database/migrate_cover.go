package database

import (
	"bytes"
	"encoding/base64"
	"image/jpeg"
	"log"
	"strings"

	"lite-game-go/internal/models"
)

// migrateCoverIsAuto 一次性迁移：识别存量的"自动生成的文字封面"并打标记。
// 自动封面由前端固定 800x450 画布生成；真实上传封面按原图比例缩放，尺寸通常不同。
// 用 Setting 记录迁移版本，避免每次启动重复扫描。
func migrateCoverIsAuto() {
	const markerKey = "cover_is_auto_migrate_v1"

	var marker models.Setting
	if err := DB.Where("key = ?", markerKey).First(&marker).Error; err == nil {
		return // 已迁移过
	}

	var games []models.Game
	if err := DB.Select("id", "cover_path").Where("cover_path LIKE 'data:image%'").Find(&games).Error; err != nil {
		log.Printf("[CoverIsAuto Migration] 查询游戏失败: %v", err)
		return
	}

	marked := 0
	for _, g := range games {
		w, h, ok := imageDataDimensions(g.CoverPath)
		if ok && w == 800 && h == 450 {
			if err := DB.Model(&models.Game{}).Where("id = ?", g.ID).Update("cover_is_auto", 1).Error; err == nil {
				marked++
			}
		}
	}

	if err := DB.Create(&models.Setting{Key: markerKey, Value: "1"}).Error; err != nil {
		log.Printf("[CoverIsAuto Migration] 写入迁移标记失败: %v", err)
		return
	}
	log.Printf("[CoverIsAuto Migration] 完成，识别到 %d 个自动封面", marked)
}

// imageDataDimensions 从 data URI 中解析图片宽高，支持 webp / jpeg（自动生成封面只用这两种）。
func imageDataDimensions(dataURI string) (int, int, bool) {
	comma := strings.IndexByte(dataURI, ',')
	if comma < 0 {
		return 0, 0, false
	}
	meta := strings.ToLower(dataURI[:comma])
	raw, err := base64.StdEncoding.DecodeString(dataURI[comma+1:])
	if err != nil || len(raw) < 16 {
		return 0, 0, false
	}

	if strings.Contains(meta, "image/jpeg") {
		cfg, err := jpeg.DecodeConfig(bytes.NewReader(raw))
		if err != nil {
			return 0, 0, false
		}
		return cfg.Width, cfg.Height, true
	}
	if strings.Contains(meta, "image/webp") {
		return webpDimensions(raw)
	}
	return 0, 0, false
}

// webpDimensions 解析 WebP 文件头中的画布尺寸，覆盖 VP8X / VP8L / VP8 三种 chunk。
func webpDimensions(b []byte) (int, int, bool) {
	if len(b) < 20 || string(b[0:4]) != "RIFF" || string(b[8:12]) != "WEBP" {
		return 0, 0, false
	}
	fourcc := string(b[12:16])
	payload := b[20:]
	var w, h int

	switch fourcc {
	case "VP8X":
		if len(payload) < 10 {
			return 0, 0, false
		}
		w = (int(payload[4]) | int(payload[5])<<8 | int(payload[6])<<16) + 1
		h = (int(payload[7]) | int(payload[8])<<8 | int(payload[9])<<16) + 1
	case "VP8L":
		if len(payload) < 5 || payload[0] != 0x2f {
			return 0, 0, false
		}
		bits := uint32(payload[1]) | uint32(payload[2])<<8 | uint32(payload[3])<<16 | uint32(payload[4])<<24
		w = int(bits&0x3fff) + 1
		h = int((bits>>14)&0x3fff) + 1
	case "VP8 ":
		if len(payload) < 10 || payload[3] != 0x9d || payload[4] != 0x01 || payload[5] != 0x2a {
			return 0, 0, false
		}
		w = int(payload[6]) | int(payload[7])<<8
		h = int(payload[8]) | int(payload[9])<<8
		w &= 0x3fff
		h &= 0x3fff
	default:
		return 0, 0, false
	}
	return w, h, w > 0 && h > 0
}
