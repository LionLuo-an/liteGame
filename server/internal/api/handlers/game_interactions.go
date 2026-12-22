package handlers

import (
	"encoding/json"
	"fmt"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"lite-game-go/internal/models"
)

func bumpDaily(db *gorm.DB, g, u uint, day, key string, limit int) (int, error) {
	var row models.GameDailyRecord
	res := db.Raw(`INSERT INTO game_daily_records(game_id,user_id,day,key,count)
 VALUES(?,?,?,?,1) ON CONFLICT(game_id,user_id,day,key)
 DO UPDATE SET count=count+1 WHERE count<? RETURNING count`, g, u, day, key, limit).Scan(&row)
	if res.Error != nil {
		return 0, res.Error
	}
	if res.RowsAffected == 0 {
		return 0, conflictSocial
	}
	return row.Count, nil
}
func (q socialRequest) counter(day, key string, limit int, increment bool) (any, error) {
	var count int
	var err error
	if increment {
		count, err = bumpDaily(q.db, q.game, q.me, day, key, limit)
	} else {
		var row models.GameDailyRecord
		err = q.db.Where("game_id=? AND user_id=? AND day=? AND key=?", q.game, q.me, day, key).Find(&row).Error
		count = row.Count
	}
	return gin.H{"day": day, "key": key, "count": count, "limit": limit, "remaining": limit - count}, err
}
func (q socialRequest) daily() (any, error) {
	day := time.Now().UTC().Format(time.DateOnly)
	key := q.DefaultQuery("key", "checkin")
	if q.op == "daily/increment" {
		var b struct{ Key string }
		if q.ShouldBindJSON(&b) != nil {
			return nil, invalidSocial
		}
		key = b.Key
	}
	if q.op == "daily/checkin" {
		key = "checkin"
	}
	if !validGameMode(key) {
		return nil, invalidSocial
	}
	limit := 100
	if key == "checkin" {
		limit = 1
	}
	return q.counter(day, key, limit, q.Request.Method == "POST")
}
func actionKey(id uint, kind string) string { return fmt.Sprintf("action:%d:%s", id, kind) }
func (q socialRequest) interactions() (any, error) {
	now := time.Now().UTC()
	day := now.Format(time.DateOnly)
	db := q.db.Model(&models.GameInteraction{}).Where("game_id=?", q.game)
	switch q.op {
	case "interactions":
		var b struct {
			TargetUserID    uint
			Type, RequestID string
			Data            json.RawMessage
		}
		if q.ShouldBindJSON(&b) != nil || b.TargetUserID == 0 || b.TargetUserID == q.me || !validGameMode(b.Type) || len(b.RequestID) < 1 || len(b.RequestID) > 80 || len(b.Data) > 4096 {
			return nil, invalidSocial
		}
		row := models.GameInteraction{GameID: q.game, Sender: q.me, Target: b.TargetUserID, RequestID: b.RequestID, Type: b.Type, Data: b.Data, At: now.UnixMilli(), Handled: b.Type == "visit"}
		err := q.db.Transaction(func(tx *gorm.DB) error {
			// Reserve a sender-scoped request ID and roll back all counters on failure.
			res := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&row)
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected == 0 {
				return conflictSocial
			}
			q.db = tx
			var n int64
			users := q.visible().Where("p.user_id=?", row.Target)
			if row.Type != "visit" {
				users = users.Where("f.status='accepted'")
			}
			if err := users.Count(&n).Error; err != nil {
				return err
			}
			if n != 1 {
				return unavailableSocial
			}
			if _, err := bumpDaily(tx, q.game, q.me, day, "action:total", 200); err != nil {
				return err
			}
			_, err := bumpDaily(tx, q.game, q.me, day, actionKey(row.Target, row.Type), 10)
			return err
		})
		return row, err
	case "interactions/ack":
		var b struct{ IDs []uint }
		if q.ShouldBindJSON(&b) != nil || len(b.IDs) == 0 || len(b.IDs) > 100 {
			return nil, invalidSocial
		}
		res := db.Where("target=? AND id IN ? AND handled=false", q.me, b.IDs).Update("handled", true)
		return gin.H{"processed": res.RowsAffected}, res.Error
	case "interactions/status":
		id, err := strconv.ParseUint(q.Query("targetUserId"), 10, 63)
		kind := q.Query("type")
		if err != nil || id == 0 || !validGameMode(kind) {
			return nil, invalidSocial
		}
		return q.counter(day, actionKey(uint(id), kind), 10, false)
	case "interactions/inbox":
		db = db.Where("target=? AND handled=false", q.me)
	case "visitors":
		db = db.Where("target=? AND type='visit'", q.me)
	default:
		db = db.Where("(sender=? OR target=?)", q.me, q.me)
	}
	if before, err := strconv.ParseUint(q.Query("before"), 10, 63); err == nil {
		db = db.Where("id<?", before)
	}
	rows := []models.GameInteraction{}
	err := db.Order("id DESC").Limit(50).Find(&rows).Error
	return gin.H{"items": rows}, err
}
