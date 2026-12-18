package handlers

import (
	"archive/zip"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"

	"strings"
	"time"

	"lite-game-go/internal/api/middleware"
	"lite-game-go/internal/config"
	"lite-game-go/internal/database"
	"lite-game-go/internal/models"

	"github.com/gin-gonic/gin"
	"golang.org/x/text/encoding/simplifiedchinese"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// getOnlyLetterInitial 获取单个字符的大写纯字母首字母（过滤数字与符号）
func getOnlyLetterInitial(r rune) string {
	if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') {
		return strings.ToUpper(string(r))
	}

	gbkBytes, err := simplifiedchinese.GBK.NewEncoder().Bytes([]byte(string(r)))
	if err != nil || len(gbkBytes) < 2 {
		return ""
	}

	code := int(gbkBytes[0])<<8 + int(gbkBytes[1])
	if code >= 0xB0A1 && code <= 0xB0C4 {
		return "A"
	}
	if code >= 0xB0C5 && code <= 0xB2C0 {
		return "B"
	}
	if code >= 0xB2C1 && code <= 0xB4ED {
		return "C"
	}
	if code >= 0xB4EE && code <= 0xB6EA {
		return "D"
	}
	if code >= 0xB6EB && code <= 0xB7A4 {
		return "E"
	}
	if code >= 0xB7A5 && code <= 0xB8C0 {
		return "F"
	}
	if code >= 0xB8C1 && code <= 0xB9FE {
		return "G"
	}
	if code >= 0xBAA1 && code <= 0xBBF7 {
		return "H"
	}
	if code >= 0xBBF8 && code <= 0xBFA5 {
		return "J"
	}
	if code >= 0xBFA6 && code <= 0xC0AC {
		return "K"
	}
	if code >= 0xC0AD && code <= 0xC2E7 {
		return "L"
	}
	if code >= 0xC2E8 && code <= 0xC4C2 {
		return "M"
	}
	if code >= 0xC4C3 && code <= 0xC5B5 {
		return "N"
	}
	if code >= 0xC5B6 && code <= 0xC5BD {
		return "O"
	}
	if code >= 0xC5BE && code <= 0xC7C9 {
		return "P"
	}
	if code >= 0xC7CA && code <= 0xC8F5 {
		return "Q"
	}
	if code >= 0xC8F6 && code <= 0xC9F8 {
		return "R"
	}
	if code >= 0xC9F9 && code <= 0xCBF9 {
		return "S"
	}
	if code >= 0xCBFA && code <= 0xCDDA {
		return "T"
	}
	if code >= 0xCDDB && code <= 0xCEF3 {
		return "W"
	}
	if code >= 0xCEF4 && code <= 0xD1B8 {
		return "X"
	}
	if code >= 0xD1B9 && code <= 0xD4D0 {
		return "Y"
	}
	if code >= 0xD4D1 && code <= 0xD7F9 {
		return "Z"
	}
	return ""
}

// getGameInitialsCode 提炼游戏大写纯字母首字母 + 格式化序号（例如："拳皇97" + ID 12 -> "QH12"）
func getGameInitialsCode(name string, id uint) string {
	var initials strings.Builder
	for _, r := range name {
		initial := getOnlyLetterInitial(r)
		if initial != "" {
			initials.WriteString(initial)
		}
		if initials.Len() >= 6 {
			break
		}
	}

	code := initials.String()
	if code == "" {
		code = "G"
	}

	return fmt.Sprintf("%s%02d", code, id)
}

// copyDir 递归复制目录（当 os.Rename 跨分区失败时使用）
func copyDir(src, dst string) error {
	return filepath.Walk(src, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		relPath, _ := filepath.Rel(src, path)
		targetPath := filepath.Join(dst, relPath)

		if info.IsDir() {
			return os.MkdirAll(targetPath, info.Mode())
		}

		srcFile, err := os.Open(path)
		if err != nil {
			return err
		}
		defer srcFile.Close()

		if err := os.MkdirAll(filepath.Dir(targetPath), 0755); err != nil {
			return err
		}
		dstFile, err := os.Create(targetPath)
		if err != nil {
			return err
		}
		defer dstFile.Close()

		_, err = io.Copy(dstFile, srcFile)
		return err
	})
}

// resolveGamePath 根据 mount_path 解析游戏文件的实际磁盘路径
// 支持两种模式：
// 1. 绝对路径：/vol1/1000/个人/游戏/xxx/game → 直接使用
// 2. 相对路径：my_game → 拼接为 DataDir/games/my_game
func resolveGamePath(mountPath string) string {
	if filepath.IsAbs(mountPath) {
		return filepath.Clean(mountPath)
	}
	return filepath.Join(config.AppConfig.DataDir, "games", mountPath)
}

var cacheableRomExts = map[string]bool{
	".nes": true, ".fc": true, ".gba": true, ".sfc": true, ".smc": true,
	".gb": true, ".gbc": true, ".md": true, ".gen": true, ".smd": true,
	".n64": true, ".z64": true, ".nds": true, ".zip": true, ".bin": true,
	".cue": true, ".img": true, ".iso": true, ".chd": true, ".pbp": true,
	".m3u": true, ".ws": true, ".wsc": true, ".ngp": true, ".ngc": true,
	".gg": true, ".sms": true, ".a26": true, ".a78": true, ".lnx": true,
	".32x": true, ".pce": true, ".vb": true, ".j64": true, ".jag": true,
	".a52": true, ".col": true, ".swf": true, ".rom": true,
}

// ServeGameFile 动态提供游戏静态文件（支持绝对/相对挂载路径）
// 路由: GET /play/:id/*filepath
func ServeGameFile(c *gin.Context) {
	// 👈 核心防御：针对游戏静态资源与单 ROM 文件，按同源/白名单策略设置跨域允许与缓存策略
	origin := c.GetHeader("Origin")
	if origin != "" {
		if middleware.IsOriginAllowed(c.Request, origin) {
			c.Header("Access-Control-Allow-Origin", origin)
			c.Header("Access-Control-Allow-Credentials", "true")
			c.Header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
			c.Header("Access-Control-Allow-Headers", "Content-Type, Authorization, Range, Origin, Accept, X-Requested-With")
		}
		c.Header("Vary", "Origin")
	}

	if c.Request.Method == http.MethodOptions {
		c.AbortWithStatus(http.StatusNoContent)
		return
	}

	reqExt := strings.ToLower(filepath.Ext(c.Param("filepath")))
	if cacheableRomExts[reqExt] {
		c.Header("Cache-Control", "private, max-age=604800")
	} else {
		c.Header("Cache-Control", "no-cache, no-store, must-revalidate, max-age=0")
		c.Header("Pragma", "no-cache")
		c.Header("Expires", "0")
		c.Request.Header.Del("If-Modified-Since")
		c.Request.Header.Del("If-None-Match")
	}

	id := c.Param("id")
	reqPath := c.Param("filepath") // e.g. "/index.html" or "/assets/main.js"

	var game models.Game
	if err := database.DB.First(&game, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Game not found"})
		return
	}

	gameRoot := resolveGamePath(game.MountPath)

	// 如果挂载路径本身就是一个独立的单 ROM 文件（如 /games/contra.nes 或 game_123.zip）
	rootInfo, rootErr := os.Stat(gameRoot)
	if rootErr == nil && !rootInfo.IsDir() {
		c.File(gameRoot)
		return
	}

	// 安全检查：确保请求路径不会逃逸出游戏根目录
	cleanReqPath := strings.TrimPrefix(reqPath, "/")
	if unescaped, err := url.PathUnescape(cleanReqPath); err == nil {
		cleanReqPath = unescaped
	}
	cleanReqPath = strings.TrimPrefix(cleanReqPath, "/")

	// 👈 核心兼容修复：部分游戏/Unity/团结引擎/CDN代理脚本会以 window.location.pathname 错误拼接相对路径，
	// 导致请求形如 /play/:id/index.html/StreamingAssets/... 或 /play/:id/index.php/assets/...
	// 此时必须剥离冗余的 index.html/ 或 index.php/ 前缀，恢复真实的磁盘资源路径，彻底解决 500 Internal Server Error
	if strings.HasPrefix(cleanReqPath, "index.html/") {
		cleanReqPath = strings.TrimPrefix(cleanReqPath, "index.html/")
	} else if strings.HasPrefix(cleanReqPath, "index.htm/") {
		cleanReqPath = strings.TrimPrefix(cleanReqPath, "index.htm/")
	} else if strings.HasPrefix(cleanReqPath, "index.php/") {
		cleanReqPath = strings.TrimPrefix(cleanReqPath, "index.php/")
	}

	fullPath := filepath.Join(gameRoot, filepath.FromSlash(cleanReqPath))
	fullPath = filepath.Clean(fullPath)
	if !strings.HasPrefix(fullPath, filepath.Clean(gameRoot)) {
		c.JSON(http.StatusForbidden, gin.H{"error": "Access denied"})
		return
	}

	info, err := os.Stat(fullPath)
	if err != nil {
		if os.IsNotExist(err) || strings.Contains(strings.ToLower(err.Error()), "not a directory") {
			// 智能回退：如果是请求 index.html 没找到，依次尝试同目录下的 index.htm 与 index.php
			if filepath.Base(fullPath) == "index.html" {
				htmPath := filepath.Join(filepath.Dir(fullPath), "index.htm")
				if _, errHtm := os.Stat(htmPath); errHtm == nil {
					serveIsolatedGameHTML(c, id, htmPath)
					return
				}
				phpPath := filepath.Join(filepath.Dir(fullPath), "index.php")
				if _, errPhp := os.Stat(phpPath); errPhp == nil {
					// 找到了 index.php，强制设定 MIME 类型为网页，防止浏览器将其作为文本下载或展示源码
					c.Header("Content-Type", "text/html; charset=utf-8")
					c.File(phpPath)
					return
				}
			}
			c.JSON(http.StatusNotFound, gin.H{"error": "file_not_found", "message": "游戏启动文件不存在: " + reqPath})
			return
		}

		// 拦截权限不足错误
		if os.IsPermission(err) || strings.Contains(strings.ToLower(err.Error()), "permission") {
			c.JSON(http.StatusForbidden, gin.H{
				"error":   "permission_denied",
				"message": "读取游戏文件失败，权限不足！请前往 fnOS 应用中心 -> 已安装应用 -> 轻游戏设置，为该应用的游戏存储文件夹授予读取与写入权限。",
			})
			return
		}

		c.JSON(http.StatusInternalServerError, gin.H{"error": "internal_error", "message": err.Error()})
		return
	}

	// 场景 2：请求的是一个目录（比如游戏内部跳转到了 ./）
	// 👈 核心拦截：绝对禁止展示你在截图里看到的那种文件列表！
	if info.IsDir() {
		// 优先找 index.html
		indexPath := filepath.Join(fullPath, "index.html")
		if _, err := os.Stat(indexPath); err == nil {
			serveIsolatedGameHTML(c, id, indexPath)
			return
		}

		// 退而求其次找 index.php
		phpPath := filepath.Join(fullPath, "index.php")
		if _, err := os.Stat(phpPath); err == nil {
			c.Header("Content-Type", "text/html; charset=utf-8") // 强制按网页解析
			c.File(phpPath)
			return
		}

		// 如果都没有，直接拒绝访问，保护服务器目录隐私
		c.JSON(http.StatusForbidden, gin.H{"error": "Directory listing denied. No index file found."})
		return
	}

	isHTML := strings.HasSuffix(strings.ToLower(fullPath), ".html") || strings.HasSuffix(strings.ToLower(fullPath), ".htm")
	if isHTML {
		serveIsolatedGameHTML(c, id, fullPath)
		return
	}

	if strings.HasSuffix(fullPath, ".php") {
		c.Header("Content-Type", "text/html; charset=utf-8")
	}

	c.File(fullPath)
}

// serveIsolatedGameHTML 为 H5 游戏入口 HTML 动态注入独立隔离沙箱脚本
// 彻底解决同源（相同 IP:Port）下多游戏之间的 LocalStorage 污染、IndexedDB 版本冲突、ServiceWorker 劫持与 WebGL 显存泄露
func serveIsolatedGameHTML(c *gin.Context, gameID string, filePath string) {
	c.Header("Content-Type", "text/html; charset=utf-8")
	data, err := os.ReadFile(filePath)
	if err != nil {
		c.File(filePath)
		return
	}

	sandboxScript := fmt.Sprintf(`<script data-litegame-sandbox="true">
(function() {
    var GAME_ID = "%s";
    var STORAGE_PREFIX = "__lg_g" + GAME_ID + "_";

    // 1. 注销并屏蔽 ServiceWorker, 严禁任意游戏注册全局 SW 劫持 Origin 网络请求
    if (window.navigator && window.navigator.serviceWorker) {
        try {
            if (window.navigator.serviceWorker.getRegistrations) {
                window.navigator.serviceWorker.getRegistrations().then(function(regs) {
                    if (regs && regs.length) {
                        for (var i = 0; i < regs.length; i++) {
                            try { regs[i].unregister(); } catch(e) {}
                        }
                    }
                }).catch(function() {});
            }
        } catch (e) {}
        try {
            window.navigator.serviceWorker.register = function() {
                return Promise.reject(new Error("ServiceWorker is disabled for game multi-tenant isolation"));
            };
        } catch (e) {}
    }

    // 2. LocalStorage & SessionStorage 命名空间隔离沙箱
    var rawLocalStorageSet = null;
    var rawLocalStorageGet = null;
    var rawLocalStorageRemove = null;
    var rawLocalStorage = null;
    var volatileLocalStorage = Object.create(null);
    var pendingLegacyMigration = Object.create(null);
    try {
        if (window.localStorage && window.localStorage.setItem) {
            rawLocalStorage = window.localStorage;
            rawLocalStorageSet = window.localStorage.setItem.bind(window.localStorage);
            rawLocalStorageGet = window.localStorage.getItem.bind(window.localStorage);
            rawLocalStorageRemove = window.localStorage.removeItem.bind(window.localStorage);
        }
    } catch (e) {}

    // 通过桥接页预装的键值先进入同步内存视图，游戏脚本执行前已完成云端和主应用 IndexedDB 恢复。
    try {
        var injectedSaves = window.parent && window.parent.__litegameH5InitialSaves;
        if (injectedSaves && typeof injectedSaves === 'object') {
            for (var injectedKey in injectedSaves) {
                if (!Object.prototype.hasOwnProperty.call(injectedSaves, injectedKey)) continue;
                var localKey = injectedKey.indexOf(STORAGE_PREFIX) === 0
                    ? injectedKey.substring(STORAGE_PREFIX.length)
                    : injectedKey;
                volatileLocalStorage[localKey] = String(injectedSaves[injectedKey]);
            }
        }
    } catch (e) {}

    function virtualLocalKeys() {
        var keys = Object.keys(volatileLocalStorage);
        if (rawLocalStorageGet && rawLocalStorage) {
            for (var i = 0; i < rawLocalStorage.length; i++) {
                var key = rawLocalStorage.key(i);
                if (key && key.indexOf(STORAGE_PREFIX) === 0) {
                    var cleanKey = key.substring(STORAGE_PREFIX.length);
                    if (keys.indexOf(cleanKey) === -1) keys.push(cleanKey);
                }
            }
        }
        return keys;
    }

    function notifyParentSaveChange(key, value, migrationKey) {
        try {
            if (window.parent && window.parent !== window) {
                var changes = {};
                changes[STORAGE_PREFIX + key] = value;
                window.parent.postMessage({
                    type: 'H5_SAVE_UPDATED',
                    gameId: GAME_ID,
                    changes: changes,
                    migrationKeys: migrationKey ? [migrationKey] : []
                }, '*');
            }
        } catch (e) {}
    }

    function createVirtualLocalStorage(storage) {
        var origGet = storage.getItem.bind(storage);
        var origSet = storage.setItem.bind(storage);
        var origRemove = storage.removeItem.bind(storage);
        var origClear = storage.clear.bind(storage);
        var origKey = storage.key.bind(storage);
        function getItem(key) {
            key = String(key);
            if (Object.prototype.hasOwnProperty.call(volatileLocalStorage, key)) return volatileLocalStorage[key];
            var isolated = origGet(STORAGE_PREFIX + key);
            if (isolated !== null) {
                volatileLocalStorage[key] = isolated;
                return isolated;
            }
            var oldValue = origGet(key);
            if (oldValue !== null) {
                volatileLocalStorage[key] = oldValue;
                pendingLegacyMigration[key] = true;
                notifyParentSaveChange(key, oldValue, key);
                return oldValue;
            }
            return null;
        }
        function setItem(key, value) {
            key = String(key);
            value = String(value);
            volatileLocalStorage[key] = value;
            // 独立打开时保留原生持久化；嵌入大厅时由主应用 IndexedDB 和云端作为持久层。
            if (!window.parent || window.parent === window) {
                origSet(STORAGE_PREFIX + key, value);
            }
            notifyParentSaveChange(key, value, null);
        }
        function removeItem(key) {
            key = String(key);
            delete volatileLocalStorage[key];
            delete pendingLegacyMigration[key];
            try { origRemove(STORAGE_PREFIX + key); } catch (e) {}
            try { origRemove(key); } catch (e) {}
            notifyParentSaveChange(key, null, null);
        }
        function clear() {
            var changes = {};
            virtualLocalKeys().forEach(function(key) {
                changes[STORAGE_PREFIX + key] = null;
                delete volatileLocalStorage[key];
            });
            for (var i = storage.length - 1; i >= 0; i--) {
                var key = origKey(i);
                if (key && key.indexOf(STORAGE_PREFIX) === 0) origRemove(key);
            }
            if (!window.parent || window.parent === window) {
                try { origClear(); } catch (e) {}
            }
            try {
                if (window.parent && window.parent !== window) {
                    window.parent.postMessage({ type: 'H5_SAVE_UPDATED', gameId: GAME_ID, changes: changes }, '*');
                }
            } catch (e) {}
        }
        function key(index) {
            var keys = virtualLocalKeys();
            return keys[index] === undefined ? null : keys[index];
        }
        try {
            return new Proxy(storage, {
                get: function(target, property) {
                    if (property === 'getItem') return getItem;
                    if (property === 'setItem') return setItem;
                    if (property === 'removeItem') return removeItem;
                    if (property === 'clear') return clear;
                    if (property === 'key') return key;
                    if (property === 'length') return virtualLocalKeys().length;
                    if (typeof property === 'string' && !(property in target)) return getItem(property);
                    return Reflect.get(target, property, target);
                },
                set: function(target, property, value) {
                    if (typeof property === 'string' && !(property in target)) {
                        setItem(property, value);
                        return true;
                    }
                    return Reflect.set(target, property, value, target);
                },
                ownKeys: function() { return virtualLocalKeys(); },
                has: function(target, property) {
                    return typeof property === 'string' && (property in target || Object.prototype.hasOwnProperty.call(volatileLocalStorage, property));
                },
                getOwnPropertyDescriptor: function(target, property) {
                    if (typeof property === 'string' && Object.prototype.hasOwnProperty.call(volatileLocalStorage, property)) {
                        return { configurable: true, enumerable: true, writable: true, value: volatileLocalStorage[property] };
                    }
                    return Object.getOwnPropertyDescriptor(target, property);
                }
            });
        } catch (e) {
            storage.getItem = getItem;
            storage.setItem = setItem;
            storage.removeItem = removeItem;
            storage.clear = clear;
            storage.key = key;
            return storage;
        }
    }

    var virtualStorageInstalled = false;
    try {
        var virtualStorage = createVirtualLocalStorage(window.localStorage);
        Object.defineProperty(window, 'localStorage', { configurable: true, value: virtualStorage });
        virtualStorageInstalled = true;
    } catch (e) {}

    window.addEventListener('message', function(event) {
        if (event.data && event.data.type === 'H5_SAVE_PERSISTED') {
            (event.data.keys || []).forEach(function(key) {
                var original = key.indexOf(STORAGE_PREFIX) === 0 ? key.substring(STORAGE_PREFIX.length) : key;
                if (pendingLegacyMigration[original]) {
                    try { rawLocalStorageRemove(original); } catch (e) {}
                    delete pendingLegacyMigration[original];
                }
            });
        }
    });

    function wrapStorage(storage, isLocal) {
        if (!storage) return;
        var origGet = storage.getItem.bind(storage);
        var origSet = storage.setItem.bind(storage);
        var origRemove = storage.removeItem.bind(storage);
        var origClear = storage.clear.bind(storage);
        var origKey = storage.key.bind(storage);

        storage.getItem = function(k) {
            if (isLocal && Object.prototype.hasOwnProperty.call(volatileLocalStorage, k)) {
                return volatileLocalStorage[k];
            }
            var val = origGet(STORAGE_PREFIX + k);
            if (val !== null && val !== undefined) {
                if (isLocal) volatileLocalStorage[k] = val;
                // 清理由旧迁移留下的完全相同副本，保留内容不同的历史键以免误删其他数据。
                if (isLocal) {
                    try {
                        if (origGet(k) === val) origRemove(k);
                    } catch (e) {}
                }
                return val;
            }
            // 核心历史兼容: 若带隔离前缀的键不存在, 无缝回退读取升级前的历史老存档!
            var oldVal = origGet(k);
            if (oldVal !== null && oldVal !== undefined) {
                if (isLocal) {
                    volatileLocalStorage[k] = oldVal;
                    pendingLegacyMigration[k] = true;
                    notifyParentSaveChange(k, oldVal, k);
                    return oldVal;
                }
                // 自动平滑迁移为当前游戏的专属隔离键, 实现历史存档无缝继承
                // 只有隔离副本成功落盘后才删除旧键，避免大存档在迁移期间重复占用配额。
                try {
                    origSet(STORAGE_PREFIX + k, oldVal);
                    origRemove(k);
                } catch (e) {}
                return oldVal;
            }
            return null;
        };
        storage.setItem = function(k, v) {
            var strVal = String(v);
            var isolatedKey = STORAGE_PREFIX + k;
            if (isLocal && window.parent && window.parent !== window) {
                volatileLocalStorage[k] = strVal;
                notifyParentSaveChange(k, strVal, null);
                return;
            }
            try {
                origSet(isolatedKey, strVal);
                if (isLocal) delete volatileLocalStorage[k];
            } catch (err) {
                // localStorage 配额耗尽时保留当前会话数据，并继续交给父应用写入云存档。
                if (!isLocal) throw err;
                volatileLocalStorage[k] = strVal;
            }
            if (!isLocal) return;
            try {
                if (window.parent && window.parent !== window) {
                    var changes = {};
                    changes[isolatedKey] = strVal;
                    window.parent.postMessage({
                        type: 'H5_SAVE_UPDATED',
                        gameId: GAME_ID,
                        changes: changes
                    }, '*');
                }
            } catch (e) {}
        };
        storage.removeItem = function(k) {
            if (isLocal) {
                delete volatileLocalStorage[k];
                delete pendingLegacyMigration[k];
            }
            origRemove(STORAGE_PREFIX + k);
            try { origRemove(k); } catch (e) {}
            if (isLocal) notifyParentSaveChange(k, null, null);
        };
        storage.key = function(index) {
            if (isLocal) return virtualLocalKeys()[index] === undefined ? null : virtualLocalKeys()[index];
            var count = 0;
            for (var i = 0; i < storage.length; i++) {
                var rawKey = origKey(i);
                if (rawKey && rawKey.indexOf(STORAGE_PREFIX) === 0) {
                    if (count === index) {
                        return rawKey.substring(STORAGE_PREFIX.length);
                    }
                    count++;
                }
            }
            return null;
        };
        storage.clear = function() {
            if (isLocal) {
                var clearChanges = {};
                virtualLocalKeys().forEach(function(key) {
                    clearChanges[STORAGE_PREFIX + key] = null;
                    delete volatileLocalStorage[key];
                });
                for (var clearIndex = storage.length - 1; clearIndex >= 0; clearIndex--) {
                    var clearKey = origKey(clearIndex);
                    if (clearKey && clearKey.indexOf(STORAGE_PREFIX) === 0) origRemove(clearKey);
                }
                try {
                    if (window.parent && window.parent !== window) {
                        window.parent.postMessage({ type: 'H5_SAVE_UPDATED', gameId: GAME_ID, changes: clearChanges }, '*');
                    }
                } catch (e) {}
                return;
            }
            var keysToRemove = [];
            for (var i = 0; i < storage.length; i++) {
                var rawKey = origKey(i);
                if (rawKey && rawKey.indexOf(STORAGE_PREFIX) === 0) {
                    keysToRemove.push(rawKey);
                }
            }
            for (var j = 0; j < keysToRemove.length; j++) {
                origRemove(keysToRemove[j]);
            }
        };
    }
    // localStorage 使用上面的同步内存适配层，sessionStorage 继续使用浏览器原生存储。
    if (!virtualStorageInstalled) {
        try { wrapStorage(rawLocalStorage, true); } catch (e) {}
    }
    try { wrapStorage(window.sessionStorage, false); } catch (e) {}

    // 3. 跨域父应用云存档握手与注入 (针对 Capacitor 安卓端跨域 iframe)
    try {
        if (window.parent && window.parent !== window) {
            window.parent.postMessage({ type: 'H5_BRIDGE_READY', gameId: GAME_ID }, '*');
        }
    } catch (e) {}

    window.addEventListener('message', function(e) {
        if (e.data && e.data.type === 'H5_SAVE_INJECT' && e.data.saves) {
            var saves = e.data.saves;
            if (typeof saves === 'object') {
                for (var k in saves) {
                    if (!Object.prototype.hasOwnProperty.call(saves, k)) continue;
                    try {
                        var localKey = (k.indexOf(STORAGE_PREFIX) === 0) ? k.substring(STORAGE_PREFIX.length) : k;
                        volatileLocalStorage[localKey] = String(saves[k]);
                    } catch (err) {}
                }
            }
        }
    });

    // 4. IndexedDB 命名空间隔离沙箱 (防止不同游戏使用相同 DB 名导致 VersionError 异常卡死)
    if (window.indexedDB && window.indexedDB.open) {
        var origIdbOpen = window.indexedDB.open.bind(window.indexedDB);
        window.indexedDB.open = function(name, version) {
            var isolatedName = STORAGE_PREFIX + name;
            if (version !== undefined && version !== null) {
                return origIdbOpen(isolatedName, version);
            }
            return origIdbOpen(isolatedName);
        };
        if (window.indexedDB.deleteDatabase) {
            var origIdbDel = window.indexedDB.deleteDatabase.bind(window.indexedDB);
            window.indexedDB.deleteDatabase = function(name) {
                return origIdbDel(STORAGE_PREFIX + name);
            };
        }
    }

    // 5. WebGL Context 自动释放守卫 (当 iframe 卸载或导航至 about:blank 时, 强行释放硬件 GPU 显存, 防止移动端 WebGL 上下文耗尽黑屏)
    var activeContexts = [];
    var origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type) {
        var ctx = origGetContext.apply(this, arguments);
        if (ctx && (type === 'webgl' || type === 'experimental-webgl' || type === 'webgl2')) {
            activeContexts.push(ctx);
        }
        return ctx;
    };
    window.addEventListener('beforeunload', function() {
        for (var i = 0; i < activeContexts.length; i++) {
            try {
                var ext = activeContexts[i].getExtension('WEBGL_lose_context');
                if (ext) ext.loseContext();
            } catch (e) {}
        }
    });
})();
</script>`, gameID)

	content := string(data)
	lowerContent := strings.ToLower(content)

	var modifiedHTML string
	if idx := strings.Index(lowerContent, "<head>"); idx != -1 {
		modifiedHTML = content[:idx+6] + sandboxScript + content[idx+6:]
	} else if idx := strings.Index(lowerContent, "<head "); idx != -1 {
		endHeadIdx := strings.Index(content[idx:], ">")
		if endHeadIdx != -1 {
			insertPoint := idx + endHeadIdx + 1
			modifiedHTML = content[:insertPoint] + sandboxScript + content[insertPoint:]
		} else {
			modifiedHTML = sandboxScript + content
		}
	} else if idx := strings.Index(lowerContent, "<html>"); idx != -1 {
		modifiedHTML = content[:idx+6] + sandboxScript + content[idx+6:]
	} else {
		modifiedHTML = sandboxScript + content
	}

	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(modifiedHTML))
}

func getRequestUser(c *gin.Context) (models.User, bool) {
	userID, exists := c.Get("userID")
	if !exists {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
		return models.User{}, false
	}

	var user models.User
	if err := database.DB.First(&user, userID).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "User not found"})
		return models.User{}, false
	}

	return user, true
}

func buildVisibleGamesQuery(user models.User) (*gorm.DB, bool) {
	query := database.DB.Model(&models.Game{})

	if user.Role != "admin" {
		query = query.Where("UPPER(game_type) NOT IN (?)", []string{"J2ME", "JAR", "JAVA", "J2ME_GAME"})
		query = query.Where("is_hidden = ?", 0)

		var allowedCategories []uint
		if user.CategoryPermissions != "" && user.CategoryPermissions != "[]" {
			_ = json.Unmarshal([]byte(user.CategoryPermissions), &allowedCategories)
		}

		if len(allowedCategories) > 0 {
			query = query.Where("category_id IN ?", allowedCategories)
		} else {
			return nil, false
		}
	}

	return query, true
}

// Keep large embedded covers inside SQLite for both full and incremental lists.
const gameListColumns = `id,name,cover_is_auto,mount_path,category_id,sort_order,is_hidden,is_landscape,tag,hot_time,game_type,created_at,updated_at,
CASE WHEN substr(cover_path,1,10)='data:image'
THEN '/api/games/' || id || '/cover?v=' || CASE WHEN updated_at>0 THEN updated_at ELSE length(CAST(cover_path AS BLOB)) END
ELSE cover_path END AS cover_path`

func normalizeGameListData(games []models.Game) {
	for i := range games {
		if games[i].GameType == "" || strings.EqualFold(games[i].GameType, "web") || strings.EqualFold(games[i].GameType, "html5") {
			games[i].GameType = "H5"
		}
		if strings.HasPrefix(games[i].CoverPath, "data:image") {
			coverVersion := games[i].UpdatedAt
			if coverVersion <= 0 {
				coverVersion = int64(len(games[i].CoverPath))
			}
			games[i].CoverPath = fmt.Sprintf("/api/games/%d/cover?v=%d", games[i].ID, coverVersion)
		}
		// 联机能力以游戏目录中的 litegame.json 为准，和通用能力接口保持一致。
		manifest := loadGameManifest(games[i].MountPath)
		games[i].NetplayEnabled = manifest.Mode != "standalone" && manifest.Features != nil && manifest.Features.Netplay
	}
}

func upsertGameChangeStates(tx *gorm.DB, gameIDs []uint, action string) error {
	if len(gameIDs) == 0 {
		return nil
	}

	now := time.Now().UnixMilli()
	states := make([]models.GameChangeState, 0, len(gameIDs))
	seen := make(map[uint]struct{}, len(gameIDs))
	for _, gameID := range gameIDs {
		if gameID == 0 {
			continue
		}
		if _, exists := seen[gameID]; exists {
			continue
		}
		seen[gameID] = struct{}{}
		states = append(states, models.GameChangeState{
			GameID:    gameID,
			Action:    action,
			ChangedAt: now,
		})
	}

	if len(states) == 0 {
		return nil
	}

	return tx.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "game_id"}},
		DoUpdates: clause.AssignmentColumns([]string{"action", "changed_at"}),
	}).Create(&states).Error
}

func ListGames(c *gin.Context) {
	user, ok := getRequestUser(c)
	if !ok {
		return
	}

	query, allowed := buildVisibleGamesQuery(user)
	if !allowed {
		c.JSON(http.StatusOK, []models.Game{})
		return
	}

	var games []models.Game
	if err := query.Select(gameListColumns).Order("sort_order asc, created_at desc").Find(&games).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to fetch games"})
		return
	}

	normalizeGameListData(games)

	c.JSON(http.StatusOK, games)
}

func GetGameChanges(c *gin.Context) {
	user, ok := getRequestUser(c)
	if !ok {
		return
	}

	since, err := strconv.ParseInt(c.Query("since"), 10, 64)
	if err != nil || since < 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid since parameter"})
		return
	}

	var changes []models.GameChangeState
	if err := database.DB.Where("changed_at > ?", since).Find(&changes).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to fetch game changes"})
		return
	}

	if len(changes) == 0 {
		c.JSON(http.StatusOK, gin.H{"upserts": []models.Game{}, "removed_ids": []uint{}})
		return
	}

	changedIDs := make([]uint, 0, len(changes))
	changeMap := make(map[uint]string, len(changes))
	for _, change := range changes {
		if _, exists := changeMap[change.GameID]; !exists {
			changedIDs = append(changedIDs, change.GameID)
		}
		changeMap[change.GameID] = change.Action
	}

	query, allowed := buildVisibleGamesQuery(user)
	if !allowed {
		removedIDs := append([]uint(nil), changedIDs...)
		sort.Slice(removedIDs, func(i, j int) bool { return removedIDs[i] < removedIDs[j] })
		c.JSON(http.StatusOK, gin.H{"upserts": []models.Game{}, "removed_ids": removedIDs})
		return
	}

	var upserts []models.Game
	if err := query.Select(gameListColumns).Where("id IN ?", changedIDs).Order("sort_order asc, created_at desc").Find(&upserts).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to fetch changed games"})
		return
	}

	normalizeGameListData(upserts)

	visibleIDs := make(map[uint]struct{}, len(upserts))
	for _, game := range upserts {
		visibleIDs[game.ID] = struct{}{}
	}

	removedIDs := make([]uint, 0)
	for _, gameID := range changedIDs {
		if changeMap[gameID] == "delete" {
			removedIDs = append(removedIDs, gameID)
			continue
		}
		if _, exists := visibleIDs[gameID]; !exists {
			removedIDs = append(removedIDs, gameID)
		}
	}

	sort.Slice(removedIDs, func(i, j int) bool { return removedIDs[i] < removedIDs[j] })

	c.JSON(http.StatusOK, gin.H{
		"upserts":     upserts,
		"removed_ids": removedIDs,
	})
}

var (
	reDriveRoot      = regexp.MustCompile(`^[a-zA-Z]:$`)
	reVolumeRoot     = regexp.MustCompile(`^/vol(?:ume)?\d+$`)
	reVolumeUserRoot = regexp.MustCompile(`^/vol(?:ume)?\d+/[^/]+$`)
)

var systemProtectedPrefixes = []string{
	"/etc", "/proc", "/sys", "/dev", "/boot", "/root",
	"/bin", "/sbin", "/lib", "/lib64", "/usr", "/var",
	"/run", "/tmp", "c:/windows", "c:/program files", "c:/program files (x86)",
}

func hasPathTraversalSegment(rawPath string) bool {
	if strings.ContainsRune(rawPath, '\x00') {
		return true
	}
	parts := strings.FieldsFunc(rawPath, func(r rune) bool {
		return r == '/' || r == '\\'
	})
	for _, p := range parts {
		if p == ".." {
			return true
		}
	}
	return false
}

func isVolumeOrUserRoot(normalizedPath string) (bool, string) {
	norm := strings.TrimRight(strings.ReplaceAll(strings.TrimSpace(normalizedPath), "\\", "/"), "/")
	if norm == "" || norm == "/" {
		return true, "系统根目录禁止作为游戏目录！"
	}
	if reDriveRoot.MatchString(norm) {
		return true, "整盘根目录禁止作为游戏目录，请选择具体文件夹！"
	}
	withoutDrive := norm
	if len(norm) >= 2 && norm[1] == ':' && ((norm[0] >= 'a' && norm[0] <= 'z') || (norm[0] >= 'A' && norm[0] <= 'Z')) {
		withoutDrive = norm[2:]
	}
	if withoutDrive == "" || withoutDrive == "/" {
		return true, "整盘根目录禁止作为游戏目录，请选择具体文件夹！"
	}
	lowerWithoutDrive := strings.ToLower(withoutDrive)
	if reVolumeRoot.MatchString(lowerWithoutDrive) {
		return true, "整卷禁止作为游戏目录，必须限制在共享子目录（如 /vol*/<uid>/*）！"
	}
	if reVolumeUserRoot.MatchString(lowerWithoutDrive) {
		return true, "用户根目录禁止直接作为游戏目录，必须限制在共享子目录（如 /vol*/<uid>/*）！"
	}
	return false, ""
}

func validateGameMountPath(mountPath string) (string, error) {
	trimmed := strings.TrimSpace(mountPath)
	if trimmed == "" {
		return "", nil
	}

	// 1. 前置拦截路径穿越 (..) 字符与空字节
	if hasPathTraversalSegment(trimmed) {
		return "", fmt.Errorf("路径包含非法穿越字符(..)，禁止添加！")
	}

	slashTrimmed := strings.ReplaceAll(trimmed, "\\", "/")
	normalized := filepath.ToSlash(filepath.Clean(filepath.FromSlash(slashTrimmed)))
	if len(normalized) > 3 && strings.HasSuffix(normalized, "/") {
		normalized = strings.TrimRight(normalized, "/")
	}

	// 2. 如果是相对路径（如 game_123 或 games/G01），必须严格限制在 DataDir/games 子目录下
	isWinDriveAbs := len(normalized) >= 2 && normalized[1] == ':' && ((normalized[0] >= 'a' && normalized[0] <= 'z') || (normalized[0] >= 'A' && normalized[0] <= 'Z'))
	if !filepath.IsAbs(trimmed) && !strings.HasPrefix(slashTrimmed, "/") && !isWinDriveAbs {
		if normalized == "." || normalized == "" || hasPathTraversalSegment(normalized) {
			return "", fmt.Errorf("非法相对路径，禁止添加！")
		}
		if config.AppConfig != nil && strings.TrimSpace(config.AppConfig.DataDir) != "" {
			gamesRoot := filepath.Clean(filepath.Join(config.AppConfig.DataDir, "games"))
			resolved := filepath.Clean(filepath.Join(gamesRoot, filepath.FromSlash(normalized)))
			rel, err := filepath.Rel(gamesRoot, resolved)
			if err != nil || rel == "." || strings.HasPrefix(rel, "..") {
				return "", fmt.Errorf("相对路径越界，禁止添加！")
			}
		}
		return normalized, nil
	}

	// 3. 整卷与用户根目录阻断校验
	if isRoot, msg := isVolumeOrUserRoot(normalized); isRoot {
		return "", fmt.Errorf("%s", msg)
	}

	// 4. 系统受保护目录阻断（精确路径或前缀边界匹配）
	lowerNorm := strings.ToLower(normalized)
	for _, bp := range systemProtectedPrefixes {
		if lowerNorm == bp || strings.HasPrefix(lowerNorm, bp+"/") {
			return "", fmt.Errorf("系统受保护目录，禁止添加！")
		}
	}

	// 5. 允许应用内置 DataDir/games/<subdir>，但严格禁止直接指向 DataDir 根目录（防泄露数据库与 jwt.secret）
	if config.AppConfig != nil {
		if dataDir := strings.TrimSpace(config.AppConfig.DataDir); dataDir != "" {
			gamesDir := filepath.ToSlash(filepath.Clean(filepath.Join(dataDir, "games")))
			lowerGamesDir := strings.ToLower(gamesDir)
			if strings.HasPrefix(lowerNorm, lowerGamesDir+"/") {
				if _, err := os.Stat(filepath.FromSlash(normalized)); os.IsNotExist(err) {
					return "", fmt.Errorf("服务器上不存在该目录路径，请检查！")
				}
				return normalized, nil
			}
		}
	}

	// 6. 应用私有目录与 NAS 内部保留目录阻断（同时检查原始输入与规范化路径）
	if isPrivateOrSystemFolder(normalized) || isPrivateOrSystemFolder(trimmed) {
		return "", fmt.Errorf("应用私有或系统数据目录，禁止添加！")
	}

	// 7. 授权根目录沙盒校验
	roots := getAccessibleRootPaths()
	if len(roots) > 0 && !isPathAccessible(normalized, roots) {
		return "", fmt.Errorf("所选路径不在已授权的存储目录范围内！")
	}

	if _, err := os.Stat(filepath.FromSlash(normalized)); os.IsNotExist(err) {
		return "", fmt.Errorf("服务器上不存在该目录路径，请检查！")
	}

	return normalized, nil
}

func CreateGame(c *gin.Context) {
	var req models.Game
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if req.MountPath != "" {
		validPath, err := validateGameMountPath(req.MountPath)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		req.MountPath = validPath
	}

	if req.GameType == "" {
		req.GameType = "H5"
	}

	req.CreatedAt = time.Now().UnixMilli()

	if err := database.DB.Create(&req).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create game"})
		return
	}
	c.JSON(http.StatusOK, req)
}

func UpdateGame(c *gin.Context) {
	id := c.Param("id")
	var req models.Game
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	var game models.Game
	if err := database.DB.First(&game, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Game not found"})
		return
	}

	// Update fields
	game.Name = req.Name

	// 👈 核心修复 1：拦截前端传回的占位 URL。只有当传来的不是路由路径时，才更新封面，防止真实的 Base64 原图被意外清空！
	if req.CoverPath != "" && !strings.HasPrefix(req.CoverPath, "/api/games/") {
		game.CoverPath = req.CoverPath
		// 封面被真正替换时，同步更新封面来源标记（1=自动文字封面，0=真实封面）
		game.CoverIsAuto = req.CoverIsAuto
	}

	// 👈 核心修复 2：仅当用户真正修改了挂载路径时，才更新并校验 MountPath，避免编辑横竖屏、名称、分类等基本属性时被误拦截
	if req.MountPath != "" && req.MountPath != game.MountPath {
		validPath, err := validateGameMountPath(req.MountPath)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		game.MountPath = validPath
	}
	game.CategoryID = req.CategoryID
	game.SortOrder = req.SortOrder
	game.IsHidden = req.IsHidden
	game.IsLandscape = req.IsLandscape
	game.Tag = req.Tag
	if req.GameType != "" {
		game.GameType = req.GameType
	}
	game.UpdatedAt = time.Now().UnixMilli()

	if err := database.DB.Save(&game).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update game"})
		return
	}
	c.JSON(http.StatusOK, game)
}

func DeleteGame(c *gin.Context) {
	id := c.Param("id")

	var game models.Game
	if err := database.DB.First(&game, id).Error; err == nil {
		tx := database.DB.Begin()
		if tx.Error != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to start delete transaction"})
			return
		}

		if err := tx.Where("game_id = ?", game.ID).Delete(&models.SubGameStat{}).Error; err != nil {
			tx.Rollback()
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to delete game hot stats"})
			return
		}

		if err := tx.Delete(&game).Error; err != nil {
			tx.Rollback()
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to delete game"})
			return
		}

		if err := tx.Commit().Error; err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to commit game deletion"})
			return
		}

		// 仅删除相对路径的游戏文件（由应用管理的）
		// 绝对路径是用户自己挂载的 NAS 目录，删除游戏配置时不删除用户文件
		if game.MountPath != "" && !filepath.IsAbs(game.MountPath) {
			fullPath := resolveGamePath(game.MountPath)
			_ = os.RemoveAll(fullPath)
		}

		c.JSON(http.StatusOK, gin.H{"message": "Game deleted"})
		return
	}

	if err := database.DB.Delete(&models.Game{}, id).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to delete game"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Game deleted"})
}

type GameConfig struct {
	Name        string `json:"name"`
	CoverPath   string `json:"cover_path"`
	CoverIsAuto int    `json:"cover_is_auto"`
	// 👈 彻底移除 MountPath，导入导出都不再包含此字段
	CategoryID  uint   `json:"category_id"`
	SortOrder   int    `json:"sort_order"`
	IsHidden    int    `json:"is_hidden"`
	IsLandscape int    `json:"is_landscape"`
	Tag         string `json:"tag"`
	GameType    string `json:"game_type"` // 👈 新增游戏类型
}

func containsAnyKeyword(haystack string, keywords ...string) bool {
	for _, keyword := range keywords {
		if strings.Contains(haystack, keyword) {
			return true
		}
	}
	return false
}

func firstMatchedKeyword(haystack string, keywords ...string) string {
	for _, keyword := range keywords {
		if strings.Contains(haystack, keyword) {
			return keyword
		}
	}
	return ""
}

func appendCorpusFromTextFile(path string, corpusParts *[]string) {
	info, err := os.Stat(path)
	if err != nil || info.IsDir() || info.Size() > 64*1024 {
		return
	}

	content, err := os.ReadFile(path)
	if err != nil || len(content) == 0 {
		return
	}

	*corpusParts = append(*corpusParts, strings.ToLower(string(content)))
}

func detectDiscGameType(corpus string) (string, string) {
	switch {
	case firstMatchedKeyword(corpus, "segacd", "sega cd", "mega cd", "megacd", "bios_cd_", "megacd_bios", "sega_101.bin") != "":
		keyword := firstMatchedKeyword(corpus, "segacd", "sega cd", "mega cd", "megacd", "bios_cd_", "megacd_bios", "sega_101.bin")
		return "SEGACD", "文本命中 " + keyword
	case firstMatchedKeyword(corpus, "saturn", "saturn_bios", "mpr-17933", "mpr-18811", "yabause") != "":
		keyword := firstMatchedKeyword(corpus, "saturn", "saturn_bios", "mpr-17933", "mpr-18811", "yabause")
		return "SATURN", "文本命中 " + keyword
	case firstMatchedKeyword(corpus, "pcfx", "pc-fx", "pcfx.rom", "mednafen_pcfx") != "":
		keyword := firstMatchedKeyword(corpus, "pcfx", "pc-fx", "pcfx.rom", "mednafen_pcfx")
		return "PCFX", "文本命中 " + keyword
	case firstMatchedKeyword(corpus, "3do", "panasonic_fz", "fz10.rom", "fz1.rom", "opera") != "":
		keyword := firstMatchedKeyword(corpus, "3do", "panasonic_fz", "fz10.rom", "fz1.rom", "opera")
		return "3DO", "文本命中 " + keyword
	case firstMatchedKeyword(corpus, "pc engine", "pc-engine", "turbografx", "tg16", "tg-16", "super cd-rom", "super cdrom", "pc-fxga") != "":
		keyword := firstMatchedKeyword(corpus, "pc engine", "pc-engine", "turbografx", "tg16", "tg-16", "super cd-rom", "super cdrom", "pc-fxga")
		return "PCE", "文本命中 " + keyword
	default:
		return "PSX", "光盘镜像兜底识别"
	}
}

func detectArcadeGameType(corpus string) (string, string) {
	if keyword := firstMatchedKeyword(corpus, "mame", "mame2003", "mame 2003", "mame0."); keyword != "" {
		return "MAME", "文本命中 " + keyword
	}

	if keyword := firstMatchedKeyword(corpus, "arcade", "fbneo", "finalburn", "neogeo", "cps1", "cps2", "cps3", "pgm", "qsound", "fba", "mvs", "aes"); keyword != "" {
		return "ARCADE", "文本命中 " + keyword
	}

	return "", ""
}

func detectGameTypeFromZip(zipPath string, corpus string) (string, string) {
	type detector struct {
		gameType string
		exts     []string
	}

	detectors := []detector{
		{gameType: "GBA", exts: []string{".gba"}},
		{gameType: "NDS", exts: []string{".nds"}},
		{gameType: "FC", exts: []string{".nes", ".fc"}},
		{gameType: "SNES", exts: []string{".sfc", ".smc"}},
		{gameType: "GB", exts: []string{".gb"}},
		{gameType: "GBC", exts: []string{".gbc"}},
		{gameType: "MD", exts: []string{".md", ".gen", ".smd"}},
		{gameType: "N64", exts: []string{".n64", ".z64"}},
		{gameType: "DOS", exts: []string{".exe", ".com", ".bat"}},
		{gameType: "WS", exts: []string{".ws", ".wsc"}},
		{gameType: "NGP", exts: []string{".ngp", ".ngc"}},
		{gameType: "GG", exts: []string{".gg"}},
		{gameType: "SMS", exts: []string{".sms"}},
		{gameType: "A2600", exts: []string{".a26"}},
		{gameType: "A7800", exts: []string{".a78"}},
		{gameType: "LYNX", exts: []string{".lnx"}},
		{gameType: "SEGA32X", exts: []string{".32x"}},
		{gameType: "PCE", exts: []string{".pce"}},
		{gameType: "VB", exts: []string{".vb"}},
		{gameType: "JAGUAR", exts: []string{".j64", ".jag"}},
		{gameType: "A5200", exts: []string{".a52"}},
		{gameType: "COLECO", exts: []string{".col"}},
	}

	for _, detector := range detectors {
		if checkZipContainsAllowedExt(zipPath, detector.exts) {
			return detector.gameType, "zip内容命中 " + strings.Join(detector.exts, "/")
		}
	}

	if checkZipContainsAllowedExt(zipPath, []string{".pbp", ".m3u"}) {
		return "PSX", "zip内容命中 .pbp/.m3u"
	}

	if checkZipContainsAllowedExt(zipPath, []string{".cue", ".bin", ".img", ".iso", ".chd"}) {
		gameType, reason := detectDiscGameType(corpus)
		return gameType, "zip光盘镜像 + " + reason
	}

	if arcadeType, reason := detectArcadeGameType(corpus); arcadeType != "" {
		return arcadeType, "zip街机特征 + " + reason
	}

	if !hasConsoleRoms(zipPath) {
		return "ARCADE", "zip内容无家用机ROM，按街机兜底"
	}

	return "", ""
}

// autoDetectGameConfig 自动从解压目录中检测 ROM 后缀并推导 GameType
func autoDetectGameConfig(extractDir string, zipFileName string) (GameConfig, string) {
	cleanName := strings.TrimSuffix(zipFileName, filepath.Ext(zipFileName))

	// 1. 如果解压根目录下直接包含 index.html 或 index.php，100% 确定为 H5 网页游戏
	if _, err := os.Stat(filepath.Join(extractDir, "index.html")); err == nil {
		return GameConfig{Name: cleanName, GameType: "H5"}, "根目录命中 index.html"
	}
	if _, err := os.Stat(filepath.Join(extractDir, "index.php")); err == nil {
		return GameConfig{Name: cleanName, GameType: "H5"}, "根目录命中 index.php"
	}

	detectedType := "H5"
	detectReason := "未命中特征，默认 H5"
	hasExt := make(map[string]bool)
	typeReason := make(map[string]string)
	corpusParts := []string{strings.ToLower(cleanName)}
	filepath.Walk(extractDir, func(path string, info os.FileInfo, err error) error {
		if err != nil || info.IsDir() {
			return nil
		}

		relPath, relErr := filepath.Rel(extractDir, path)
		if relErr == nil {
			corpusParts = append(corpusParts, strings.ToLower(filepath.ToSlash(relPath)))
		}

		ext := strings.ToLower(filepath.Ext(path))
		hasExt[ext] = true

		if ext == ".cue" || ext == ".m3u" || ext == ".ccd" || ext == ".txt" || ext == ".nfo" {
			appendCorpusFromTextFile(path, &corpusParts)
		}

		if ext == ".zip" {
			zipDetectedType, zipReason := detectGameTypeFromZip(path, strings.Join(corpusParts, " "))
			if zipDetectedType != "" {
				hasExt["__"+zipDetectedType] = true
				if zipReason != "" {
					typeReason["__"+zipDetectedType] = filepath.Base(path) + ": " + zipReason
				}
			}
		}
		return nil
	})

	corpus := strings.Join(corpusParts, " ")
	discType, discReason := detectDiscGameType(corpus)
	arcadeType, arcadeReason := detectArcadeGameType(corpus)
	switch {
	case hasExt[".swf"] || hasExt["__FLASH"]:
		detectedType = "FLASH"
		detectReason = "命中 .swf 或压缩包内 Flash SWF 文件"
	case hasExt[".gba"] || hasExt["__GBA"]:
		detectedType = "GBA"
		detectReason = "命中 .gba 或压缩包内 GBA 文件"
	case hasExt[".nds"] || hasExt["__NDS"]:
		detectedType = "NDS"
		detectReason = "命中 .nds 或压缩包内 NDS 文件"
	case hasExt[".nes"] || hasExt[".fc"] || hasExt["__FC"]:
		detectedType = "FC"
		detectReason = "命中 .nes/.fc 或压缩包内 FC 文件"
	case hasExt[".sfc"] || hasExt[".smc"] || hasExt["__SNES"]:
		detectedType = "SNES"
		detectReason = "命中 .sfc/.smc 或压缩包内 SNES 文件"
	case hasExt[".gb"] || hasExt["__GB"]:
		detectedType = "GB"
		detectReason = "命中 .gb 或压缩包内 GB 文件"
	case hasExt[".gbc"] || hasExt["__GBC"]:
		detectedType = "GBC"
		detectReason = "命中 .gbc 或压缩包内 GBC 文件"
	case hasExt[".md"] || hasExt[".gen"] || hasExt[".smd"] || hasExt["__MD"]:
		detectedType = "MD"
		detectReason = "命中 .md/.gen/.smd 或压缩包内 MD 文件"
	case hasExt[".n64"] || hasExt[".z64"] || hasExt["__N64"]:
		detectedType = "N64"
		detectReason = "命中 .n64/.z64 或压缩包内 N64 文件"
	case hasExt[".exe"] || hasExt[".com"] || hasExt[".bat"] || hasExt["__DOS"]:
		detectedType = "DOS"
		detectReason = "命中 .exe/.com/.bat 或压缩包内 DOS 程序"
	case hasExt[".ws"] || hasExt[".wsc"] || hasExt["__WS"]:
		detectedType = "WS"
		detectReason = "命中 .ws/.wsc 或压缩包内 WS 文件"
	case hasExt[".ngp"] || hasExt[".ngc"] || hasExt["__NGP"]:
		detectedType = "NGP"
		detectReason = "命中 .ngp/.ngc 或压缩包内 NGP 文件"
	case hasExt[".gg"] || hasExt["__GG"]:
		detectedType = "GG"
		detectReason = "命中 .gg 或压缩包内 GG 文件"
	case hasExt[".sms"] || hasExt["__SMS"]:
		detectedType = "SMS"
		detectReason = "命中 .sms 或压缩包内 SMS 文件"
	case hasExt[".a26"] || hasExt["__A2600"]:
		detectedType = "A2600"
		detectReason = "命中 .a26 或压缩包内 A2600 文件"
	case hasExt[".a78"] || hasExt["__A7800"]:
		detectedType = "A7800"
		detectReason = "命中 .a78 或压缩包内 A7800 文件"
	case hasExt[".lnx"] || hasExt["__LYNX"]:
		detectedType = "LYNX"
		detectReason = "命中 .lnx 或压缩包内 Lynx 文件"
	case hasExt[".32x"] || hasExt["__SEGA32X"]:
		detectedType = "SEGA32X"
		detectReason = "命中 .32x 或压缩包内 32X 文件"
	case hasExt[".pce"] || hasExt["__PCE"]:
		detectedType = "PCE"
		detectReason = "命中 .pce 或压缩包内 PCE 文件"
	case hasExt[".vb"] || hasExt["__VB"]:
		detectedType = "VB"
		detectReason = "命中 .vb 或压缩包内 VB 文件"
	case hasExt[".j64"] || hasExt[".jag"] || hasExt["__JAGUAR"]:
		detectedType = "JAGUAR"
		detectReason = "命中 .j64/.jag 或压缩包内 Jaguar 文件"
	case hasExt[".a52"] || hasExt["__A5200"]:
		detectedType = "A5200"
		detectReason = "命中 .a52 或压缩包内 A5200 文件"
	case hasExt[".col"] || hasExt["__COLECO"]:
		detectedType = "COLECO"
		detectReason = "命中 .col 或压缩包内 Coleco 文件"
	case hasExt["__MAME"] || arcadeType == "MAME":
		detectedType = "MAME"
		detectReason = typeReason["__MAME"]
		if detectReason == "" {
			detectReason = arcadeReason
		}
	case hasExt["__ARCADE"] || arcadeType == "ARCADE":
		detectedType = "ARCADE"
		detectReason = typeReason["__ARCADE"]
		if detectReason == "" {
			detectReason = arcadeReason
		}
	case discType == "SEGACD":
		detectedType = "SEGACD"
		detectReason = discReason
	case discType == "SATURN":
		detectedType = "SATURN"
		detectReason = discReason
	case discType == "PCFX":
		detectedType = "PCFX"
		detectReason = discReason
	case discType == "3DO":
		detectedType = "3DO"
		detectReason = discReason
	case hasExt[".pbp"] || hasExt[".m3u"]:
		detectedType = "PSX"
		detectReason = "命中 .pbp/.m3u"
	case discType == "PCE":
		detectedType = "PCE"
		detectReason = discReason
	case hasExt[".cue"] || hasExt[".chd"] || hasExt[".iso"] || hasExt[".img"] || hasExt[".bin"] || hasExt["__PSX"]:
		detectedType = "PSX"
		detectReason = typeReason["__PSX"]
		if detectReason == "" {
			detectReason = discReason
		}
	}

	return GameConfig{
		Name:     cleanName,
		GameType: detectedType,
	}, detectReason
}

func ImportGame(c *gin.Context) {
	file, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "No file uploaded"})
		return
	}

	tempDir, err := os.MkdirTemp("", "game_import_*")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create temp dir"})
		return
	}
	defer os.RemoveAll(tempDir)

	zipPath := filepath.Join(tempDir, file.Filename)
	if err := c.SaveUploadedFile(file, zipPath); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to save file"})
		return
	}

	// Extract zip
	r, err := zip.OpenReader(zipPath)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid zip file"})
		return
	}
	defer r.Close()

	extractDir := filepath.Join(tempDir, "extracted")
	os.MkdirAll(extractDir, 0755)

	type ConfigLoc struct {
		Config GameConfig
		Path   string
		Dir    string
	}
	var configs []ConfigLoc

	for _, f := range r.File {
		fpath := filepath.Join(extractDir, f.Name)
		if !strings.HasPrefix(fpath, filepath.Clean(extractDir)+string(os.PathSeparator)) {
			continue
		}

		if f.FileInfo().IsDir() {
			os.MkdirAll(fpath, os.ModePerm)
			continue
		}

		if err = os.MkdirAll(filepath.Dir(fpath), os.ModePerm); err != nil {
			continue
		}

		outFile, err := os.OpenFile(fpath, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, f.Mode())
		if err != nil {
			continue
		}

		rc, err := f.Open()
		if err != nil {
			outFile.Close()
			continue
		}

		_, err = io.Copy(outFile, rc)
		outFile.Close()
		rc.Close()

		if !f.FileInfo().IsDir() && filepath.Base(fpath) == "config.json" {
			// 过滤 1：深度校验。相对路径的目录层级不能超过 1 层（即分割后长度不能超过 2，防止误识别深层资源配置）
			relParts := strings.Split(filepath.ToSlash(f.Name), "/")
			if len(relParts) > 2 {
				continue
			}

			// 过滤 2：内容关键字校验，确保是平台专属的游戏备份配置
			data, err := os.ReadFile(fpath)
			if err != nil {
				continue
			}
			dataStr := string(data)
			isLiteConfig := strings.Contains(dataStr, "\"game_type\"") ||
				strings.Contains(dataStr, "\"is_landscape\"") ||
				strings.Contains(dataStr, "\"cover_path\"") ||
				strings.Contains(dataStr, "\"is_hidden\"") ||
				strings.Contains(dataStr, "\"category_id\"")

			if !isLiteConfig {
				continue
			}

			var tempConfig GameConfig
			if err := json.Unmarshal(data, &tempConfig); err == nil && tempConfig.Name != "" {
				configs = append(configs, ConfigLoc{
					Config: tempConfig,
					Path:   fpath,
					Dir:    filepath.Dir(fpath),
				})
			}
		}
	}

	// 如果没有 config.json，尝试自动检测 ROM 后缀并推导配置
	autoDetected := false
	autoDetectReason := ""
	if len(configs) == 0 {
		autoConfig, autoReason := autoDetectGameConfig(extractDir, file.Filename)
		log.Printf("[ImportGame] Auto-detected game type: file=%s type=%s reason=%s", file.Filename, autoConfig.GameType, autoReason)
		autoDetected = true
		autoDetectReason = autoReason
		configs = append(configs, ConfigLoc{
			Config: autoConfig,
			Path:   "",
			Dir:    extractDir,
		})
	}

	gamesDir := filepath.Join(config.AppConfig.DataDir, "games")
	os.MkdirAll(gamesDir, 0755)

	var importedGames []models.Game

	for idx, item := range configs {
		configData := item.Config
		subDir := item.Dir

		baseMountPath := fmt.Sprintf("game_%d_%d", time.Now().UnixMilli(), idx)
		finalMountPath := baseMountPath
		finalDest := filepath.Join(gamesDir, finalMountPath)
		counter := 1
		for {
			if _, err := os.Stat(finalDest); os.IsNotExist(err) {
				break
			}
			finalMountPath = fmt.Sprintf("%s_%d", baseMountPath, counter)
			finalDest = filepath.Join(gamesDir, finalMountPath)
			counter++
		}

		gameFilesSource := filepath.Join(subDir, "game_files")
		if info, err := os.Stat(gameFilesSource); err != nil || !info.IsDir() {
			gameFilesSource = subDir
		}

		err = os.Rename(gameFilesSource, finalDest)
		if err != nil {
			if cpErr := copyDir(gameFilesSource, finalDest); cpErr != nil {
				continue
			}
		}

		os.Remove(filepath.Join(finalDest, "config.json"))

		game := models.Game{
			Name:        configData.Name,
			CoverPath:   configData.CoverPath,
			CoverIsAuto: configData.CoverIsAuto,
			MountPath:   finalMountPath,
			CategoryID:  0,
			SortOrder:   configData.SortOrder,
			IsHidden:    configData.IsHidden,
			IsLandscape: configData.IsLandscape,
			Tag:         configData.Tag,
			GameType:    configData.GameType,
			CreatedAt:   time.Now().UnixMilli(),
		}

		if game.GameType == "" {
			game.GameType = "H5"
		}

		if err := database.DB.Create(&game).Error; err == nil {
			importedGames = append(importedGames, game)
		}
	}

	if len(importedGames) == 0 {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to import any games"})
		return
	}

	response := gin.H{
		"id":                 importedGames[0].ID,
		"name":               importedGames[0].Name,
		"cover_path":         importedGames[0].CoverPath,
		"mount_path":         importedGames[0].MountPath,
		"category_id":        importedGames[0].CategoryID,
		"sort_order":         importedGames[0].SortOrder,
		"is_hidden":          importedGames[0].IsHidden,
		"is_landscape":       importedGames[0].IsLandscape,
		"tag":                importedGames[0].Tag,
		"hot_time":           importedGames[0].HotTime,
		"game_type":          importedGames[0].GameType,
		"created_at":         importedGames[0].CreatedAt,
		"updated_at":         importedGames[0].UpdatedAt,
		"auto_detected":      autoDetected,
		"auto_detect_reason": autoDetectReason,
	}

	c.JSON(http.StatusOK, response)
}

func ExportGame(c *gin.Context) {
	id := c.Param("id")
	var game models.Game
	if err := database.DB.First(&game, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Game not found"})
		return
	}

	gamePath := resolveGamePath(game.MountPath)

	tempFile, err := os.CreateTemp("", "game_export_*.zip")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create temp file"})
		return
	}
	defer os.Remove(tempFile.Name())
	tempFileName := tempFile.Name()

	zipWriter := zip.NewWriter(tempFile)

	configData := GameConfig{
		Name:        game.Name,
		CoverPath:   game.CoverPath,
		CoverIsAuto: game.CoverIsAuto,
		CategoryID:  game.CategoryID,
		SortOrder:   game.SortOrder,
		IsHidden:    game.IsHidden,
		IsLandscape: game.IsLandscape,
		Tag:         game.Tag,
		GameType:    game.GameType,
	}
	configBytes, _ := json.MarshalIndent(configData, "", "  ")

	w, err := zipWriter.Create("config.json")
	if err == nil {
		w.Write(configBytes)
	}

	gameFilesExist := false
	if info, err := os.Stat(gamePath); err == nil && info.IsDir() {
		gameFilesExist = true
		filepath.Walk(gamePath, func(path string, info os.FileInfo, err error) error {
			if c.Request.Context().Err() != nil {
				return c.Request.Context().Err()
			}
			if err != nil || info.IsDir() {
				return nil
			}

			relPath, _ := filepath.Rel(gamePath, path)
			if relPath == "config.json" {
				return nil
			}

			zipEntryPath := filepath.ToSlash(filepath.Join("game_files", relPath))

			file, err := os.Open(path)
			if err != nil {
				return nil
			}
			defer file.Close()

			w, err := zipWriter.Create(zipEntryPath)
			if err == nil {
				io.Copy(w, file)
			}
			return nil
		})
	}

	if game.CoverPath != "" && !strings.HasPrefix(game.CoverPath, "data:") && !strings.HasPrefix(game.CoverPath, "http") {
		coverFullPath := game.CoverPath
		if !filepath.IsAbs(coverFullPath) {
			coverFullPath = filepath.Join(config.AppConfig.DataDir, coverFullPath)
		}
		if coverInfo, err := os.Stat(coverFullPath); err == nil && !coverInfo.IsDir() {
			coverFile, err := os.Open(coverFullPath)
			if err == nil {
				defer coverFile.Close()
				w, err := zipWriter.Create("cover" + filepath.Ext(coverFullPath))
				if err == nil {
					io.Copy(w, coverFile)
				}
			}
		}
	}

	zipWriter.Close()
	tempFile.Close()

	safeGameName := strings.TrimSpace(game.Name)
	if safeGameName == "" {
		safeGameName = game.MountPath
	}
	invalidChars := []string{"/", "\\", ":", "*", "?", "\"", "<", ">", "|"}
	for _, char := range invalidChars {
		safeGameName = strings.ReplaceAll(safeGameName, char, "_")
	}

	gameCode := getGameInitialsCode(safeGameName, game.ID)
	exportName := fmt.Sprintf("%s_%s", safeGameName, gameCode)
	if !gameFilesExist {
		exportName = exportName + "_config_only"
	}

	c.FileAttachment(tempFileName, exportName+".zip")
}

type BatchExportReq struct {
	IDs []uint `json:"ids"`
}

// BatchExportGames 批量导出多个选中的游戏为统一的 ZIP 压缩包
func BatchExportGames(c *gin.Context) {
	var req BatchExportReq
	if err := c.ShouldBindJSON(&req); err != nil || len(req.IDs) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid game IDs"})
		return
	}

	var games []models.Game
	if err := database.DB.Where("id IN ?", req.IDs).Find(&games).Error; err != nil || len(games) == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "No games found"})
		return
	}

	tempFile, err := os.CreateTemp("", "games_batch_export_*.zip")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create temp file"})
		return
	}
	defer os.Remove(tempFile.Name())
	tempFileName := tempFile.Name()

	zipWriter := zip.NewWriter(tempFile)

	for idx, game := range games {
		// 👈 核心防护：若客户端在传输/打包途中关闭/刷新页面，立即中断打包，由 defer 自动销毁临时文件
		if c.Request.Context().Err() != nil {
			zipWriter.Close()
			tempFile.Close()
			return
		}

		gamePath := resolveGamePath(game.MountPath)

		safeName := strings.ReplaceAll(game.Name, "/", "_")
		safeName = strings.ReplaceAll(safeName, "\\", "_")
		folderPrefix := fmt.Sprintf("%d_%s/", idx+1, safeName)

		configData := GameConfig{
			Name:        game.Name,
			CoverPath:   game.CoverPath,
			CoverIsAuto: game.CoverIsAuto,
			CategoryID:  game.CategoryID,
			SortOrder:   game.SortOrder,
			IsHidden:    game.IsHidden,
			IsLandscape: game.IsLandscape,
			Tag:         game.Tag,
			GameType:    game.GameType,
		}
		configBytes, _ := json.MarshalIndent(configData, "", "  ")
		w, err := zipWriter.Create(folderPrefix + "config.json")
		if err == nil {
			w.Write(configBytes)
		}

		if info, err := os.Stat(gamePath); err == nil && info.IsDir() {
			filepath.Walk(gamePath, func(path string, info os.FileInfo, err error) error {
				if c.Request.Context().Err() != nil {
					return c.Request.Context().Err()
				}
				if err != nil || info.IsDir() {
					return nil
				}
				relPath, _ := filepath.Rel(gamePath, path)
				if relPath == "config.json" {
					return nil
				}
				zipEntryPath := filepath.ToSlash(filepath.Join(folderPrefix+"game_files", relPath))
				file, err := os.Open(path)
				if err != nil {
					return nil
				}
				defer file.Close()
				w, err := zipWriter.Create(zipEntryPath)
				if err == nil {
					io.Copy(w, file)
				}
				return nil
			})
		}

		if game.CoverPath != "" && !strings.HasPrefix(game.CoverPath, "data:") && !strings.HasPrefix(game.CoverPath, "http") {
			coverFullPath := game.CoverPath
			if !filepath.IsAbs(coverFullPath) {
				coverFullPath = filepath.Join(config.AppConfig.DataDir, coverFullPath)
			}
			if coverInfo, err := os.Stat(coverFullPath); err == nil && !coverInfo.IsDir() {
				coverFile, err := os.Open(coverFullPath)
				if err == nil {
					defer coverFile.Close()
					w, err := zipWriter.Create(folderPrefix + "cover" + filepath.Ext(coverFullPath))
					if err == nil {
						io.Copy(w, coverFile)
					}
				}
			}
		}
	}

	zipWriter.Close()
	tempFile.Close()

	if c.Request.Context().Err() != nil {
		return
	}

	exportName := fmt.Sprintf("批量游戏导出_%d款.zip", len(games))
	c.FileAttachment(tempFileName, exportName)
}

// GetGamesStats 获取游戏统计信息，用于前端缓存校验
func GetGamesStats(c *gin.Context) {
	user, ok := getRequestUser(c)
	if !ok {
		return
	}

	query, allowed := buildVisibleGamesQuery(user)
	if !allowed {
		c.JSON(http.StatusOK, gin.H{
			"count":        0,
			"last_updated": user.UpdatedAt,
		})
		return
	}

	var stats struct {
		Count       int64 `json:"count"`
		LastUpdated int64 `json:"last_updated"`
	}

	query.Count(&stats.Count)

	var gameMax int64
	query.Select("COALESCE(MAX(updated_at), 0)").Scan(&gameMax)

	var changeMax int64
	database.DB.Raw("SELECT COALESCE(MAX(changed_at), 0) FROM game_change_states").Scan(&changeMax)

	if gameMax >= changeMax {
		stats.LastUpdated = gameMax
	} else {
		stats.LastUpdated = changeMax
	}

	// 👈 核心关键：将当前用户自身的 UpdatedAt 时间戳（权限变更时间）纳入考量！
	// 这样管理员一旦调整了该用户的 CategoryPermissions，stats.LastUpdated 必然改变，前端立即同步刷新！
	if user.UpdatedAt > stats.LastUpdated {
		stats.LastUpdated = user.UpdatedAt
	}

	c.JSON(http.StatusOK, stats)
}

// GetGameCover 将 Base64 转换为真实的二进制图片流输出，供 img 标签异步加载
func GetGameCover(c *gin.Context) {
	id := c.Param("id")
	var game models.Game

	// 只查询 cover_path，提高数据库读取速度
	if err := database.DB.Select("cover_path").First(&game, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Game not found"})
		return
	}

	if strings.HasPrefix(game.CoverPath, "data:image") {
		parts := strings.SplitN(game.CoverPath, ",", 2)
		if len(parts) == 2 {
			mimeType := strings.TrimSuffix(strings.TrimPrefix(parts[0], "data:"), ";base64")
			imgData, err := base64.StdEncoding.DecodeString(parts[1])
			if err == nil {
				// 核心：增加浏览器强缓存，让封面加载过一次后，不再消耗任何网络请求！
				c.Header("Cache-Control", "public, max-age=31536000")
				c.Data(http.StatusOK, mimeType, imgData)
				return
			}
		}
	} else if game.CoverPath != "" {
		// 👈 核心兜底拦截：如果数据库里的路径是以 /api/games/ 开头，说明是之前的脏数据
		// 直接返回 404，打断重定向死循环！
		if strings.HasPrefix(game.CoverPath, "/api/games/") {
			c.JSON(http.StatusNotFound, gin.H{"error": "Cover data lost, please re-upload"})
			return
		}

		// 如果不是 base64 而是正常的外链 (http) 或相对路径，正常重定向
		c.Redirect(http.StatusFound, game.CoverPath)
		return
	}

	c.JSON(http.StatusNotFound, gin.H{"error": "Cover not found"})
}

// checkZipContainsAllowedExt 检查 zip 压缩包内是否存在指定后缀的文件 (后缀全小写，带点，如 .gba)
func checkZipContainsAllowedExt(zipPath string, allowedExts []string) bool {
	r, err := zip.OpenReader(zipPath)
	if err != nil {
		// 容错：如果压缩包打不开或采用特殊压缩格式，默认允许尝试加载
		return true
	}
	defer r.Close()

	for _, f := range r.File {
		if f.FileInfo().IsDir() {
			continue
		}
		cleanName := strings.ReplaceAll(f.Name, "\\", "/")
		ext := strings.ToLower(filepath.Ext(cleanName))
		for _, allowed := range allowedExts {
			if ext == allowed {
				return true
			}
		}
	}
	return false
}

// hasConsoleRoms 检查 zip 内是否含有主流家手机/掌机 ROM 后缀，用于过滤街机 zip 包
func hasConsoleRoms(zipPath string) bool {
	consoleExts := []string{
		".gba", ".nes", ".fc", ".sfc", ".smc", ".gb", ".gbc", ".nds",
		".md", ".gen", ".smd", ".n64", ".z64", ".ws", ".wsc", ".ngp",
		".ngc", ".gg", ".sms", ".a26", ".a78", ".lnx", ".exe", ".com", ".bat",
	}
	return checkZipContainsAllowedExt(zipPath, consoleExts)
}

// isSystemBios 检查该文件名是否为常见的街机基板 BIOS 或各种家用机系统的引导 BIOS
func isSystemBios(filename string) bool {
	lowerName := strings.ToLower(filename)
	biosNames := map[string]bool{
		// 街机基板 BIOS 与依赖包
		"neogeo.zip":   true,
		"pgm.zip":      true,
		"qsound.zip":   true,
		"cpzn1.zip":    true,
		"cpzn2.zip":    true,
		"cvs.zip":      true,
		"decocass.zip": true,
		"playch10.zip": true,
		"skns.zip":     true,
		"stvbios.zip":  true,
		"taitofx1.zip": true,
		"konamigx.zip": true,
		"namcoc74.zip": true,
		"awbios.zip":   true,
		"naomi.zip":    true,
		"hikaru.zip":   true,
		"segaboot.zip": true,
		// 索尼 PS1
		"scph1001.bin": true,
		"scph5501.bin": true,
		"scph7001.bin": true,
		"scph101.bin":  true,
		"scph1000.bin": true,
		// 世嘉土星 (Saturn)
		"saturn_bios.bin":  true,
		"sega_101.bin":     true,
		"mpr-17933.bin":    true,
		"mpr-18811-mx.bin": true,
		// 世嘉 CD
		"bios_cd_u.bin":   true,
		"bios_cd_e.bin":   true,
		"bios_cd_j.bin":   true,
		"megacd_bios.bin": true,
		// 3DO 游戏机
		"panasonic_fz10.bin": true,
		"fz10.rom":           true,
		"fz1.rom":            true,
		"panasonic_fz1.bin":  true,
		// PC-FX
		"pcfx.rom": true,
		// 雅达利 5200
		"5200.rom": true,
		// GBA
		"gba_bios.bin": true,
		// NDS
		"bios7.bin":    true,
		"bios9.bin":    true,
		"firmware.bin": true,
	}
	return biosNames[lowerName]
}

type romDependency struct {
	Bios    []string `json:"bios,omitempty"`
	Parents []string `json:"parents,omitempty"`
}

type romListResponse struct {
	Roms         []string                 `json:"roms"`
	HiddenBios   []string                 `json:"hidden_bios,omitempty"`
	Dependencies map[string]romDependency `json:"dependencies,omitempty"`
}

func pickArcadeParentCandidates(selected string, playable []string, sizeMap map[string]int64) []string {
	if len(playable) <= 1 {
		return nil
	}

	var others []string
	for _, rom := range playable {
		if rom != selected {
			others = append(others, rom)
		}
	}
	if len(others) == 0 {
		return nil
	}
	if len(others) == 1 {
		return others
	}

	selectedBase := strings.TrimSuffix(strings.ToLower(selected), filepath.Ext(selected))
	sort.SliceStable(others, func(i, j int) bool {
		left := others[i]
		right := others[j]
		leftBase := strings.TrimSuffix(strings.ToLower(left), filepath.Ext(left))
		rightBase := strings.TrimSuffix(strings.ToLower(right), filepath.Ext(right))

		leftPrefixScore := 0
		rightPrefixScore := 0
		if strings.HasPrefix(selectedBase, leftBase) || strings.HasPrefix(leftBase, selectedBase) {
			leftPrefixScore = 1
		}
		if strings.HasPrefix(selectedBase, rightBase) || strings.HasPrefix(rightBase, selectedBase) {
			rightPrefixScore = 1
		}
		if leftPrefixScore != rightPrefixScore {
			return leftPrefixScore > rightPrefixScore
		}

		leftSize := sizeMap[left]
		rightSize := sizeMap[right]
		if leftSize != rightSize {
			return leftSize > rightSize
		}
		return strings.ToLower(left) < strings.ToLower(right)
	})

	return []string{others[0]}
}

// GetGameRoms 列出 GBA/FC 游戏挂载目录下的所有 ROM 文件
func GetGameRoms(c *gin.Context) {
	id := c.Param("id")
	var game models.Game
	if err := database.DB.First(&game, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Game not found"})
		return
	}

	gameType := strings.ToUpper(strings.TrimSpace(game.GameType))
	if gameType == "H5" || gameType == "WEB" || gameType == "HTML5" || gameType == "WEB_GAME" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "H5 games do not support ROM listing"})
		return
	}

	gameRoot := resolveGamePath(game.MountPath)
	rootInfo, err := os.Stat(gameRoot)
	if err != nil {
		if os.IsNotExist(err) {
			c.JSON(http.StatusOK, romListResponse{Roms: []string{}})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to read directory", "message": err.Error()})
		return
	}

	// 场景 1：如果挂载路径本身就是一个独立的单 ROM 文件
	if !rootInfo.IsDir() {
		c.JSON(http.StatusOK, romListResponse{Roms: []string{filepath.Base(gameRoot)}})
		return
	}

	// 场景 2：挂载路径是目录，递归扫描（最多递归 3 层），兼容平铺与子文件夹分类
	var roms []string
	var hiddenBios []string
	sizeMap := make(map[string]int64)

	isAllowedRom := func(fullPath, relName string) bool {
		ext := strings.ToLower(filepath.Ext(relName))
		var isValidExt bool
		switch gameType {
		case "GBA":
			isValidExt = (ext == ".gba") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".gba"})) || ext == ".zip"
		case "FC":
			isValidExt = (ext == ".nes" || ext == ".fc") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".nes", ".fc"})) || ext == ".zip"
		case "SNES":
			isValidExt = (ext == ".sfc" || ext == ".smc") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".sfc", ".smc"})) || ext == ".zip"
		case "GB":
			isValidExt = (ext == ".gb") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".gb"})) || ext == ".zip"
		case "GBC":
			isValidExt = (ext == ".gbc") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".gbc"})) || ext == ".zip"
		case "MD":
			isValidExt = (ext == ".md" || ext == ".gen" || ext == ".smd" || ext == ".bin") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".md", ".gen", ".smd", ".bin"})) || ext == ".zip"
		case "N64":
			isValidExt = (ext == ".n64" || ext == ".z64") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".n64", ".z64"})) || ext == ".zip"
		case "NDS":
			isValidExt = (ext == ".nds") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".nds"})) || ext == ".zip"
		case "ARCADE":
			isValidExt = (ext == ".zip" && !hasConsoleRoms(fullPath)) || ext == ".zip"
		case "DOS":
			isValidExt = (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".exe", ".com", ".bat"})) || ext == ".zip"
		case "WS":
			isValidExt = (ext == ".ws" || ext == ".wsc") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".ws", ".wsc"})) || ext == ".zip"
		case "NGP":
			isValidExt = (ext == ".ngp" || ext == ".ngc") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".ngp", ".ngc"})) || ext == ".zip"
		case "GG":
			isValidExt = (ext == ".gg") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".gg"})) || ext == ".zip"
		case "SMS":
			isValidExt = (ext == ".sms") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".sms"})) || ext == ".zip"
		case "A2600":
			isValidExt = (ext == ".a26") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".a26"})) || ext == ".zip"
		case "A7800":
			isValidExt = (ext == ".a78") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".a78"})) || ext == ".zip"
		case "LYNX":
			isValidExt = (ext == ".lnx") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".lnx"})) || ext == ".zip"
		case "PSX":
			isValidExt = (ext == ".bin" || ext == ".cue" || ext == ".img" || ext == ".m3u" || ext == ".iso" || ext == ".chd" || ext == ".pbp") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".bin", ".cue", ".img", ".m3u", ".iso", ".chd", ".pbp"})) || ext == ".zip" || ext == ".chd"
		case "SATURN":
			isValidExt = (ext == ".bin" || ext == ".cue" || ext == ".iso" || ext == ".chd") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".bin", ".cue", ".iso", ".chd"})) || ext == ".zip" || ext == ".chd"
		case "SEGACD":
			isValidExt = (ext == ".bin" || ext == ".cue" || ext == ".iso" || ext == ".chd") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".bin", ".cue", ".iso", ".chd"})) || ext == ".zip" || ext == ".chd"
		case "SEGA32X":
			isValidExt = (ext == ".32x" || ext == ".bin") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".32x", ".bin"})) || ext == ".zip"
		case "MAME":
			isValidExt = (ext == ".zip")
		case "PCE":
			isValidExt = (ext == ".pce" || ext == ".bin" || ext == ".cue") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".pce", ".bin", ".cue"})) || ext == ".zip"
		case "VB":
			isValidExt = (ext == ".vb" || ext == ".bin") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".vb", ".bin"})) || ext == ".zip"
		case "3DO":
			isValidExt = (ext == ".iso" || ext == ".bin" || ext == ".cue" || ext == ".chd") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".iso", ".bin", ".cue", ".chd"})) || ext == ".zip" || ext == ".chd"
		case "A5200":
			isValidExt = (ext == ".a52" || ext == ".bin") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".a52", ".bin"})) || ext == ".zip"
		case "COLECO":
			isValidExt = (ext == ".col" || ext == ".bin") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".col", ".bin"})) || ext == ".zip"
		case "PCFX":
			isValidExt = (ext == ".bin" || ext == ".cue" || ext == ".img" || ext == ".iso") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".bin", ".cue", ".img", ".iso"})) || ext == ".zip"
		case "JAGUAR":
			isValidExt = (ext == ".j64" || ext == ".jag" || ext == ".bin") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".j64", ".jag", ".bin"})) || ext == ".zip"
		case "FLASH":
			isValidExt = (ext == ".swf") || (ext == ".zip" && checkZipContainsAllowedExt(fullPath, []string{".swf"})) || ext == ".zip"
		}
		return isValidExt
	}

	ignoredDirs := map[string]bool{
		"$RECYCLE.BIN": true, "System Volume Information": true,
		"@eaDir": true, "@tmp": true, "@Recycle": true,
		".git": true, ".svn": true, "node_modules": true,
	}

	_ = filepath.WalkDir(gameRoot, func(p string, d os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil
		}
		if d.IsDir() {
			name := d.Name()
			if strings.HasPrefix(name, ".") || ignoredDirs[name] {
				return filepath.SkipDir
			}
			rel, _ := filepath.Rel(gameRoot, p)
			if strings.Count(filepath.ToSlash(rel), "/") >= 3 {
				return filepath.SkipDir
			}
			return nil
		}

		rel, relErr := filepath.Rel(gameRoot, p)
		if relErr != nil {
			return nil
		}
		relSlash := filepath.ToSlash(rel)
		baseName := d.Name()
		if strings.HasPrefix(baseName, ".") {
			return nil
		}

		if isAllowedRom(p, baseName) {
			if info, infoErr := d.Info(); infoErr == nil {
				sizeMap[relSlash] = info.Size()
			}
			ext := strings.ToLower(filepath.Ext(baseName))
			if isSystemBios(baseName) || (strings.Contains(strings.ToLower(baseName), "bios") && (ext == ".bin" || ext == ".rom" || ext == ".zip")) {
				if (gameType == "ARCADE" || gameType == "MAME") && ext == ".zip" {
					hiddenBios = append(hiddenBios, relSlash)
				}
				return nil
			}
			roms = append(roms, relSlash)
		}
		return nil
	})

	sort.Strings(roms)
	sort.Strings(hiddenBios)

	resp := romListResponse{Roms: roms}
	if gameType == "ARCADE" || gameType == "MAME" {
		resp.HiddenBios = hiddenBios
		if len(roms) > 0 {
			resp.Dependencies = make(map[string]romDependency, len(roms))
			for _, rom := range roms {
				dependency := romDependency{}
				if len(hiddenBios) > 0 {
					dependency.Bios = append(dependency.Bios, hiddenBios...)
				}
				if parents := pickArcadeParentCandidates(rom, roms, sizeMap); len(parents) > 0 {
					dependency.Parents = parents
				}
				if len(dependency.Bios) > 0 || len(dependency.Parents) > 0 {
					resp.Dependencies[rom] = dependency
				}
			}
		}
	}

	c.JSON(http.StatusOK, resp)
}

// UploadGameRom 接收并上传单个或多个 ROM 游戏文件到对应游戏的 mount_path 目录中
func UploadGameRom(c *gin.Context) {
	id := c.Param("id")
	var game models.Game
	if err := database.DB.First(&game, id).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Game not found"})
		return
	}

	if game.GameType == "H5" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "H5 games do not support ROM uploading"})
		return
	}

	file, err := c.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "No file uploaded"})
		return
	}

	gameRoot := resolveGamePath(game.MountPath)
	if err := os.MkdirAll(gameRoot, 0755); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create directory", "message": err.Error()})
		return
	}

	// 临时保存文件以进行格式和压缩包校验
	tempDir, err := os.MkdirTemp("", "rom_upload_*")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create temp dir"})
		return
	}
	defer os.RemoveAll(tempDir)

	tempFilePath := filepath.Join(tempDir, file.Filename)
	if err := c.SaveUploadedFile(file, tempFilePath); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to save temp file"})
		return
	}

	ext := strings.ToLower(filepath.Ext(file.Filename))
	var isValidExt bool
	switch game.GameType {
	case "GBA":
		isValidExt = (ext == ".gba") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".gba"}))
	case "FC":
		isValidExt = (ext == ".nes" || ext == ".fc") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".nes", ".fc"}))
	case "SNES":
		isValidExt = (ext == ".sfc" || ext == ".smc") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".sfc", ".smc"}))
	case "GB":
		isValidExt = (ext == ".gb") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".gb"}))
	case "GBC":
		isValidExt = (ext == ".gbc") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".gbc"}))
	case "MD":
		isValidExt = (ext == ".md" || ext == ".gen" || ext == ".smd" || ext == ".bin") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".md", ".gen", ".smd", ".bin"}))
	case "N64":
		isValidExt = (ext == ".n64" || ext == ".z64") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".n64", ".z64"}))
	case "NDS":
		isValidExt = (ext == ".nds") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".nds"}))
	case "ARCADE":
		isValidExt = (ext == ".zip" && !hasConsoleRoms(tempFilePath))
	case "DOS":
		isValidExt = (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".exe", ".com", ".bat"}))
	case "WS":
		isValidExt = (ext == ".ws" || ext == ".wsc") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".ws", ".wsc"}))
	case "NGP":
		isValidExt = (ext == ".ngp" || ext == ".ngc") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".ngp", ".ngc"}))
	case "GG":
		isValidExt = (ext == ".gg") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".gg"}))
	case "SMS":
		isValidExt = (ext == ".sms") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".sms"}))
	case "A2600":
		isValidExt = (ext == ".a26") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".a26"}))
	case "A7800":
		isValidExt = (ext == ".a78") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".a78"}))
	case "LYNX":
		isValidExt = (ext == ".lnx") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".lnx"}))
	case "PSX":
		isValidExt = (ext == ".bin" || ext == ".cue" || ext == ".img" || ext == ".m3u" || ext == ".iso" || ext == ".chd" || ext == ".pbp") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".bin", ".cue", ".img", ".m3u", ".iso", ".chd", ".pbp"}))
	case "SATURN":
		isValidExt = (ext == ".bin" || ext == ".cue" || ext == ".iso" || ext == ".chd") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".bin", ".cue", ".iso", ".chd"}))
	case "SEGACD":
		isValidExt = (ext == ".bin" || ext == ".cue" || ext == ".iso" || ext == ".chd") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".bin", ".cue", ".iso", ".chd"}))
	case "SEGA32X":
		isValidExt = (ext == ".32x" || ext == ".bin") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".32x", ".bin"}))
	case "MAME":
		isValidExt = (ext == ".zip")
	case "PCE":
		isValidExt = (ext == ".pce" || ext == ".bin" || ext == ".cue") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".pce", ".bin", ".cue"}))
	case "VB":
		isValidExt = (ext == ".vb" || ext == ".bin") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".vb", ".bin"}))
	case "3DO":
		isValidExt = (ext == ".iso" || ext == ".bin" || ext == ".cue" || ext == ".chd") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".iso", ".bin", ".cue", ".chd"}))
	case "A5200":
		isValidExt = (ext == ".a52" || ext == ".bin") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".a52", ".bin"}))
	case "COLECO":
		isValidExt = (ext == ".col" || ext == ".bin") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".col", ".bin"}))
	case "PCFX":
		isValidExt = (ext == ".bin" || ext == ".cue" || ext == ".img" || ext == ".iso") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".bin", ".cue", ".img", ".iso"}))
	case "JAGUAR":
		isValidExt = (ext == ".j64" || ext == ".jag" || ext == ".bin") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".j64", ".jag", ".bin"}))
	case "FLASH":
		isValidExt = (ext == ".swf") || (ext == ".zip" && checkZipContainsAllowedExt(tempFilePath, []string{".swf"}))
	}

	if !isValidExt {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid ROM file format for game type " + game.GameType})
		return
	}

	destPath := filepath.Join(gameRoot, file.Filename)
	if _, err := os.Stat(destPath); err == nil {
		os.Remove(destPath)
	}

	srcFile, err := os.Open(tempFilePath)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to open temporary file"})
		return
	}
	defer srcFile.Close()

	dstFile, err := os.Create(destPath)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create destination file"})
		return
	}
	defer dstFile.Close()

	if _, err := io.Copy(dstFile, srcFile); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to write file to destination"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "ROM imported successfully", "filename": file.Filename})
}
