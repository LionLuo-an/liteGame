const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const nas = path.join(root, 'lite.game');
const dist = path.join(root, 'frontend/dist');
const data = 'emulator/core/emulatorjs/data/';
const size = bytes => (bytes / 1048576).toFixed(2) + ' MiB';

// 只从本次构建结果及 NAS 模板取文件，旧 app 目录里的其他内容不参与打包。
function copy(from, to, file) {
    const src = path.join(from, file);
    const dest = path.join(to, file);
    const stat = fs.lstatSync(src);
    if (!stat.isFile() || !stat.size) throw new Error('打包文件为空或无效: ' + src);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (/^(manifest$|cmd\/|wizard\/|config\/|app\/ui\/config$)|\.(html|js|css|json)$/i.test(file)) {
        const text = fs.readFileSync(src, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
        fs.writeFileSync(dest, text);
    } else {
        fs.copyFileSync(src, dest);
    }
}

function prepare(stage, mode) {
    if (!['full', 'lite'].includes(mode)) throw new Error('未知打包模式: ' + mode);
    for (const file of [
        'manifest', 'ICON.PNG', 'ICON_256.PNG', 'config/privilege', 'config/resource',
        'cmd/main', 'wizard/install', 'wizard/upgrade', 'wizard/uninstall', 'app/server/server',
        'app/ui/config', 'app/ui/images/icon_64.png', 'app/ui/images/icon_256.png'
    ]) copy(nas, stage, file);
    for (const action of ['install', 'upgrade', 'config', 'uninstall']) {
        for (const step of ['init', 'callback']) copy(nas, stage, 'cmd/' + action + '_' + step);
    }

    const ui = path.join(stage, 'app/ui');
    const add = file => copy(dist, ui, file);
    for (const file of [
        'index.html', 'h5-bridge.html', 'favicon.ico', 'manifest.json', 'site.webmanifest',
        'ICON.PNG', 'icon_64.png', 'icon_64@1x.svg', 'icon_192.png', 'alipay.png', 'wechat.png',
        'emulator/config.json', 'emulator/emulatorjs.html', 'emulator/ruffle.html', 'emulator/ruffle/ruffle.js'
    ]) add(file);
    const assets = fs.readdirSync(path.join(dist, 'assets'));
    for (const file of assets) {
        if (/^.+-[\w-]{8}\.(js|css|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|wasm)$/i.test(file)) add('assets/' + file);
    }
    const index = fs.readFileSync(path.join(ui, 'index.html'), 'utf8');
    const entries = index.match(/assets\/[^"']+\.(js|css)/g);
    if (!entries?.length || entries.some(file => !fs.existsSync(path.join(ui, file)))) {
        throw new Error('缺少前端入口资源，请检查 Vite 构建结果');
    }
    const flash = fs.readdirSync(path.join(dist, 'emulator/ruffle'))
        .filter(file => /^([a-f0-9]+\.wasm|core\.ruffle\.[a-f0-9]+\.js)$/i.test(file));
    if (!flash.some(file => file.endsWith('.wasm')) || !flash.some(file => file.endsWith('.js'))) {
        throw new Error('缺少 Ruffle 离线资源');
    }
    for (const file of flash) add('emulator/ruffle/' + file);

    // 两个游戏入口都固定使用中文、分文件脚本。入口切换后须同步调整发行清单。
    const html = fs.readFileSync(path.join(ui, 'emulator/emulatorjs.html'), 'utf8');
    if (html.match(/window\.EJS_DEBUG_XX\s*=\s*true/g)?.length !== 2 ||
        html.match(/window\.EJS_language\s*=\s*['"]zh-CN['"]/g)?.length !== 2) {
        throw new Error('模拟器加载方式已变更，请检查 FPK 脚本和语言资源清单');
    }
    for (const file of [
        'loader.js', 'version.json', 'emulator.css', 'src/emulator.js', 'src/nipplejs.js',
        'src/shaders.js', 'src/storage.js', 'src/gamepad.js', 'src/GameManager.js',
        'src/socket.io.min.js', 'src/compression.js', 'compression/extract7z.js',
        'compression/extractzip.js', 'compression/libunrar.js', 'compression/libunrar.wasm',
        'localization/zh-CN.json', 'localization/zh.json', 'localization/en.json', 'localization/retroarch.json'
    ]) add(data + file);

    const config = JSON.parse(fs.readFileSync(path.join(ui, 'emulator/config.json'), 'utf8'));
    const cores = new Set(Object.values(config.coreMapping));
    const legacyOnly = [];
    for (const core of cores) {
        if (!/^[a-z0-9_]+$/i.test(core)) throw new Error('无效核心名: ' + core);
        const report = data + 'cores/reports/' + core + '.json';
        add(report);
        const { options = {} } = JSON.parse(fs.readFileSync(path.join(ui, report), 'utf8'));
        const prefix = data + 'cores/' + core + (options.requireThreads ? '-thread' : '');
        add(prefix + '-legacy-wasm.data');
        if (mode === 'lite' && !options.defaultWebGL2) {
            legacyOnly.push(core);
        } else {
            add(prefix + '-wasm.data');
        }
    }
    if (legacyOnly.length) {
        // 在两个入口共用的加载器中限制选项，避免旧 WebGL2 偏好请求已省略的文件。
        const loader = path.join(ui, data, 'loader.js');
        const source = fs.readFileSync(loader, 'utf8');
        const flag = 'config.forceLegacyCores = window.EJS_forceLegacyCores';
        if (!source.includes(flag)) throw new Error('加载器已变更，无法设置精简版兼容模式');
        fs.writeFileSync(loader, source.replace(flag, flag + ' || ' + JSON.stringify(legacyOnly) + '.includes(config.system)'));
    }
    console.log('[FPK] ' + mode + '，核心 ' + cores.size + ' 组，双版本 ' + (cores.size - legacyOnly.length) + ' 组');
}

function build(mode, { unsigned = false, outputDir = root } = {}) {
    const stage = fs.mkdtempSync(path.join(root, '.fpk-stage-'));
    const tempDir = fs.mkdtempSync(path.join(root, '.fpk-tmp-'));
    try {
        prepare(stage, mode);
        const manifest = fs.readFileSync(path.join(stage, 'manifest'), 'utf8');
        const version = manifest.match(/^version=([a-zA-Z0-9._+-]+)$/m)?.[1];
        const platform = manifest.match(/^platform=(x86|arm)$/m)?.[1];
        if (!version || !platform) throw new Error('manifest 的版本或平台无效');
        // 不依赖系统 %TEMP%：部分 Windows 账户/受控环境无法在 AppData\Local\Temp 创建目录。
        execFileSync(path.join(nas, 'fnpack.exe'), unsigned ? ['build', '--nosign'] : ['build'],
            { cwd: stage, stdio: 'inherit', env: { ...process.env, TEMP: tempDir, TMP: tempDir, TMPDIR: tempDir } });
        const pkg = path.join(stage, 'lite.game.fpk');
        const base = 'lite.game_' + version + '-' + platform + (mode === 'lite' ? '-lite' : '') + (unsigned ? '-unsigned' : '');
        let output = path.join(outputDir, base + '.fpk');
        for (let i = 1; fs.existsSync(output); i++) output = path.join(outputDir, base + '-' + i + '.fpk');
        fs.renameSync(pkg, output);
        console.log('[FPK] ' + path.basename(output) + '  ' + size(fs.statSync(output).size));
        return output;
    } finally {
        if (path.dirname(stage) === root && path.basename(stage).startsWith('.fpk-stage-')) {
            fs.rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
        }
        if (path.dirname(tempDir) === root && path.basename(tempDir).startsWith('.fpk-tmp-')) {
            fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3 });
        }
    }
}

if (require.main === module) build(process.argv[2] || 'full');
module.exports = { build };
