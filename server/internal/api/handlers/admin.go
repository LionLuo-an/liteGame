package handlers

import (
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"

	"lite-game-go/internal/config"

	"github.com/gin-gonic/gin"
)

// normalizePathSlash 统一将 Windows 与 Linux 路径斜杠规整为正斜杠 /
func normalizePathSlash(p string) string {
	if p == "" {
		return ""
	}
	p = strings.TrimSpace(p)
	p = strings.ReplaceAll(p, "\\", "/")
	p = filepath.Clean(filepath.FromSlash(p))
	p = filepath.ToSlash(p)
	return p
}

// pathDisplayName 为授权根目录生成友好的展示名称
func pathDisplayName(p string) string {
	cleaned := filepath.ToSlash(filepath.Clean(strings.TrimSpace(p)))
	if len(cleaned) == 2 && cleaned[1] == ':' {
		cleaned += "/"
	}
	if len(cleaned) == 3 && cleaned[1] == ':' && cleaned[2] == '/' {
		return strings.ToUpper(cleaned[:2]) + " 盘"
	}
	base := filepath.Base(cleaned)
	if base == "." || base == "/" || base == "" {
		return cleaned
	}
	return base
}

// isPrivateOrSystemFolder 检查路径是否为系统私有数据目录或应用内部上传目录（如 @appshare、@appdata、DataDir 等）
func isPrivateOrSystemFolder(pathStr string) bool {
	trimmed := strings.TrimSpace(pathStr)
	if trimmed == "" {
		return false
	}
	lower := strings.ToLower(filepath.ToSlash(filepath.Clean(trimmed)))

	// 1. 过滤 @appshare、@appdata 等系统/应用私有共享与存储目录 (如 /vol1/@appshare, /vol1/@appshare/lite.game)
	blockedSegments := []string{
		"@appshare",
		"@appdata",
		"@appstore",
		"@appconf",
		"@apphome",
		"@apptemp",
		"@eaDir",
		"@tmp",
		"@Recycle",
		"$RECYCLE.BIN",
		"System Volume Information",
	}
	for _, seg := range blockedSegments {
		if strings.Contains(lower, strings.ToLower(seg)) {
			return true
		}
	}

	// 2. 过滤当前应用自身的数据持久化与私有上传目录 (DataDir / PkgVarDir)
	if config.AppConfig != nil {
		if dataDir := strings.TrimSpace(config.AppConfig.DataDir); dataDir != "" {
			normData := strings.ToLower(filepath.ToSlash(filepath.Clean(dataDir)))
			if normData != "" && normData != "." {
				if lower == normData || strings.HasPrefix(lower, normData+"/") {
					return true
				}
			}
		}
		if pkgVar := strings.TrimSpace(config.AppConfig.PkgVarDir); pkgVar != "" {
			normPkg := strings.ToLower(filepath.ToSlash(filepath.Clean(pkgVar)))
			if normPkg != "" && normPkg != "." {
				if lower == normPkg || strings.HasPrefix(lower, normPkg+"/") {
					return true
				}
			}
		}
	}

	return false
}

// getAccessiblePathsFilePath 获取 accessible_paths.txt 持久化授权文件路径
func getAccessiblePathsFilePath() string {
	if config.AppConfig != nil {
		if v := strings.TrimSpace(config.AppConfig.PkgVarDir); v != "" {
			return filepath.Join(v, "accessible_paths.txt")
		}
	}
	if v := strings.TrimSpace(os.Getenv("TRIM_PKGVAR")); v != "" {
		return filepath.Join(v, "accessible_paths.txt")
	}
	if config.AppConfig != nil {
		if v := strings.TrimSpace(config.AppConfig.DataDir); v != "" {
			return filepath.Join(v, "accessible_paths.txt")
		}
	}
	return "accessible_paths.txt"
}

// getAccessibleRootPaths 授权根目录采集函数 (对齐飞牛 fnOS 规范与通用 Docker / Linux / Windows 环境)
func getAccessibleRootPaths() []string { return collectRootPaths(true) }

func collectRootPaths(discover bool) []string {
	seen := make(map[string]struct{})
	paths := make([]string, 0)

	addPath := func(p string) {
		trimmed := strings.TrimSpace(p)
		if trimmed == "" {
			return
		}
		// 统一转换为标准正斜杠路径并 Clean
		cleaned := filepath.ToSlash(filepath.Clean(trimmed))
		if cleaned == "" || cleaned == "." {
			return
		}
		// Windows 盘符根目录特殊处理，如 "C:" 转换为 "C:/"
		if len(cleaned) == 2 && cleaned[1] == ':' {
			cleaned = cleaned + "/"
		}

		// 🌟 核心拦截：绝对不展示 @appshare 及其子路径或内部私有上传目录
		if isPrivateOrSystemFolder(cleaned) {
			return
		}

		// 校验目录是否存在
		nativePath := filepath.FromSlash(cleaned)
		if info, err := os.Stat(nativePath); err == nil && info.IsDir() {
			key := cleaned
			if runtime.GOOS == "windows" {
				key = strings.ToLower(cleaned)
			}
			if _, ok := seen[key]; !ok {
				seen[key] = struct{}{}
				paths = append(paths, cleaned)
			}
		}
	}

	addFromEnv := func(envVal string) {
		if envVal == "" {
			return
		}
		// 支持冒号或分号分隔
		for _, item := range strings.FieldsFunc(envVal, func(r rune) bool {
			return (runtime.GOOS != "windows" && r == ':') || r == ';'
		}) {
			addPath(item)
		}
	}

	// 1. 优先从环境变量读取 (飞牛 fnOS 注入或自定义授权变量)
	addFromEnv(os.Getenv("TRIM_DATA_ACCESSIBLE_PATHS"))
	addFromEnv(os.Getenv("TRIM_DATA_SHARE_PATHS"))
	addFromEnv(os.Getenv("ACCESSIBLE_PATHS"))
	addFromEnv(os.Getenv("DATA_ACCESSIBLE_PATHS"))

	// 2. 从持久化文件读取 (飞牛 fnOS 兼容性回退)
	filePath := getAccessiblePathsFilePath()
	if content, err := os.ReadFile(filePath); err == nil {
		lines := strings.Split(strings.ReplaceAll(string(content), "\r\n", "\n"), "\n")
		for _, line := range lines {
			line = strings.TrimSpace(line)
			if line != "" && !strings.HasPrefix(line, "#") {
				addPath(line)
			}
		}
	}

	// 🌟 核心规范：若存在飞牛 OS 显式授权路径，直接返回（保障容器安全隔离与上架安全合规）
	if !discover || len(paths) > 0 {
		return paths
	}

	// 3. Docker / 通用 Linux 环境：自动解析 /proc/mounts 获取实际外部挂载目录
	if runtime.GOOS != "windows" {
		if content, err := os.ReadFile("/proc/mounts"); err == nil {
			ignoredSystemPrefixes := []string{
				"/proc", "/sys", "/dev", "/etc", "/run", "/tmp", "/var",
				"/usr", "/bin", "/sbin", "/lib", "/boot", "/root", "/app",
			}
			lines := strings.Split(string(content), "\n")
			for _, line := range lines {
				parts := strings.Fields(line)
				if len(parts) >= 2 {
					mountPoint := parts[1]
					if mountPoint == "" || mountPoint == "/" {
						continue
					}
					isIgnored := false
					for _, prefix := range ignoredSystemPrefixes {
						if mountPoint == prefix || strings.HasPrefix(mountPoint, prefix+"/") {
							isIgnored = true
							break
						}
					}
					if !isIgnored {
						addPath(mountPoint)
					}
				}
			}
		}
	}

	// 4. 检查常见 NAS / Docker 默认挂载路径点
	commonMounts := []string{
		"/games", "/roms", "/storage", "/media", "/data", "/share",
		"/volume1", "/volume2", "/volume3", "/volume4",
		"/vol1", "/vol2", "/vol3", "/vol4",
		"/mnt",
	}
	for _, p := range commonMounts {
		addPath(p)
	}

	// 5. 扫描 Linux 根目录 / 下自定义顶层目录 (如用户挂载的 /volume1, /my_games 等)
	if runtime.GOOS != "windows" {
		if entries, err := os.ReadDir("/"); err == nil {
			sysFolders := map[string]bool{
				"bin": true, "boot": true, "dev": true, "etc": true, "lib": true,
				"lib64": true, "media": true, "mnt": true, "opt": true, "proc": true,
				"root": true, "run": true, "sbin": true, "srv": true, "sys": true,
				"tmp": true, "usr": true, "var": true, "app": true,
			}
			for _, entry := range entries {
				if entry.IsDir() && !sysFolders[entry.Name()] && !strings.HasPrefix(entry.Name(), ".") {
					addPath("/" + entry.Name())
				}
			}
		}
	}

	// 6. Windows 本地开发环境（盘符 C:/, D:/ 等）
	if runtime.GOOS == "windows" {
		for _, drive := range []string{"C:", "D:", "E:", "F:", "G:", "H:", "I:", "J:", "K:", "L:", "M:", "N:", "O:", "P:", "Q:", "R:", "S:", "T:", "U:", "V:", "W:", "X:", "Y:", "Z:"} {
			addPath(drive + "/")
		}
	}

	return paths
}

// getAccessiblePathsFromEnvOrFile 兼容旧函数调用名
func getAccessiblePathsFromEnvOrFile() []string {
	return getAccessibleRootPaths()
}

// isPathAccessible 沙盒越权校验函数
func isPathAccessible(targetPath string, rootPaths []string) bool {
	trimmedTarget := strings.TrimSpace(targetPath)
	if trimmedTarget == "" {
		return false
	}

	normalizedTarget := filepath.ToSlash(filepath.Clean(trimmedTarget))

	// 🌟 核心拦截：目标路径若是 @appshare 或应用私有目录，直接拒绝访问
	if isPrivateOrSystemFolder(normalizedTarget) {
		return false
	}

	authorizedRoots := rootPaths
	if len(authorizedRoots) == 0 {
		authorizedRoots = getAccessibleRootPaths()
	}
	// 如果系统没有任何受限授权根目录，默认允许（开发模式兜底）
	if len(authorizedRoots) == 0 {
		return true
	}

	for _, root := range authorizedRoots {
		normalizedRoot := filepath.ToSlash(filepath.Clean(root))
		if normalizedRoot == "" {
			continue
		}

		if len(normalizedRoot) == 2 && normalizedRoot[1] == ':' {
			normalizedRoot = normalizedRoot + "/"
		}

		match := false
		if runtime.GOOS == "windows" {
			targetLower := strings.ToLower(normalizedTarget)
			rootLower := strings.ToLower(normalizedRoot)
			if targetLower == rootLower || targetLower == strings.TrimSuffix(rootLower, "/") {
				match = true
			} else if strings.HasSuffix(rootLower, "/") {
				match = strings.HasPrefix(targetLower, rootLower)
			} else {
				match = strings.HasPrefix(targetLower, rootLower+"/")
			}
		} else {
			if normalizedTarget == normalizedRoot || normalizedTarget == strings.TrimSuffix(normalizedRoot, "/") {
				match = true
			} else if strings.HasSuffix(normalizedRoot, "/") {
				match = strings.HasPrefix(normalizedTarget, normalizedRoot)
			} else {
				match = strings.HasPrefix(normalizedTarget, normalizedRoot+"/")
			}
		}

		if match {
			return true
		}
	}
	return false
}

// GetAccessiblePaths 获取授权根目录列表
func GetAccessiblePaths(c *gin.Context) {
	paths := getAccessibleRootPaths()
	c.JSON(http.StatusOK, gin.H{
		"paths": paths,
	})
}

// BrowseAccessiblePath 浏览授权目录及其子目录
func BrowseAccessiblePath(c *gin.Context) {
	type DirEntry struct {
		Name string `json:"name"`
		Path string `json:"path"`
	}

	queryPath := strings.TrimSpace(c.Query("path"))
	assistant := c.Query("assistant") == "1"
	explicit := c.Query("library") == "1" || assistant
	var roots []string
	if assistant {
		roots = assistantRoots()
	} else {
		roots = collectRootPaths(!explicit)
	}
	if queryPath != "" {
		if assistant {
			if _, err := assistantPath(queryPath); err != nil {
				c.JSON(http.StatusForbidden, gin.H{"error": err.Error()})
				return
			}
		} else if explicit {
			if _, err := libraryPath(queryPath, roots); err != nil {
				c.JSON(http.StatusForbidden, gin.H{"error": err.Error()})
				return
			}
		}
	}

	// 1. 如果 path 为空或为 "."，返回授权根目录列表
	if queryPath == "" || queryPath == "." {
		entries := make([]DirEntry, 0, len(roots))
		for _, root := range roots {
			entries = append(entries, DirEntry{
				Name: pathDisplayName(root),
				Path: root,
			})
		}
		c.JSON(http.StatusOK, gin.H{
			"current_path": "",
			"entries":      entries,
		})
		return
	}

	normalizedTarget := filepath.ToSlash(filepath.Clean(queryPath))

	// 2. 边界检查：目标路径必须在授权根目录沙盒范围内（严格防止 .. 越权遍历）
	if !isPathAccessible(normalizedTarget, roots) {
		c.JSON(http.StatusForbidden, gin.H{"error": "访问路径不在授权目录范围内"})
		return
	}

	// 3. 读取目标目录内容
	nativePath := filepath.FromSlash(normalizedTarget)
	info, err := os.Stat(nativePath)
	if err != nil {
		if os.IsNotExist(err) {
			c.JSON(http.StatusNotFound, gin.H{"error": "路径不存在"})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": "无法访问路径: " + err.Error()})
		return
	}
	if !info.IsDir() {
		c.JSON(http.StatusBadRequest, gin.H{"error": "目标路径不是有效目录"})
		return
	}

	dirEntries, err := os.ReadDir(nativePath)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "无法读取目录: " + err.Error()})
		return
	}

	// 过滤规则：过滤隐藏文件（. 开头）及 NAS/系统特有垃圾目录
	ignoreFolderNames := map[string]bool{
		"$RECYCLE.BIN":              true,
		"System Volume Information": true,
		"@eaDir":                    true,
		"@tmp":                      true,
		"@Recycle":                  true,
		".git":                      true,
		".svn":                      true,
		".DS_Store":                 true,
		"lost+found":                true,
		"@appshare":                 true,
		"@appstore":                 true,
		"@appdata":                  true,
		"@appconf":                  true,
		"@apphome":                  true,
		"@apptemp":                  true,
	}

	entries := make([]DirEntry, 0)
	for _, entry := range dirEntries {
		if !entry.IsDir() {
			continue
		}
		name := entry.Name()
		// 过滤隐藏文件夹、NAS 垃圾目录及以 @app 开头的系统/应用内部数据目录
		if strings.HasPrefix(name, ".") || ignoreFolderNames[name] || strings.HasPrefix(strings.ToLower(name), "@app") {
			continue
		}

		childPath := filepath.ToSlash(filepath.Join(normalizedTarget, name))
		if isPrivateOrSystemFolder(childPath) && !(assistant && underDataGames(childPath)) {
			continue
		}
		if assistant {
			if !pathInRoots(childPath, roots) {
				continue
			}
		} else if !isPathAccessible(childPath, roots) {
			continue
		}

		entries = append(entries, DirEntry{
			Name: name,
			Path: childPath,
		})
	}

	// 按目录名升序字母排序
	sort.Slice(entries, func(i, j int) bool {
		return strings.ToLower(entries[i].Name) < strings.ToLower(entries[j].Name)
	})

	c.JSON(http.StatusOK, gin.H{
		"current_path": normalizedTarget,
		"entries":      entries,
	})
}
