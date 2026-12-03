# LiteGame 轻游戏

支持多端存档同步的 H5 与复古模拟器游戏平台。前后端 monorepo，当前版本 `1.1.0`。

## 目录结构

```
frontend/   React 18 + Vite 前端，Capacitor 安卓壳
server/     Go 1.25 + Gin 后端，GORM + SQLite
scripts/    构建、版本同步、Android 打包辅助脚本
lite.game/  fnpack 打包配置（NAS 应用包骨架，非源码）
Docker/     Docker Compose 部署文件
```

前端构建产物由 `scripts/build.js` 同步至 `lite.game/app/ui`，后端编译产物同步至 `lite.game/app/server`，最终由 `fnpack` 打成 `.fpk`。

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
