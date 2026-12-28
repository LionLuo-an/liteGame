# LiteGame 轻游戏

> **⚠️ 安全警告：默认管理员账号 `admin` / 密码 `admin123` 仅用于演示。** 本项目配置文件、Docker 镜像与安装向导中均带有该默认密码。公开部署前**必须**修改管理员密码，否则任何人都能登录后台。建议同时关闭公网暴露或限制访问来源。

支持多端存档同步的 H5 与复古模拟器游戏平台。前后端 monorepo，当前版本 `1.1.0`。

## 目录结构

```
frontend/   React 18 + Vite 前端，Capacitor 安卓壳
server/     Go 1.25 + Gin 后端，GORM + SQLite
scripts/    构建、版本同步、Android 打包辅助脚本
lite.game/  fnpack 打包配置（NAS 应用包骨架，非源码）
Docker/     Docker Compose 部署文件
```

前端构建产物由 `scripts/build.js` 同步至 `lite.game/app/ui`，后端编译产物同步至 `lite.game/app/server`。一键打包通过 `scripts/fpk.js` 从 `frontend/dist`、后端二进制和飞牛配置中选取运行文件，在临时目录里调用 `fnpack`。

## 本地开发

```bash
# 前端
cd frontend && npm install && npm run dev

# 后端（需 Go 1.25+）
cd server && go run ./cmd/server
```

Vite 开发代理将 `/api` 转发到 `http://localhost:3000`，按需调整 `frontend/vite.config.js` 中的 target。

## 构建

```bash
# 前端产物 → frontend/dist
cd frontend && npm run build

# 后端二进制
cd server && go build -o server ./cmd/server

# NAS 应用包（Windows，产物为根目录 *.fpk）
一键打包.bat
```

选择平台和版本后，再选择 FPK 模式。同名包已存在时，脚本自动追加序号。

- **1 完整兼容版（默认）** 保留所有模拟器核心的兼容版和 WebGL2 版。
- **2 精简版** 生成带 `-lite` 后缀的包。全部游戏平台仍可离线使用，NDS、N64、PS1 保留两种图形模式，其他核心固定使用兼容模式。需要为这些核心手动开启 WebGL2 时，请选 1。

新增前端静态文件或更改模拟器加载方式后，请检查 `scripts/fpk.js` 中的发行清单。运行 `node --test scripts/fpk.test.js` 可对现有构建产物进行两种模式的未签名打包测试，需要 Windows 自带的 `tar.exe` 和 `lite.game/fnpack.exe`。

Docker 部署：

```bash
docker compose -f Docker/docker-compose.yml up -d
```

## 配置

后端通过环境变量配置，未设置时自动生成安全默认值：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8666` | 监听端口 |
| `DB_PATH` | `litegame.sqlite` | 数据库路径 |
| `DATA_DIR` | `.` | 数据目录（存档、JWT 密钥） |
| `JWT_SECRET` | 自动生成 | 弱密钥会被拒绝，自动使用高熵持久化密钥 |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | 空 | 首次启动创建的管理员账号 |
| `ENABLE_COOP_COEP` | `false` | 模拟器页面 COOP/COEP 隔离头 |

**部署前务必修改默认管理员密码。** 示例配置中的 `admin123` 仅用于演示。

## 纳入版本控制的范围

本仓库只包含源码与配置。以下内容不提交：依赖（`node_modules`）、构建产物（`dist`、`android/app/build`、`server/public`）、数据库、JWT 密钥、可执行文件、`.fpk` 安装包、安卓本地 SDK 配置。

前端离线模拟器核心位于 `frontend/public/emulator/`，属于必需运行资源，**已纳入版本控制**。

## 许可

本项目采用 [GPL-3.0](LICENSE)。随仓库分发的第三方组件（EmulatorJS、Ruffle 等）的许可与署名见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
