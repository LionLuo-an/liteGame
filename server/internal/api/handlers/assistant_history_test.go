package handlers

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"lite-game-go/internal/config"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"
)

func TestAIHistoryLifecycle(t *testing.T) {
	old, conf, transport := database.DB, config.AppConfig, http.DefaultTransport
	defer func() {
		database.DB = old
		config.AppConfig = conf
		http.DefaultTransport = transport
		delete(channels, "demo")
	}()
	config.AppConfig = &config.Config{JWTSecret: "local-test"}
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	database.DB = db
	sqlDB, _ := db.DB()
	defer sqlDB.Close()
	if err = db.AutoMigrate(&models.AIConversation{}, &models.AIExchange{}, &models.AIChannel{}); err != nil {
		t.Fatal(err)
	}
	channels["demo"] = "https://demo.invalid"
	var sent []turn
	http.DefaultTransport = assistantTransport(func(req *http.Request) (*http.Response, error) {
		var payload struct{ Messages []turn }
		json.NewDecoder(req.Body).Decode(&payload)
		sent = payload.Messages
		content := "reply"
		if strings.Contains(sent[0].Content, "压缩") {
			content = "compressed content"
		}
		data, _ := json.Marshal(gin.H{"choices": []gin.H{{"message": turn{"assistant", content}}}})
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(data))}, nil
	})
	owner := uint(1)
	router := gin.New()
	router.Use(func(c *gin.Context) { c.Set("assistantID", owner) })
	router.PUT("/settings", AISettings)
	router.POST("/chat", AIChat)
	router.GET("/history", ListAIHistory)
	router.GET("/history/:id", GetAIHistory)
	router.POST("/history/:id/compress", CompressAIHistory)
	router.DELETE("/history", DeleteAIHistory)
	router.DELETE("/history/:id", DeleteAIHistory)
	call := func(method, path string, body any, code int) []byte {
		t.Helper()
		buf, _ := json.Marshal(body)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(method, path, bytes.NewReader(buf)))
		if w.Code != code {
			t.Fatalf("%s %s got %d %s", method, path, w.Code, w.Body.String())
		}
		return w.Body.Bytes()
	}
	type answer struct {
		Conversation models.AIConversation
		Messages     []turn
		Summary      string
		Before       int
	}
	decode := func(b []byte) answer {
		var a answer
		if e := json.Unmarshal(b, &a); e != nil {
			t.Fatal(e)
		}
		return a
	}
	settings := gin.H{"provider": "demo", "model": "test", "key": "test"}
	call("PUT", "/settings", settings, 200)
	var a answer
	for i := 1; i <= 9; i++ {
		a = decode(call("POST", "/chat", gin.H{"conversationID": a.Conversation.ID, "revision": a.Conversation.Revision, "messages": []turn{{"user", fmt.Sprint("question", i)}}}, 200))
		if a.Conversation.Rounds != i {
			t.Fatal("round count")
		}
		if i == 2 && sent[1].Content != "question1" {
			t.Fatal("lost prior context")
		}
	}
	if a.Conversation.Compressed != 5 || len(sent) > 9 {
		t.Fatal("automatic compaction", a, len(sent))
	}
	path := fmt.Sprint("/history/", a.Conversation.ID)
	call("POST", "/chat", gin.H{"conversationID": a.Conversation.ID, "revision": 1, "messages": []turn{{"user", "stale"}}}, 409)
	a = decode(call("POST", path+"/compress", gin.H{"revision": a.Conversation.Revision}, 200))
	if a.Summary != "compressed content" || a.Conversation.Compressed != 9 {
		t.Fatal("summary", a)
	}
	a = decode(call("POST", "/chat", gin.H{"conversationID": a.Conversation.ID, "revision": a.Conversation.Revision, "messages": []turn{{"user", "follow up"}}}, 200))
	if len(sent) != 3 || !strings.Contains(sent[1].Content, "compressed content") {
		t.Fatal("summary not used", sent)
	}
	if e := db.First(&a.Conversation, a.Conversation.ID).Error; e != nil {
		t.Fatal(e)
	}
	for i := 0; i < 22; i++ {
		if e := saveConversation(&a.Conversation, &models.AIExchange{Question: "page", Answer: "test"}); e != nil {
			t.Fatal(e)
		}
	}
	page := decode(call("GET", path, nil, 200))
	if len(page.Messages) != 60 || page.Before != 3 {
		t.Fatal("page", page.Before)
	}
	earlier := decode(call("GET", path+"?before=3", nil, 200))
	if len(earlier.Messages) != 4 || earlier.Messages[0].Content != "question1" {
		t.Fatal("original messages lost")
	}
	owner = 2
	call("PUT", "/settings", settings, 200)
	call("GET", path, nil, 404)
	call("DELETE", path, nil, 404)
	call("POST", path+"/compress", nil, 404)
	if string(call("GET", "/history", nil, 200)) != "[]" {
		t.Fatal("isolation")
	}
	other := decode(call("POST", "/chat", gin.H{"messages": []turn{{"user", "other"}}}, 200))
	owner = 1
	call("DELETE", "/history", nil, 400)
	call("DELETE", "/history?all=true", nil, 200)
	call("GET", path, nil, 404)
	owner = 2
	otherPath := fmt.Sprint("/history/", other.Conversation.ID)
	call("GET", otherPath, nil, 200)
	call("DELETE", otherPath, nil, 200)
	var count int64
	if db.Model(&models.AIExchange{}).Count(&count).Error != nil || count != 0 {
		t.Fatal("orphaned messages")
	}
}
