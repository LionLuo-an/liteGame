package handlers

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"sync"
	"time"

	"lite-game-go/internal/api/middleware"
	"lite-game-go/internal/config"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"github.com/gorilla/websocket"
)

var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool {
		return middleware.IsOriginAllowed(r, r.Header.Get("Origin"))
	},
}

type Client struct {
	ID       uint
	Username string
	Nickname string
	Conn     *websocket.Conn
	Send     chan []byte
}

type ChatManager struct {
	Clients    map[*Client]bool
	Broadcast  chan []byte
	Register   chan *Client
	Unregister chan *Client
	mu         sync.RWMutex
}

var Manager = ChatManager{
	Clients:    make(map[*Client]bool),
	Broadcast:  make(chan []byte),
	Register:   make(chan *Client),
	Unregister: make(chan *Client),
}

func init() {
	go Manager.Run()
}

func (m *ChatManager) Run() {
	for {
		select {
		case client := <-m.Register:
			m.mu.Lock()
			m.Clients[client] = true
			m.mu.Unlock()
		case client := <-m.Unregister:
			m.mu.Lock()
			if _, ok := m.Clients[client]; ok {
				delete(m.Clients, client)
				close(client.Send)
			}
			m.mu.Unlock()
		case message := <-m.Broadcast:
			m.mu.RLock()
			var disconnected []*Client
			for client := range m.Clients {
				select {
				case client.Send <- message:
				default:
					disconnected = append(disconnected, client)
				}
			}
			m.mu.RUnlock()

			// 释放读锁后，再统一清理断开的客户端
			for _, client := range disconnected {
				m.Unregister <- client
			}
		}
	}
}

// ReadPump
func (c *Client) ReadPump() {
	defer func() {
		Manager.Unregister <- c
		c.Conn.Close()
	}()
	for {
		_, message, err := c.Conn.ReadMessage()
		if err != nil {
			break
		}

		var inMsg map[string]interface{}
		if err := json.Unmarshal(message, &inMsg); err == nil {

			// 提取内容
			content, _ := inMsg["content"].(string)
			username, _ := inMsg["username"].(string)
			if username == "" {
				username = c.Username
			}
			nickname, _ := inMsg["nickname"].(string)
			if nickname == "" {
				nickname = c.Nickname
			}

			// 1. 获取数据库中最新的头像、昵称和禁言状态
			var user models.User
			database.DB.First(&user, c.ID)

			// 👈 新增：每次发言前实时检查禁言状态
			if user.IsMuted == 1 {
				// 如果被禁言，单独给这个人发一条系统提示（不广播，不存库）
				sysMsg := models.ChatMessage{
					UserID:    0,
					Username:  "System",
					Nickname:  "系统提示",
					Content:   "您已被管理员禁言，无法发送消息",
					Timestamp: time.Now().UnixMilli(),
				}
				outBytes, _ := json.Marshal(sysMsg)
				c.Send <- outBytes
				continue // 👈 拦截：直接跳过后续的存库和广播逻辑
			}

			chatRecord := models.ChatMessage{
				UserID:    c.ID,
				Username:  c.Username, // 强制使用真实的 username
				Nickname:  user.Nickname,
				Avatar:    user.Avatar, // 广播带上头像
				Content:   content,
				Timestamp: time.Now().UnixMilli(),
			}
			database.DB.Create(&chatRecord)

			// 2. 广播给所有人
			outBytes, _ := json.Marshal(chatRecord)
			Manager.Broadcast <- outBytes
		}
	}
}

// WritePump
func (c *Client) WritePump() {
	defer func() {
		c.Conn.Close()
	}()
	for message := range c.Send {
		c.Conn.WriteMessage(websocket.TextMessage, message)
	}
	c.Conn.WriteMessage(websocket.CloseMessage, []byte{})
}

func WsChat(c *gin.Context) {
	// 核心修复：优先从主 Auth Cookie (config.AppConfig.AuthCookieName) 读取，兼容旧名与 query 参数
	tokenString, _ := c.Cookie(config.AppConfig.AuthCookieName)
	if tokenString == "" {
		tokenString, _ = c.Cookie("auth_token")
	}
	if tokenString == "" {
		tokenString = c.Query("token")
	}

	claims := &models.Claims{}
	var currentUser models.User
	validAuth := false

	if tokenString != "" {
		token, err := jwt.ParseWithClaims(tokenString, claims, func(token *jwt.Token) (interface{}, error) {
			if token.Method != jwt.SigningMethodHS256 {
				return nil, fmt.Errorf("unexpected signing method: %v", token.Header["alg"])
			}
			return []byte(config.AppConfig.JWTSecret), nil
		}, jwt.WithValidMethods([]string{"HS256"}))
		if err == nil && token.Valid {
			database.DB.First(&currentUser, claims.ID)
			if currentUser.ID > 0 {
				validAuth = true
				log.Printf("[WS] Authenticated user: %s (ID:%d)", currentUser.Username, currentUser.ID)
			}
		}
	}

	if !validAuth {
		currentUser = models.User{Username: "Guest", Nickname: "游客"}
		log.Println("[WS] No valid token, connecting as Guest")
	}

	conn, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		log.Println("upgrade error:", err)
		return
	}

	client := &Client{
		ID:       currentUser.ID,
		Username: currentUser.Username, // 这里拿到了真实的 Username，用于前端判断左右对齐
		Nickname: currentUser.Nickname,
		Conn:     conn,
		Send:     make(chan []byte, 256),
	}

	Manager.Register <- client

	go client.WritePump()
	go client.ReadPump()
}

// GetChatHistory 拉取历史聊天记录接口
func GetChatHistory(c *gin.Context) {
	var messages []models.ChatMessage

	// 拉取最近的 50 条消息，按时间倒序排
	if err := database.DB.Order("timestamp desc").Limit(50).Find(&messages).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to fetch chat history"})
		return
	}

	// 将结果反转，让旧消息在前，新消息在后，符合前端 UI 展示逻辑
	for i, j := 0, len(messages)-1; i < j; i, j = i+1, j-1 {
		messages[i], messages[j] = messages[j], messages[i]
	}

	c.JSON(http.StatusOK, messages)
}
