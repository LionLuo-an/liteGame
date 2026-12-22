const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const goCmd = 'go';

// 🚀 核心路径定义
const rootDir = path.resolve(__dirname, '..'); 
const packTargetDir = path.join(rootDir, 'lite.game'); 
const frontendSrcDir = path.join(rootDir, 'frontend');    
const serverSrcDir = path.join(rootDir, 'server');        

const targetUiDir = path.join(packTargetDir, 'app/ui');
const targetServerDir = path.join(packTargetDir, 'app/server');

console.log('🚀 开始编译 LiteGame 前后端代码...');

// 🌟 修复1：直接从 .bat 注入的环境变量中读取平台，无需繁琐的传参
const targetPlatform = process.env.TARGET_PLATFORM || 'x86'; 

// -------------------------------------------------------------------------
// 1. 构建前端
// -------------------------------------------------------------------------
console.log('\n[步骤 1] 正在构建前端 UI...');
try {

    execSync(`${npmCmd} run build`, { cwd: frontendSrcDir, stdio: 'inherit' });
    if (!fs.existsSync(targetUiDir)) fs.mkdirSync(targetUiDir, { recursive: true });

    // 清理旧文件，保护 config 和 images
    fs.readdirSync(targetUiDir).forEach(file => {
        if (file !== 'config' && file !== 'images') {
            fs.rmSync(path.join(targetUiDir, file), { recursive: true, force: true });
        }
    });

    // Vite 已复制 public 并剔除测试页面，不能再用 public 覆盖构建结果。
    fs.cpSync(path.join(frontendSrcDir, 'dist'), targetUiDir, { recursive: true });
} catch (e) {
    console.error('前端构建失败:', e.message);
    process.exit(1);
}

// -------------------------------------------------------------------------
// 2. 编译后端
// -------------------------------------------------------------------------
console.log('\n[步骤 2] 编译 Go 后端...');
try {
    const goEnv = { ...process.env, GOOS: 'linux', CGO_ENABLED: '0', GOPROXY: 'https://goproxy.cn,direct' };
    
    // 🌟 修复2：根据环境变量精确指定架构
    goEnv.GOARCH = targetPlatform === 'arm' ? 'arm64' : 'amd64';

    // ✨ 智能探测入口文件
    let buildTarget = "."; 
    const rootGoFiles = fs.readdirSync(serverSrcDir).filter(f => f.endsWith('.go'));
    if (rootGoFiles.length === 0) {
        const possiblePaths = ['cmd/server/main.go', 'cmd/main.go', 'main.go'];
        for (const p of possiblePaths) {
            if (fs.existsSync(path.join(serverSrcDir, p))) {
                // 编译整个入口包，包含 access.go 等同目录源文件。
                buildTarget = `./${path.posix.dirname(p)}`;
                break;
            }
        }
    }

    console.log(`  -> 正在编译 ${buildTarget} 为 Linux ${goEnv.GOARCH}...`);
    execSync(`${goCmd} build -ldflags "-s -w" -o server_bin ${buildTarget}`, { 
        cwd: serverSrcDir, env: goEnv, stdio: 'inherit' 
    });

    if (!fs.existsSync(targetServerDir)) fs.mkdirSync(targetServerDir, { recursive: true });
    fs.renameSync(path.join(serverSrcDir, 'server_bin'), path.join(targetServerDir, 'server'));
    console.log('  -> 后端二进制已生成并部署 (稍后由 .bat 统一打包)');
} catch (e) {
    console.error('后端编译失败:', e.message);
    process.exit(1);
}

