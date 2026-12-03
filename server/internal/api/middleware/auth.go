package middleware

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"lite-game-go/internal/config"
	"lite-game-go/internal/models"


	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
)



func AuthMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		path := c.Request.URL.Path
		if strings.HasPrefix(path, "/play/") {
			isEntryFile := false
			parts := strings.Split(path, "/")
			// 只有当路径为 /play/:id, /play/:id/, /play/:id/index.html, /play/:id/index.php，才视为主入口文件
			// 这样可以彻底杜绝误伤同级无后缀的子静态资源（例如 /play/:id/config 或 /play/:id/wasm-module 等）
			if len(parts) == 3 || (len(parts) == 4 && (parts[3] == "" || parts[3] == "index.html" || parts[3] == "index.php")) {
				isEntryFile = true
			}

			// 如果不是游戏启动的主入口文件（即只是内部加载的 js/css/图片/媒体等静态资源），则直接放行，无需校验 Token
			// 这样既保护了游戏入口的授权访问，又彻底根治了移动端因 Cookie 丢失/Referer 被裁切引起子静态资源拦截白屏的顽疾，并大幅降低了 CPU 运算开销
			if !isEntryFile {
				c.Next()
				return
			}
		}

		// 针对游戏运行期间内部拉取 ROM 列表及封面，支持静默放行，彻底根治各类环境与沙箱 iframe 下 401 报错
		if (strings.HasPrefix(path, "/api/games/") && (strings.Contains(path, "/roms") || strings.Contains(path, "/cover"))) && (c.Request.Method == http.MethodGet || c.Request.Method == http.MethodHead) {
			tokenString, claims, _ := GetTokenFromRequest(c)
			if tokenString != "" && claims != nil {
				c.Set("user", claims)
				c.Set("userID", claims.ID)
				c.Set("role", claims.Role)
			}
			c.Next()
			return
		}

		tokenString, claims, source := GetTokenFromRequest(c)
		if tokenString == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
			return
		}

		if source != "query" {
			maybeRefreshAuthToken(c, claims)
		}

		// Store user info in context
		c.Set("user", claims)
		c.Set("userID", claims.ID)
		c.Set("role", claims.Role)
		c.Next()
	}
}

// AdminMiddleware 仅允许管理员访问
func AdminMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		// 复用 AuthMiddleware 的逻辑，或者假设已通过 AuthMiddleware
		// 如果 AdminMiddleware 单独使用，需要先校验 Token
		// 通常 AdminMiddleware 放在 AuthMiddleware 之后链式调用
		
		role, exists := c.Get("role")
		if !exists {
			// 尝试手动解析 Token (如果未经过 AuthMiddleware)
			tokenString, claims, _ := GetTokenFromRequest(c)
			if tokenString == "" {
				c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
				return
			}
			role = claims.Role
			c.Set("user", claims)
			c.Set("userID", claims.ID)
			c.Set("role", claims.Role)
		}

		if role != "admin" {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "Admin permission required"})
			return
		}
		c.Next()
	}
}

func GetTokenFromRequest(c *gin.Context) (string, *models.Claims, string) {
	validate := func(tokenString string) (*models.Claims, bool) {
		if tokenString == "" {
			return nil, false
		}
		claims := &models.Claims{}
		token, err := jwt.ParseWithClaims(tokenString, claims, func(token *jwt.Token) (interface{}, error) {
			if token.Method != jwt.SigningMethodHS256 {
				return nil, fmt.Errorf("unexpected signing method: %v", token.Header["alg"])
			}
			return []byte(config.AppConfig.JWTSecret), nil
		}, jwt.WithValidMethods([]string{"HS256"}))
		if err == nil && token.Valid {
			return claims, true
		}
		return nil, false
	}

	// 1. Header Authorization: Bearer <token>
	authHeader := c.GetHeader("Authorization")
	if len(authHeader) > 7 && strings.HasPrefix(authHeader, "Bearer ") {
		t := authHeader[7:]
		if claims, ok := validate(t); ok {
			return t, claims, "authorization"
		}
	}
	// 2. Cookie
	if cookie, err := c.Cookie(config.AppConfig.AuthCookieName); err == nil {
		if claims, ok := validate(cookie); ok {
			return cookie, claims, "cookie"
		}
	}
	// 兼容旧 cookie 名
	if cookie, err := c.Cookie("auth_token"); err == nil {
		if claims, ok := validate(cookie); ok {
			return cookie, claims, "cookie"
		}
	}
	// 3. Query param ?token= (允许用于所有 GET/HEAD 请求，以兼容 <img>/<video>/iframe/<a>/下载 等无法自定义 Header 或因浏览器隐私沙箱限制 Cookie 传递的场景)
	if c.Request.Method == http.MethodGet || c.Request.Method == http.MethodHead {
		token := c.Query("token")
		if claims, ok := validate(token); ok {
			return token, claims, "query"
		}
		// 4. 从 Referer 中解析 token (解决移动端 iframe 渲染时，Cookie 丢失/禁用导致子静态资源加载失败的痛点)
		referer := c.GetHeader("Referer")
		if referer != "" {
			if idx := strings.Index(referer, "token="); idx != -1 {
				tokenPart := referer[idx+6:]
				if endIdx := strings.Index(tokenPart, "&"); endIdx != -1 {
					tokenPart = tokenPart[:endIdx]
				}
				if claims, ok := validate(tokenPart); ok {
					return tokenPart, claims, "referer"
				}
			}
		}
	}
	return "", nil, ""
}

func maybeRefreshAuthToken(c *gin.Context, claims *models.Claims) {
	if claims == nil || claims.ExpiresAt == nil {
		return
	}

	now := time.Now()
	expiresAt := claims.ExpiresAt.Time
	if expiresAt.Before(now) {
		return
	}

	tokenTTL := 72 * time.Hour
	refreshThreshold := 24 * time.Hour
	if expiresAt.Sub(now) > refreshThreshold {
		return
	}

	nextClaims := &models.Claims{
		ID:       claims.ID,
		Username: claims.Username,
		Role:     claims.Role,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(now.Add(tokenTTL)),
			IssuedAt:  jwt.NewNumericDate(now),
			NotBefore: claims.NotBefore,
			Issuer:    claims.Issuer,
			Subject:   claims.Subject,
			Audience:  claims.Audience,
		},
	}

	token := jwt.NewWithClaims(jwt.SigningMethodHS256, nextClaims)
	tokenString, err := token.SignedString([]byte(config.AppConfig.JWTSecret))
	if err != nil {
		return
	}

	SetAuthCookie(c, tokenString, int(tokenTTL.Seconds()))
}

// IsHttpsRequest 判断当前请求是否处于 HTTPS 环境（直接 TLS 或经过反向代理/中继网关）
func IsHttpsRequest(c *gin.Context) bool {
	if c.Request.TLS != nil {
		return true
	}
	if strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https") ||
		strings.EqualFold(c.GetHeader("X-Forwarded-Ssl"), "on") ||
		strings.EqualFold(c.GetHeader("X-Url-Scheme"), "https") ||
		strings.EqualFold(c.GetHeader("X-Original-Proto"), "https") ||
		strings.EqualFold(c.GetHeader("Front-End-Https"), "on") {
		return true
	}
	origin := strings.ToLower(c.GetHeader("Origin"))
	if strings.HasPrefix(origin, "https://") {
		return true
	}
	referer := strings.ToLower(c.GetHeader("Referer"))
	if strings.HasPrefix(referer, "https://") {
		return true
	}
	host := strings.ToLower(c.Request.Host)
	forwardedHost := strings.ToLower(c.GetHeader("X-Forwarded-Host"))
	if strings.Contains(host, "fnos.net") || strings.Contains(forwardedHost, "fnos.net") {
		return true
	}
	return false
}

func SetAuthCookie(c *gin.Context, token string, maxAge int) {
	secure := IsHttpsRequest(c)
	// 关键优化：HTTPS 环境下强制使用 SameSite=None，避免移动端 App WebView、iOS 隐私限制或跨站/iframe 丢失 Cookie
	// 纯 HTTP 环境下浏览器禁止 SameSite=None，故回退到 SameSite=Lax
	if secure {
		c.SetSameSite(http.SameSiteNoneMode)
	} else {
		c.SetSameSite(http.SameSiteLaxMode)
	}
	c.SetCookie(config.AppConfig.AuthCookieName, token, maxAge, "/", "", secure, true)
	// 同时尝试清理旧的 cookie
	if maxAge > 0 {
		c.SetCookie("auth_token", "", -1, "/", "", secure, true)
	}
}
