const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { build } = require('./fpk');

const root = path.resolve(__dirname, '..');
const data = 'ui/emulator/core/emulatorjs/data/';
const tar = (args, input) => execFileSync('tar.exe', args, { input, maxBuffer: 160 * 1024 * 1024 });

for (const mode of ['full', 'lite']) {
    test('检查 ' + mode + ' FPK 的文件及模拟器加载配置', async t => {
        const outputDir = fs.mkdtempSync(path.join(root, '.fpk-stage-test-'));
        t.after(() => {
            if (path.dirname(outputDir) === root && path.basename(outputDir).startsWith('.fpk-stage-test-')) {
                fs.rmSync(outputDir, { recursive: true, force: true, maxRetries: 3 });
            }
        });
        const file = build(mode, { unsigned: true, outputDir });
        const outer = tar(['-tf', file]).toString().split(/\r?\n/);
        for (const name of ['manifest', 'cmd/main', 'config/privilege', 'wizard/install', 'wizard/uninstall']) {
            assert.ok(outer.includes(name), name);
        }
        const app = tar(['-xOf', file, 'app.tgz']);
        const read = name => tar(['-xOf', '-', name], app).toString();
        const files = new Set(tar(['-tf', '-'], app).toString().split(/\r?\n/));
        for (const name of ['server/server', 'ui/config', 'ui/images/icon_64.png', 'ui/images/icon_256.png',
            'ui/index.html', 'ui/h5-bridge.html', 'ui/emulator/ruffle.html', data + 'localization/zh-CN.json']) {
            assert.ok(files.has(name), name);
        }
        for (const dir of ['assets', 'emulator/ruffle']) {
            for (const name of fs.readdirSync(path.join(root, 'frontend/dist', dir))) {
                if (/\.(js|css|wasm)$/.test(name)) assert.ok(files.has('ui/' + dir + '/' + name), name);
            }
        }
        for (const name of files) {
            assert.doesNotMatch(name, /node_modules|test_runner|\.npmignore|package\.json|emulator\.min\.|\.bak$|\.(md|map|log|db|fpk)$/i);
        }

        const cores = new Set(Object.values(JSON.parse(read('ui/emulator/config.json')).coreMapping));
        const loader = new vm.Script(read(data + 'loader.js'));
        const dual = ['melonds', 'mupen64plus_next', 'pcsx_rearmed'];
        assert.equal(cores.size, 25);
        assert.equal([...files].filter(n => n.endsWith('-wasm.data')).length, mode === 'full' ? 50 : 28);
        for (const core of cores) {
            const legacyOnly = mode === 'lite' && !dual.includes(core);
            const prefix = data + 'cores/' + core + (core === 'dosbox_pure' ? '-thread' : '');
            assert.ok(files.has(data + 'cores/reports/' + core + '.json'), core);
            assert.ok(files.has(prefix + '-legacy-wasm.data'), core);
            assert.equal(files.has(prefix + '-wasm.data'), !legacyOnly, core);

            // 执行包里的加载器，验证它传给 EmulatorJS 的配置及实际请求的脚本和样式。
            const window = { EJS_core: core, EJS_pathtodata: data, EJS_disableAutoLang: false };
            const document = {
                createElement: () => ({}),
                head: { appendChild(el) {
                    const url = el.src || el.href;
                    assert.ok(files.has(url), url);
                    el.onload();
                } }
            };
            await loader.runInNewContext({
                window, document, EJS_DEBUG_XX: true, EJS_player: '#player',
                EmulatorJS: class { constructor(player, config) { this.config = config; } }
            });
            assert.equal(window.EJS_emulator.config.forceLegacyCores === true, legacyOnly, core);
        }
    });
}
