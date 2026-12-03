package config

import (
	"crypto/rand"
	"encoding/base64"
	"log"
	"os"
	"path/filepath"
	"strings"
)

type Config struct {
	DBPath    string
	Port      string
	JWTSecret string
	DataDir   string
	
	// Admin Init
	AdminUser string
	AdminPass string
	PkgVarDir string
	AuthCookieName string
	EnableCoopCoep bool
}

var AppConfig *Config

func Load() {
	AppConfig = &Config{
		DBPath:    getEnv("DB_PATH", "litegame.sqlite"),
		Port:      getEnv("PORT", "8666"),
		JWTSecret: getEnv("JWT_SECRET", "default-insecure-secret"), 
		DataDir:   getEnv("DATA_DIR", "."),
		
		AdminUser: getEnv("ADMIN_USERNAME", ""),
		AdminPass: getEnv("ADMIN_PASSWORD", ""),
		PkgVarDir: getEnv("TRIM_PKGVAR", ""),
		AuthCookieName: getEnv("AUTH_COOKIE_NAME", "litegame_auth_token"),
		EnableCoopCoep: strings.ToLower(getEnv("ENABLE_COOP_COEP", "false")) == "true" || getEnv("ENABLE_COOP_COEP", "0") == "1",
	}

	envSecret := strings.TrimSpace(getEnv("JWT_SECRET", ""))
	if envSecret != "" && !isWeakOrDefaultSecret(envSecret) {
		AppConfig.JWTSecret = envSecret
		return
	}
	if envSecret != "" && isWeakOrDefaultSecret(envSecret) {
		log.Printf("[SECURITY] Ignoring weak JWT_SECRET environment variable; falling back to persistent high-entropy secret")
	}

	loadedFromFile := false

	if content, err := os.ReadFile("jwt.secret"); err == nil {
		candidate := strings.TrimSpace(string(content))
		if !isWeakOrDefaultSecret(candidate) {
			AppConfig.JWTSecret = candidate
			loadedFromFile = true
		} else {
			log.Printf("[SECURITY] Detected weak jwt.secret in working directory; rotating to high-entropy secret")
		}
	}

	if !loadedFromFile && strings.TrimSpace(AppConfig.DataDir) != "" {
		if content, err := os.ReadFile(filepath.Join(strings.TrimSpace(AppConfig.DataDir), "jwt.secret")); err == nil {
			candidate := strings.TrimSpace(string(content))
			if !isWeakOrDefaultSecret(candidate) {
				AppConfig.JWTSecret = candidate
				loadedFromFile = true
			} else {
				log.Printf("[SECURITY] Detected weak jwt.secret in DataDir; rotating to high-entropy secret")
			}
		}
	}

	if !loadedFromFile {
		secretBytes := make([]byte, 48)
		if _, err := rand.Read(secretBytes); err == nil {
			secret := base64.RawURLEncoding.EncodeToString(secretBytes)
			targetDir := strings.TrimSpace(AppConfig.DataDir)
			if targetDir == "" {
				targetDir = "."
			}
			secretPath := filepath.Join(targetDir, "jwt.secret")

			if f, err := os.OpenFile(secretPath, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0600); err == nil {
				_, _ = f.WriteString(secret + "\n")
				_ = f.Close()
				AppConfig.JWTSecret = secret
				log.Printf("Generated JWT secret at %s", secretPath)
			} else {
				if content, readErr := os.ReadFile(secretPath); readErr == nil && !isWeakOrDefaultSecret(strings.TrimSpace(string(content))) {
					AppConfig.JWTSecret = strings.TrimSpace(string(content))
				} else {
					AppConfig.JWTSecret = secret
					log.Printf("WARNING: Failed to persist jwt.secret to %s: %v", secretPath, err)
				}
			}
		} else {
			log.Printf("WARNING: Failed to generate secure JWT secret: %v", err)
		}
	}
}

func isWeakOrDefaultSecret(secret string) bool {
	s := strings.TrimSpace(secret)
	if len(s) < 32 {
		return true
	}
	lower := strings.ToLower(s)
	weakKeywords := []string{
		"default-insecure-secret",
		"secret",
		"default_secret",
		"admin",
		"admin123",
		"litereader",
		"litevideo",
		"litegame",
	}
	for _, kw := range weakKeywords {
		if lower == kw {
			return true
		}
	}
	return false
}

func getEnv(key, fallback string) string {
	if value, exists := os.LookupEnv(key); exists {
		return value
	}
	return fallback
}
