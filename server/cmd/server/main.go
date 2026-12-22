package main

import (
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"lite-game-go/internal/api"
	"lite-game-go/internal/config"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"

	"github.com/gin-gonic/gin"
)

// 日志瘦身保护机制，防止 info.log 撑爆硬盘
func checkAndCleanLog() {
	logFile := "info.log"
	if pkgVar := os.Getenv("TRIM_PKGVAR"); pkgVar != "" {
		logFile = filepath.Join(pkgVar, "info.log")
	}

	info, err := os.Stat(logFile)
	if err != nil {
		return
	}

	const maxSize = 10 * 1024 * 1024

	if info.Size() > maxSize {
		err = os.Truncate(logFile, 0)
		if err != nil {
			log.Printf("[⚠️ WARN] 尝试清理 %s 失败: %v\n", logFile, err)
		} else {
			log.Printf("[✅ OK] %s 文件体积过大 (超过10MB)，已自动清空重置！\n", logFile)
		}
	}
}

func startLogCleanupTicker() {
	go func() {
		// 每 2 小时自动检查并清理一次日志
		ticker := time.NewTicker(4 * time.Hour)
		defer ticker.Stop()
		for range ticker.C {
			checkAndCleanLog()
		}
	}()
}

func main() {
	checkAndCleanLog()
	startLogCleanupTicker()

	// 确保 WASM 与模拟器静态资源在 Docker / Alpine 等极简环境下的 MIME 类型正确
	mime.AddExtensionType(".wasm", "application/wasm")
	mime.AddExtensionType(".data", "application/octet-stream")
	mime.AddExtensionType(".nes", "application/octet-stream")
	mime.AddExtensionType(".gba", "application/octet-stream")
	mime.AddExtensionType(".sfc", "application/octet-stream")
	mime.AddExtensionType(".smc", "application/octet-stream")
	mime.AddExtensionType(".gb", "application/octet-stream")
	mime.AddExtensionType(".gbc", "application/octet-stream")
	mime.AddExtensionType(".md", "application/octet-stream")
	mime.AddExtensionType(".bin", "application/octet-stream")
	mime.AddExtensionType(".iso", "application/octet-stream")
	mime.AddExtensionType(".cue", "text/plain")
	mime.AddExtensionType(".json", "application/json")
	mime.AddExtensionType(".js", "application/javascript")
	mime.AddExtensionType(".css", "text/css")

	// Load config
	config.Load()
	if config.AppConfig.JWTSecret == "default-insecure-secret" {
		log.Printf("WARNING: JWT_SECRET is using an insecure default; set JWT_SECRET or provide jwt.secret")
	}

	if strings.TrimSpace(os.Getenv("GIN_MODE")) == "" {
		gin.SetMode(gin.ReleaseMode)
	}

	// Init DB
	database.Init()
	for _, key := range []string{"ipv4", "ipv6"} {
		if err := applyInstallAccess(key); err != nil {
			log.Fatalf("Cannot apply installation %s setting: %v", key, err)
		}
	}

	// Init Router
	r := gin.New()
	r.Use(gin.Logger(), gin.Recovery())
	api.SetupRouter(r)

	// Start server
	addr := ":" + config.AppConfig.Port
	if len(config.AppConfig.Port) > 0 && config.AppConfig.Port[0] == ':' {
		addr = config.AppConfig.Port
	}

	public4, enable6 := publicEnabled("ipv4"), publicEnabled("ipv6")
	listeners, err := listenTCP(addr, public4, enable6)
	if err != nil {
		log.Fatal(err)
	}
	handler := accessHandler(r, public4, enable6)
	for _, ln := range listeners[1:] {
		log.Printf("Listening on %s", ln.Addr())
		go func(l net.Listener) {
			log.Fatalf("Listener %s stopped: %v", l.Addr(), http.Serve(l, handler))
		}(ln)
	}
	log.Printf("Listening on %s", listeners[0].Addr())
	log.Fatal(http.Serve(listeners[0], handler))
}

// Always bind loopback first in LAN mode. Never fall back to a wildcard.
func listenTCP(addr string, public4, enable6 bool) ([]net.Listener, error) {
	if !public4 {
		addr = "127.0.0.1" + addr
	}
	first, err := net.Listen("tcp4", addr)
	if err != nil {
		return nil, err
	}
	listeners := []net.Listener{first}
	port := first.Addr().(*net.TCPAddr).Port
	bind := func(network string, ip net.IP) {
		l, err := net.ListenTCP(network, &net.TCPAddr{IP: ip, Port: port})
		if err != nil {
			log.Printf("Cannot listen on %s: %v", ip, err)
			return
		}
		listeners = append(listeners, l)
	}
	if !public4 {
		addrs, err := net.InterfaceAddrs()
		if err != nil {
			log.Printf("Cannot enumerate LAN addresses: %v", err)
		}
		seen := map[string]bool{}
		for _, a := range addrs {
			subnet, ok := a.(*net.IPNet)
			if !ok {
				continue
			}
			ip := subnet.IP.To4()
			if ip == nil || !(ip.IsPrivate() || ip.IsLinkLocalUnicast()) || seen[ip.String()] {
				continue
			}
			seen[ip.String()] = true
			bind("tcp4", ip)
		}
	}
	if enable6 {
		bind("tcp6", net.IPv6unspecified)
	}
	return listeners, nil
}

func applyInstallAccess(key string) error {
	dir := os.Getenv("TRIM_PKGVAR")
	if dir == "" {
		return nil
	}
	path := filepath.Join(dir, ".install_"+key)
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	value := "false"
	if strings.TrimSpace(string(data)) == "true" {
		value = "true"
	}
	if err := database.DB.Save(&models.Setting{Key: key + "_enabled", Value: value}).Error; err != nil {
		return err
	}
	return os.Remove(path)
}

func publicEnabled(key string) bool {
	var setting models.Setting
	if err := database.DB.Where("key = ?", key+"_enabled").Find(&setting).Error; err != nil {
		log.Printf("Public %s disabled: cannot read setting: %v", key, err)
		return false
	}
	return setting.Value == "true"
}
