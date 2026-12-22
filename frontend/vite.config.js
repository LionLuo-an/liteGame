import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'fs'
import path from 'path'

// 每次打包时动态生成当前时间戳
const buildTimestamp = Date.now();

// 生产构建物理隔离：自动从 dist 产物中剔除本地测试工作台
function excludeTestRunnerPlugin() {
  return {
    name: 'exclude-test-runner-from-dist',
    closeBundle() {
      const testRunnerDistPath = path.resolve(__dirname, 'dist/emulator/test_runner.html');
      if (fs.existsSync(testRunnerDistPath)) {
        fs.unlinkSync(testRunnerDistPath);
        console.log("🧹 [生产构建保护] 已自动彻底剔除测试工作台 dist/emulator/test_runner.html");
      }
    }
  }
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), excludeTestRunnerPlugin()],
  define: {
    // 注入全局常量，可在前端代码中直接读取 __BUILD_TIMESTAMP__
    __BUILD_TIMESTAMP__: buildTimestamp,
  },
  build: {
    rollupOptions: {
      output: {
        entryFileNames: `assets/[name]-[hash].js`,
        chunkFileNames: `assets/[name]-[hash].js`,
        assetFileNames: `assets/[name]-[hash].[ext]`,
      }
    }
  },
  server: {
    proxy: {
      '/ws/game': { target: 'ws://localhost:3000', ws: true },
      '/ws/netplay': { target: 'ws://localhost:3000', ws: true },
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      }
    }
  }
})
