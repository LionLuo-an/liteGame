package handlers

import (
	"fmt"
	"log"
	"net/http"
	"time"

	"lite-game-go/internal/api/middleware"
	"lite-game-go/internal/config"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"
	"lite-game-go/internal/services"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"
)

func Login(c *gin.Context) {
	var req struct {
		Username string `json:"username" binding:"required"`
		Password string `json:"password" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid request"})
		return
	}

	clientIP := c.ClientIP()
	host := c.Request.Host
	isHttps := middleware.IsHttpsRequest(c)
	ua := c.GetHeader("User-Agent")
	log.Printf("[AUTH] Login attempt: username='%s', ip=%s, host=%s, https=%v, ua=%s", req.Username, clientIP, host, isHttps, ua)

	// 1. 前置防爆破检查：锁定状态直接拦截，避免触发 bcrypt 计算耗尽 CPU
	if lockStatus := services.LoginSecurity.IsLocked(clientIP, req.Username); lockStatus.Locked {
		target := fmt.Sprintf("账号 \"%s\"", req.Username)
		if lockStatus.Reason == "ip" {
			target = fmt.Sprintf("客户端 IP (%s)", clientIP)
		}
		log.Printf("[AUTH] Login blocked (locked %s): username='%s', ip=%s", lockStatus.Reason, req.Username, clientIP)
		c.JSON(http.StatusTooManyRequests, gin.H{
			"error": fmt.Sprintf("%s 连续登录失败次数过多，已被临时锁定，请在 %d 分钟后再试", target, lockStatus.RemainingMinutes),
		})
		return
	}

	var user models.User
	if err := database.DB.Where("username = ?", req.Username).First(&user).Error; err != nil {
		log.Printf("[AUTH] Login failed (user not found): username='%s', ip=%s", req.Username, clientIP)
		failStatus := services.LoginSecurity.RecordFailure(clientIP, req.Username)
		if failStatus.Locked {
			c.JSON(http.StatusTooManyRequests, gin.H{
				"error": fmt.Sprintf("连续登录失败次数达到上限，已被临时锁定，请在 %d 分钟后再试", failStatus.RemainingMinutes),
			})
			return
		}
		c.JSON(http.StatusUnauthorized, gin.H{"error": "用户名或密码错误"})
		return
	}

	if err := bcrypt.CompareHashAndPassword([]byte(user.Password), []byte(req.Password)); err != nil {
		log.Printf("[AUTH] Login failed (wrong password): username='%s', ip=%s", req.Username, clientIP)
		failStatus := services.LoginSecurity.RecordFailure(clientIP, req.Username)
		if failStatus.Locked {
			c.JSON(http.StatusTooManyRequests, gin.H{
				"error": fmt.Sprintf("连续密码错误达到上限，账号已被临时锁定，请在 %d 分钟后再试", failStatus.RemainingMinutes),
			})
			return
		}
		tip := "用户名或密码错误"
		if failStatus.RemainingAttempt > 0 {
			tip = fmt.Sprintf("用户名或密码错误，还可尝试 %d 次", failStatus.RemainingAttempt)
		}
		c.JSON(http.StatusUnauthorized, gin.H{"error": tip})
		return
	}

	services.LoginSecurity.RecordSuccess(clientIP, req.Username)

	// Generate JWT
	expirationTime := time.Now().Add(7 * 24 * time.Hour)
	claims := &models.Claims{
		ID:       user.ID,
		Username: user.Username,
		Role:     user.Role,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(expirationTime),
		},
	}

	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	tokenString, err := token.SignedString([]byte(config.AppConfig.JWTSecret))
	if err != nil {
		log.Printf("[AUTH] Failed to generate token: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to generate token"})
		return
	}

	// Set cookie using helper
	middleware.SetAuthCookie(c, tokenString, 3600*24*7)
	log.Printf("[AUTH] Login success: username='%s' (id=%d, role=%s), ip=%s, https=%v", user.Username, user.ID, user.Role, clientIP, isHttps)

	c.JSON(http.StatusOK, gin.H{
		"token": tokenString,
		"user": gin.H{
			"id":       user.ID,
			"username": user.Username,
			"nickname": user.Nickname,
			"avatar":   user.Avatar, // 👈 新增头像字段下发
			"role":     user.Role,
		},
	})
}

func Verify(c *gin.Context) {
	// 👈 改为手动静默校验
	tokenString, claims, _ := middleware.GetTokenFromRequest(c)
	if tokenString == "" {
		c.JSON(http.StatusOK, gin.H{"authenticated": false})
		return
	}

	// Re-fetch user from DB to get latest info
	var user models.User
	if err := database.DB.First(&user, claims.ID).Error; err != nil {
		c.JSON(http.StatusOK, gin.H{"authenticated": false})
		return
	}

	// 自动登录静默校验成功后，重新刷入 Cookie，防止移动端原生请求（如图片、Websocket）因为 Cookie 失效而报错
	middleware.SetAuthCookie(c, tokenString, 3600*24*7)

	c.JSON(http.StatusOK, gin.H{
		"authenticated": true,
		"token":         tokenString,
		"user": gin.H{
			"id":       user.ID,
			"username": user.Username,
			"nickname": user.Nickname,
			"avatar":   user.Avatar,
			"role":     user.Role,
		},
	})
}

func Logout(c *gin.Context) {
	middleware.SetAuthCookie(c, "", -1)
	c.JSON(http.StatusOK, gin.H{"message": "Logged out"})
}

func Register(c *gin.Context) {
	// 🔒 安全校验：先检查系统是否允许注册
	var regSetting models.Setting
	if err := database.DB.Where("key = ?", "allow_registration").First(&regSetting).Error; err == nil {
		if regSetting.Value != "true" {
			c.JSON(http.StatusForbidden, gin.H{"error": "注册功能已关闭"})
			return
		}
	}
	// 如果数据库中没有这个设置项，默认允许注册（与 GetPublicSettings 行为一致）

	var req struct {
		Username string `json:"username" binding:"required"`
		Password string `json:"password" binding:"required"`
		Nickname string `json:"nickname"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	hashedPassword, _ := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	
	// 获取默认分类权限设置
	defaultPerms := "[]"
	var setting models.Setting
	if err := database.DB.Where("key = ?", "default_category_permissions").First(&setting).Error; err == nil {
		defaultPerms = setting.Value
	}

	now := time.Now().UnixMilli()
	user := models.User{
		Username:            req.Username,
		Password:            string(hashedPassword),
		Nickname:            req.Nickname,
		Role:                "user", // Default role
		CategoryPermissions: defaultPerms,
		CreatedAt:           now,
		UpdatedAt:           now,
	}

	if err := database.DB.Create(&user).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "User already exists or failed to create"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "User registered successfully"})
}
