const fs = require('fs');
const path = require('path');
const https = require('https');

// 主流模拟器核心
const targetCores = [
  'fceumm',            // NES / FC
  'snes9x',            // SNES / SFC
  'gambatte',          // GB / GBC
  'mgba',              // GBA
  'genesis_plus_gx',   // Sega MD / Genesis / GG / SMS
  'mupen64plus_next',  // N64
  'melonds',           // NDS
  'fbneo',             // Arcade / 街机
  'dosbox_pure',       // DOS 游戏
  'mednafen_wswan',    // Wonderswan / WSC
  'mednafen_ngp',      // NeoGeo Pocket / Color
  'stella2014',        // Atari 2600
  'prosystem',         // Atari 7800
  'handy',             // Atari Lynx
  'pcsx_rearmed',      // PS1 / PSX
  'yabause',           // 世嘉土星
  'picodrive',         // 世嘉 CD / 32X
  'mame2003_plus',     // MAME 街机
  'mednafen_pce',      // PC Engine
  'beetle_vb',         // Virtual Boy
  'opera',             // 3DO
  'a5200',             // 雅达利 5200
  'gearcoleco',        // ColecoVision
  'mednafen_pcfx',     // PC-FX
  'virtualjaguar'      // 美洲豹
];

const baseDir = path.resolve(__dirname, '../frontend/public/emulator/core/emulatorjs/data/cores');
const cdnBase = 'https://cdn.emulatorjs.org/stable/data/cores';

// 确保目录存在
function ensureDirExists(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

// 使用原生 https 模块下载文件
function downloadFile(url, destPath) {
  return new Promise((resolve, reject) => {
    // 检查本地文件是否已存在且不为空
    if (fs.existsSync(destPath) && fs.statSync(destPath).size > 0) {
      console.log(`  -> 文件已存在，跳过: ${path.basename(destPath)}`);
      return resolve();
    }

    console.log(`  -> 正在下载: ${url} ...`);
    const file = fs.createWriteStream(destPath);

    const request = https.get(url, (response) => {
      // 处理重定向
      if (response.statusCode === 301 || response.statusCode === 302) {
        downloadFile(response.headers.location, destPath).then(resolve).catch(reject);
        return;
      }

      if (response.statusCode !== 200) {
        reject(new Error(`下载失败，状态码: ${response.statusCode} (URL: ${url})`));
        return;
      }

      response.pipe(file);

      file.on('finish', () => {
        file.close();
        console.log(`  -> 下载成功: ${path.basename(destPath)}`);
        resolve();
      });
    });

    request.on('error', (err) => {
      fs.unlink(destPath, () => {}); // 失败时清理半成品文件
      reject(err);
    });

    file.on('error', (err) => {
      fs.unlink(destPath, () => {});
      reject(err);
    });
  });
}

async function main() {
  console.log('🏁 开始自动下载 EmulatorJS 离线核心和配置文件...');
  ensureDirExists(baseDir);
  ensureDirExists(path.join(baseDir, 'reports'));

  try {
    for (const core of targetCores) {
      console.log(`\n📦 正在获取 [${core}] 核心文件...`);
      
      // 1. 下载标准版 WASM 核心
      let wasmFile = `${core}-wasm.data`;
      if (core === 'dosbox_pure') {
        wasmFile = 'dosbox_pure-thread-wasm.data';
      }
      await downloadFile(`${cdnBase}/${wasmFile}`, path.join(baseDir, wasmFile));

      // 2. 下载 Legacy 版 WASM 核心 (部分浏览器无 WebGL2 支持时的回退版)
      let legacyWasmFile = `${core}-legacy-wasm.data`;
      if (core === 'dosbox_pure') {
        legacyWasmFile = 'dosbox_pure-thread-legacy-wasm.data';
      }
      await downloadFile(`${cdnBase}/${legacyWasmFile}`, path.join(baseDir, legacyWasmFile));

      // 3. 下载配置报告
      const reportJsonFile = `${core}.json`;
      await downloadFile(`${cdnBase}/reports/${reportJsonFile}`, path.join(baseDir, 'reports', reportJsonFile));
    }
    console.log('\n✅ 所有核心及配置文件已成功下载并离线部署！');
  } catch (err) {
    console.error('\n❌ 下载过程中发生异常:', err.message);
    process.exit(1);
  }
}

main();
