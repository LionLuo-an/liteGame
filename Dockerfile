# ==========================================
# 阶段 1.1: 构建前端 Web 静态资源
# ==========================================
ARG BASE_IMAGE_PREFIX=
FROM ${BASE_IMAGE_PREFIX}library/node:22-alpine AS web-builder

WORKDIR /build/frontend
COPY frontend/package*.json ./
RUN npm install --registry=https://registry.npmmirror.com
COPY frontend/ ./
RUN npm run build

# ==========================================
# 阶段 1.2: 交叉编译 Go 后端二进制
# ==========================================
FROM ${BASE_IMAGE_PREFIX}library/golang:alpine AS go-builder
WORKDIR /build/server
COPY server/go.mod server/go.sum ./
RUN go env -w GOPROXY=https://goproxy.cn,direct && go mod download
COPY server/ ./
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-w -s" -o server ./cmd/server

# ==========================================
# 阶段 2: 最终运行镜像 (极简 Alpine)
# ==========================================
FROM ${BASE_IMAGE_PREFIX}library/alpine:latest
RUN sed -i 's/dl-cdn.alpinelinux.org/mirrors.ustc.edu.cn/g' /etc/apk/repositories \
    && apk add --no-cache ca-certificates tzdata curl mailcap 7zip

# 关键配置：工作目录必须设为 /app/server，契合 Go 路由中的 relative static 路径 ../ui
WORKDIR /app/server
COPY --from=go-builder /build/server/server ./server
COPY --from=web-builder /build/frontend/dist /app/ui

ENV PORT=8666 \
    ADMIN_USERNAME=admin \
    ADMIN_PASSWORD=admin123 \
    DATA_DIR=/app/data \
    DB_PATH=/app/data/litegame.sqlite

RUN mkdir -p /app/data /games
VOLUME ["/app/data", "/games"]
EXPOSE 8666

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -f http://localhost:${PORT:-8666}/api/public/version || exit 1

CMD ["./server"]
