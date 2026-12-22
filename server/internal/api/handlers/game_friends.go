package handlers

import (
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"lite-game-go/internal/models"
)

func (q socialRequest) pair(id uint) *gorm.DB {
	return q.db.Model(&models.GameFriend{}).Where("game_id=? AND a=? AND b=?", q.game, min(q.me, id), max(q.me, id))
}
func (q socialRequest) friends() (any, error) {
	switch q.op {
	case "friends", "friends/online":
		sort := map[string]string{"": "p.last_seen", "lastSeen": "p.last_seen", "level": "p.level", "wealth": "p.wealth", "power": "p.power"}[q.Query("sort")]
		if sort == "" {
			return nil, invalidSocial
		}
		db := q.page().Where("f.status='accepted'").Order(sort + " DESC,p.user_id")
		if q.op == "friends/online" {
			ids := []uint{}
			for id := range q.online() {
				ids = append(ids, id)
			}
			db = db.Where("p.user_id IN ?", ids)
		}
		return q.list(db)
	case "friends/:userId/status":
		var f models.GameFriend
		res := q.pair(q.target).Find(&f)
		if res.RowsAffected == 0 {
			f.Status = "none"
		}
		return f, res.Error
	case "friends/:userId":
		return gin.H{}, q.pair(q.target).Delete(&models.GameFriend{}).Error
	case "friends/requests":
		if q.Request.Method == "GET" {
			rows := []playerCard{}
			err := q.directory().Select("p.user_id,u.nickname,u.avatar").Where("f.status='pending' AND f.sender=p.user_id").Order("p.user_id").Limit(100).Find(&rows).Error
			online := q.online()
			for i := range rows {
				rows[i].Online = online[rows[i].UserID]
			}
			return gin.H{"requests": rows}, err
		}
		var b struct{ UserID uint }
		if q.ShouldBindJSON(&b) != nil || b.UserID == 0 || b.UserID == q.me {
			return nil, invalidSocial
		}
		var n int64
		if err := q.db.Model(&models.GameProfile{}).Where("game_id=? AND user_id IN ? AND visibility<>'private'", q.game, []uint{q.me, b.UserID}).Count(&n).Error; err != nil {
			return nil, err
		}
		if n != 2 {
			return nil, unavailableSocial
		}
		f := models.GameFriend{GameID: q.game, A: min(b.UserID, q.me), B: max(b.UserID, q.me), Sender: q.me, Status: "pending"}
		res := q.db.Clauses(clause.OnConflict{DoNothing: true}).Create(&f)
		if res.Error == nil && res.RowsAffected == 0 {
			return nil, conflictSocial
		}
		return f, res.Error
	default:
		var b struct {
			UserID  uint
			UserIDs []uint
			Accept  *bool
		}
		if q.ShouldBindJSON(&b) != nil || b.Accept == nil {
			return nil, invalidSocial
		}
		if q.op == "friends/requests/respond" {
			b.UserIDs = []uint{b.UserID}
		}
		if len(b.UserIDs) == 0 || len(b.UserIDs) > 100 {
			return nil, invalidSocial
		}
		db := q.db.Model(&models.GameFriend{}).Where("game_id=? AND (a=? OR b=?) AND sender<>? AND sender IN ? AND status='pending'", q.game, q.me, q.me, q.me, b.UserIDs)
		var result *gorm.DB
		if *b.Accept {
			result = db.Update("status", "accepted")
		} else {
			result = db.Delete(&models.GameFriend{})
		}
		if result.Error == nil && result.RowsAffected == 0 {
			return nil, unavailableSocial
		}
		return gin.H{"processed": result.RowsAffected}, result.Error
	}
}
