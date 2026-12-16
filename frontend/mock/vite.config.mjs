import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Separate from vite.config.js on purpose. No proxy to the Go server.
export default defineConfig({
  define: { __BUILD_TIMESTAMP__: Date.now() },
  server: { host: '127.0.0.1', port: 5178, open: '/mock/preview.html' },
  plugins: [react(), {
    name: 'litegame-preview',
    apply: 'serve',
    transformIndexHtml: {
      enforce: 'pre',
      transform(html, ctx) {
        if (ctx.path === '/mock/preview.html') return html;
        return html.replace('<head>', '<head><script type="module" src="/mock/client.js"></script>');
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url.split('?')[0];
        if (path.startsWith('/api/')) {
          res.writeHead(404, {'Content-Type':'application/json'});
          return res.end(JSON.stringify({error:'样式预览不连接真实接口'}));
        }
        if (!path.startsWith('/play/') && path !== '/emulator/emulatorjs.html') return next();
        res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
        res.end(`<!doctype html><style>
          body{display:grid;place-content:center;height:100vh;margin:0;font:16px system-ui;color:white;text-align:center;background:radial-gradient(ellipse at top,#3b2d68,#101321)}
          small{color:#a78bfa;letter-spacing:2px}
        </style><small>MOCK · 本地预览</small><h2>游戏窗口</h2>这里仅展示布局，不加载 ROM
        <script>
          parent.postMessage({type:'GAME_STARTED'},'*');
          parent.postMessage({type:'NETPLAY_STATE',status:'connected',players:[{name:'星野',slot:1,isMe:true},{name:'小满',slot:2}]},'*');
        </script>`);
      });
    }
  }]
});

