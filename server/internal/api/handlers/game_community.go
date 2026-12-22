package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"
)

var invalidSocial = errors.New("invalid request")
var unavailableSocial = errors.New("not available")
var conflictSocial = errors.New("duplicate or limit reached")

type socialRequest struct {
	*gin.Context
	db               *gorm.DB
	game, me, target uint
	op               string
}

func RegisterGameSocial(api *gin.RouterGroup) {
	g := api.Group("/game/:id")
	routes := map[string]string{
		"GET":    "players/me players/search players/recommend players/:userId profile profiles/random profiles/:userId friends friends/online friends/requests friends/:userId/status interactions/inbox interactions/history interactions/status visitors daily daily/status",
		"PUT":    "profile",
		"POST":   "profiles/batch friends/requests friends/requests/respond friends/requests/batch interactions interactions/ack daily/checkin daily/increment",
		"DELETE": "friends/:userId",
	}
	for method, paths := range routes {
		for _, op := range strings.Fields(paths) {
			g.Handle(method, "/"+op, func(c *gin.Context) {
				game, ok := parseGameIDParam(c)
				if !ok {
					return
				}
				me := c.GetUint("userID")
				if me == 0 {
					gameAPIError(c, 401, "UNAUTHORIZED", "login required")
					return
				}
				if !gameExists(game) {
					gameAPIError(c, 404, "GAME_NOT_FOUND", "game not found")
					return
				}
				c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 20<<10)
				target, _ := strconv.ParseUint(c.Param("userId"), 10, 63)
				q := socialRequest{c, database.DB.WithContext(c.Request.Context()), game, me, uint(target), op}
				data, err := q.run()
				switch err {
				case nil:
					c.JSON(200, gin.H{"code": 0, "data": data})
				case invalidSocial:
					gameAPIError(c, 400, "INVALID_PARAM", err.Error())
				case unavailableSocial, gorm.ErrRecordNotFound:
					gameAPIError(c, 404, "NOT_AVAILABLE", "not available")
				case conflictSocial:
					gameAPIError(c, 409, "CONFLICT", err.Error())
				default:
					gameAPIError(c, 500, "DATABASE_ERROR", "operation failed")
				}
			})
		}
	}
}
func (q socialRequest) run() (any, error) {
	switch strings.Split(q.op, "/")[0] {
	case "friends":
		return q.friends()
	case "interactions", "visitors":
		return q.interactions()
	case "daily":
		return q.daily()
	default:
		return q.profiles()
	}
}

type playerCard struct {
	UserID   uint   `json:"userId"`
	Nickname string `json:"nickname"`
	Avatar   string `json:"avatar"`
	Online   bool   `json:"online"`
}
type publicProfile struct {
	models.GameProfile
	Nickname string `json:"nickname"`
	Avatar   string `json:"avatar"`
	Online   bool   `json:"online"`
}

func (q socialRequest) directory() *gorm.DB {
	return q.db.Table("game_profiles p").Joins("JOIN users u ON u.id=p.user_id").
		Joins("LEFT JOIN game_friends f ON f.game_id=p.game_id AND f.a=min(p.user_id,?) AND f.b=max(p.user_id,?)", q.me, q.me).
		Where("p.game_id=?", q.game)
}
func (q socialRequest) visible() *gorm.DB {
	return q.directory().Where("(p.user_id=? OR p.visibility='public' OR (p.visibility='friends' AND f.status='accepted'))", q.me)
}
func (q socialRequest) online() map[uint]bool {
	ids := map[uint]bool{}
	for _, p := range gameHub.OnlinePlayers(q.game) {
		ids[p.UserID] = true
	}
	return ids
}
func (q socialRequest) page() *gorm.DB {
	offset, _ := strconv.ParseInt(q.Query("offset"), 10, 32)
	return q.visible().Select("p.*,u.nickname,u.avatar").Offset(max(0, int(offset))).Limit(30)
}
func (q socialRequest) list(query *gorm.DB) (any, error) {
	rows := []publicProfile{}
	err := query.Find(&rows).Error
	online := q.online()
	for i := range rows {
		rows[i].Online = online[rows[i].UserID]
	}
	return gin.H{"players": rows}, err
}
func (q socialRequest) profiles() (any, error) {
	db := q.page()
	switch q.op {
	case "profile":
		if q.Request.Method == "PUT" {
			var body struct {
				Visibility string
				Data       json.RawMessage
			}
			var stats struct{ Level, Wealth, Power int64 }
			if q.ShouldBindJSON(&body) != nil || len(body.Data) == 0 || len(body.Data) > 16384 || body.Data[0] != '{' || json.Unmarshal(body.Data, &stats) != nil {
				return nil, invalidSocial
			}
			if body.Visibility == "" {
				body.Visibility = "private"
			}
			if body.Visibility != "public" && body.Visibility != "friends" && body.Visibility != "private" {
				return nil, invalidSocial
			}
			p := models.GameProfile{GameID: q.game, UserID: q.me, Visibility: body.Visibility, Data: body.Data, Level: stats.Level, Wealth: stats.Wealth, Power: stats.Power, LastSeen: time.Now().UnixMilli()}
			err := q.db.Clauses(clause.OnConflict{UpdateAll: true}).Create(&p).Error
			return p, err
		}
		q.target = q.me
	case "players/me":
		var card playerCard
		err := q.db.Table("users").Select("id AS user_id,nickname,avatar").Where("id=?", q.me).Take(&card).Error
		card.Online = q.online()[q.me]
		return card, err
	case "players/search":
		term := strings.TrimSpace(q.Query("q"))
		if term == "" || len(term) > 128 {
			return nil, invalidSocial
		}
		id, _ := strconv.ParseUint(term, 10, 63)
		return q.list(db.Where("(instr(u.nickname,?)>0 OR p.user_id=?)", term, id).Order("p.user_id"))
	case "players/recommend":
		return q.list(db.Where("p.user_id<>? AND f.status IS NULL", q.me).Order("random()"))
	case "profiles/random":
		db = db.Where("p.user_id<>?", q.me).Order("random()")
	case "profiles/batch":
		var b struct{ UserIDs []uint }
		if q.ShouldBindJSON(&b) != nil || len(b.UserIDs) == 0 || len(b.UserIDs) > 30 {
			return nil, invalidSocial
		}
		return q.list(db.Where("p.user_id IN ?", b.UserIDs))
	}
	if q.op != "profiles/random" {
		db = db.Where("p.user_id=?", q.target)
	}
	var p publicProfile
	err := db.Take(&p).Error
	p.Online = q.online()[p.UserID]
	return p, err
}
