package database

import (
	"log"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"lite-game-go/internal/config"
	"lite-game-go/internal/models"

	"github.com/glebarez/sqlite"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

var DB *gorm.DB

func Init() {
	var err error
	dbPath := config.AppConfig.DBPath
	gormLogger := logger.New(
		log.New(os.Stdout, "\r\n", log.LstdFlags),
		logger.Config{
			SlowThreshold:             1 * time.Second,
			LogLevel:                  logger.Warn,
			IgnoreRecordNotFoundError: true,
			Colorful:                  false,
		},
	)
	DB, err = gorm.Open(sqlite.Open(dbPath), &gorm.Config{Logger: gormLogger})
	if err != nil {
		log.Fatalf("Failed to connect to database: %v", err)
	}

	// 优化 SQLite 并发读写与锁等待配置，杜绝 database is locked 异常
	DB.Exec("PRAGMA journal_mode=WAL;")
	DB.Exec("PRAGMA busy_timeout=5000;")
	DB.Exec("PRAGMA synchronous=NORMAL;")

	// AI 渠道表主键升级（复合主键 → 自增 ID，支持每渠道多条配置）。
	// 必须在 AutoMigrate 之前执行：迁移函数内部会自行重建表，避免先加出非主键的 id 列。
	migrateAIChannelMultiConfig()

	if err := DB.AutoMigrate(models.SocialTables()...); err != nil {
		log.Fatalf("social migration failed: %v", err)
	}
	err = DB.AutoMigrate(
		&models.User{},
		&models.Game{},
		&models.Category{},
		&models.Setting{},
		&models.UserPreference{},
		&models.ChatMessage{},
		&models.AIChannel{},
		&models.AIConversation{},
		&models.AIExchange{},
		&models.UserSaveBackup{},
		&models.UserCloudGameSave{},
		&models.SubGameStat{},
		&models.GameArchive{}, &models.GameChangeState{},
		&models.GameOutcome{}, &models.GameScore{},
		&models.GameSave{},
	)
	if err != nil {
		log.Printf("AutoMigrate warning: %v", err)
	}

	// Ignore delayed client sync and legacy backup restores for permanently purged IDs.
	if err := DB.Exec(`CREATE TRIGGER IF NOT EXISTS prevent_purged_cloud_save BEFORE INSERT ON user_cloud_game_saves
 WHEN EXISTS (SELECT 1 FROM game_archives WHERE game_id=NEW.game_id AND purged=1)
 BEGIN SELECT RAISE(IGNORE); END`).Error; err != nil {
		log.Printf("cloud save guard: %v", err)
	}
	// 一次性迁移：识别存量自动生成的文字封面（固定 800x450）并打标记
	migrateCoverIsAuto()

	// 通用游戏接口：分数榜排序索引（降序）。只新增索引，旧表结构不受影响。
	if err := DB.Exec("CREATE INDEX IF NOT EXISTS idx_game_scores_rank ON game_scores(game_id, mode, score DESC, updated_at ASC)").Error; err != nil {
		log.Printf("[GameAPI] create score rank index warning: %v", err)
	}

	// 自动数据迁移：针对旧版本升级上来的数据库，为 game_type 为空、NULL、'web'、'html5' 的记录自动补全更新为 'H5'
	DB.Model(&models.Game{}).Where("game_type IS NULL OR game_type = '' OR LOWER(game_type) IN ('web', 'html5', 'web_game', 'h5_game')").Update("game_type", "H5")

	// 初始化或更新管理员账号
	initAdmin()

	// 启动时自动清洗历史残留违规路径
	cleanupIllegalMountPaths()

	log.Println("Database initialized successfully at", dbPath)
}

func cleanupIllegalMountPaths() {
	var games []models.Game
	if err := DB.Select("id", "mount_path").Find(&games).Error; err != nil {
		log.Printf("[Security Migration] 查询游戏路径失败: %v", err)
		return
	}

	badPrefixes := []string{
		"/etc", "/proc", "/sys", "/dev", "/boot", "/root",
		"/bin", "/sbin", "/lib", "/lib64", "/usr", "/var",
		"/run", "/tmp", "c:/windows", "c:/program files", "c:/program files (x86)",
	}
	reVol := regexp.MustCompile(`^/vol(?:ume)?\d+$`)
	reVolUser := regexp.MustCompile(`^/vol(?:ume)?\d+/[^/]+$`)
	reDrive := regexp.MustCompile(`^[a-z]:$`)

	dataDirNorm := ""
	if config.AppConfig != nil && strings.TrimSpace(config.AppConfig.DataDir) != "" {
		dataDirNorm = strings.ToLower(filepath.ToSlash(filepath.Clean(config.AppConfig.DataDir)))
	}

	var invalidIDs []uint
	for _, g := range games {
		raw := strings.TrimSpace(g.MountPath)
		if raw == "" {
			continue
		}
		slash := strings.ReplaceAll(raw, "\\", "/")
		lower := strings.ToLower(strings.TrimRight(slash, "/"))
		isIllegal := false

		// 1. 路径穿越字符
		for _, seg := range strings.FieldsFunc(slash, func(r rune) bool { return r == '/' }) {
			if seg == ".." || strings.HasPrefix(seg, "@") {
				isIllegal = true
				break
			}
		}
		// 2. 系统受保护目录
		for _, bp := range badPrefixes {
			if lower == bp || strings.HasPrefix(lower, bp+"/") {
				isIllegal = true
				break
			}
		}
		// 3. 根目录 / 整卷 / 用户根目录
		withoutDrive := lower
		if len(lower) >= 2 && lower[1] == ':' && lower[0] >= 'a' && lower[0] <= 'z' {
			withoutDrive = lower[2:]
		}
		if lower == "/" || reDrive.MatchString(lower) || withoutDrive == "" || withoutDrive == "/" ||
			reVol.MatchString(withoutDrive) || reVolUser.MatchString(withoutDrive) {
			isIllegal = true
		}
		// 4. DataDir 根目录本身
		if dataDirNorm != "" && dataDirNorm != "." && lower == dataDirNorm {
			isIllegal = true
		}

		if isIllegal {
			invalidIDs = append(invalidIDs, g.ID)
			log.Printf("[Security Migration] 自动清理历史残留违规路径: GameID=%d, MountPath=%q", g.ID, g.MountPath)
		}
	}

	if len(invalidIDs) > 0 {
		if err := DB.Delete(&models.Game{}, invalidIDs).Error; err != nil {
			log.Printf("[Security Migration] 清理历史违规路径失败: %v", err)
		}
	}
}

func initAdmin() {
	adminUser := config.AppConfig.AdminUser
	adminPass := config.AppConfig.AdminPass

	if adminUser == "" || adminPass == "" {
		log.Println("[Admin] Skipping admin init: ADMIN_USERNAME or ADMIN_PASSWORD not set.")
		return
	}

	// 检查凭据重置标记
	shouldReset := false
	flagPath := filepath.Join(config.AppConfig.PkgVarDir, ".apply_credentials")
	if _, err := os.Stat(flagPath); err == nil {
		shouldReset = true
		os.Remove(flagPath)
		log.Println("[Admin] Found .apply_credentials flag, forcing admin update.")
	}

	hashedPassword, _ := bcrypt.GenerateFromPassword([]byte(adminPass), bcrypt.DefaultCost)

	var user models.User
	// 策略：首先尝试查找用户名匹配的用户
	result := DB.Where("username = ?", adminUser).First(&user)
	if result.Error == nil {
		// 用户名匹配，确保它是管理员
		if user.Role != "admin" || shouldReset {
			log.Printf("[Admin] Updating existing user '%s' to admin role (Reset: %v)", adminUser, shouldReset)
			user.Role = "admin"
			user.Password = string(hashedPassword)
			DB.Save(&user)
		}
		return
	}

	// 如果用户名不匹配，尝试查找 ID=1 的用户
	result = DB.First(&user, 1)
	if result.Error == nil {
		// ID=1 的用户存在，但用户名不匹配，说明是安装向导修改了账号
		log.Printf("[Admin] Updating system user (ID=1) from '%s' to '%s'", user.Username, adminUser)
		user.Username = adminUser
		user.Password = string(hashedPassword)
		user.Role = "admin"
		DB.Save(&user)
		return
	}

	// 都没有，创建一个新的 ID=1 管理员
	log.Printf("[Admin] Creating initial admin user: %s", adminUser)
	admin := models.User{
		ID:       1,
		Username: adminUser,
		Password: string(hashedPassword),
		Nickname: "Admin",
		Role:     "admin",
	}
	if err := DB.Create(&admin).Error; err != nil {
		log.Printf("[Admin] Failed to create admin: %v", err)
	}
}
