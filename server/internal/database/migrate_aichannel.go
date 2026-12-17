package database

import (
	"log"
	"strings"

	"lite-game-go/internal/models"
)

// migrateAIChannelMultiConfig 将旧的 AI 渠道表（复合主键 user_id+provider，每渠道仅一条）
// 升级为自增 ID 主键（每渠道可多条配置）。SQLite 无法就地改主键，需重建表并原样迁移密钥。
// 密钥的 AAD 为 "userID/provider"，与记录 ID 无关，故迁移后旧密钥仍可正常解密。
func migrateAIChannelMultiConfig() {
	const table = "ai_channels"

	var cnt int64
	if err := DB.Raw("SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?", table).Scan(&cnt).Error; err != nil || cnt == 0 {
		return // 表不存在，交由 AutoMigrate 按新结构创建
	}
	if aiChannelTableHasID() {
		return // 已是新结构
	}

	// 旧结构：user_id + provider 复合主键
	type legacyRow struct {
		UserID   uint
		Provider string
		Model    string
		Secret   []byte
		Active   int
	}
	var rows []legacyRow
	if err := DB.Raw("SELECT user_id, provider, model, secret, active FROM " + table).Scan(&rows).Error; err != nil {
		log.Printf("[AIChannel Migration] 读取旧配置失败，跳过迁移: %v", err)
		return
	}

	if err := DB.Migrator().DropTable(table); err != nil {
		log.Printf("[AIChannel Migration] 删除旧表失败: %v", err)
		return
	}
	if err := DB.AutoMigrate(&models.AIChannel{}); err != nil {
		log.Printf("[AIChannel Migration] 重建表失败: %v", err)
		return
	}

	migrated := 0
	for _, r := range rows {
		if err := DB.Create(&models.AIChannel{
			UserID:   r.UserID,
			Provider: r.Provider,
			Model:    r.Model,
			Secret:   r.Secret,
			Active:   r.Active != 0,
		}).Error; err != nil {
			log.Printf("[AIChannel Migration] 迁移配置 %s/%s 失败: %v", r.Provider, r.Model, err)
		} else {
			migrated++
		}
	}
	log.Printf("[AIChannel Migration] 完成，迁移 %d 条配置", migrated)
}

func aiChannelTableHasID() bool {
	rows, err := DB.Raw("PRAGMA table_info('ai_channels')").Rows()
	if err != nil {
		return false
	}
	defer rows.Close()
	for rows.Next() {
		var cid, notnull, pk int
		var name, typ string
		var dflt interface{}
		if err := rows.Scan(&cid, &name, &typ, &notnull, &dflt, &pk); err != nil {
			continue
		}
		if strings.EqualFold(name, "id") {
			return true
		}
	}
	return false
}
