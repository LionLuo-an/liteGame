import { Capacitor } from '@capacitor/core';

const STORAGE_KEY = 'litegame_server_config';
export const DEFAULT_PORT = '8666';
export const DEFAULT_HOST = '192.168.1.100';
export const DEFAULT_SERVER_URL = `http://${DEFAULT_HOST}:${DEFAULT_PORT}`;

/**
 * 是否处于 Capacitor 原生 Android / iOS 运行环境
 */
export function isCapacitor() {
  return typeof window !== 'undefined' && Capacitor.isNativePlatform();
}

let cachedConfig = undefined;

/**
 * 将主机地址、端口和 HTTPS 勾选状态拼接为 Server Base URL
 */
export function buildServerUrl(host, port, useHttps = false) {
  if (!host) return '';
  host = String(host).trim();

  // 若用户手打了协议前缀，剥离出来，协议由勾选框决定
  if (host.startsWith('https://')) {
    host = host.substring(8);
  } else if (host.startsWith('http://')) {
    host = host.substring(7);
  }

  // 移除尾部斜杠
  while (host.endsWith('/')) {
    host = host.substring(0, host.length - 1);
  }

  // 兼容用户在地址输入框粘贴了包含冒号端口的字符串 (如 192.168.1.100:9000 或 domain.com:8443)
  const colonIdx = host.lastIndexOf(':');
  if (colonIdx !== -1) {
    const embeddedPort = host.substring(colonIdx + 1);
    if (/^\d+$/.test(embeddedPort)) {
      if (!port || port === DEFAULT_PORT) {
        port = embeddedPort;
      }
      host = host.substring(0, colonIdx);
    }
  }

  if (!host) return '';

  const cleanPort = port !== undefined && port !== null ? String(port).trim() : '';
  const scheme = useHttps ? 'https://' : 'http://';

  if (useHttps) {
    // 勾选 HTTPS：若端口留空或为 443，则省略端口号；若填写了非 443 端口（如 8443），则追加端口
    if (!cleanPort || cleanPort === '443') {
      return `https://${host}`;
    }
    return `https://${host}:${cleanPort}`;
  } else {
    // 未勾选 HTTPS（HTTP）：端口为 80 则省略；若留空则默认使用 8666
    if (cleanPort === '80') {
      return `http://${host}`;
    }
    const finalPort = cleanPort || DEFAULT_PORT;
    return `http://${host}:${finalPort}`;
  }
}

/**
 * 将完整的 serverUrl 拆分为 [host, port, useHttps]
 */
export function parseServerUrl(fullUrl) {
  if (!fullUrl || !String(fullUrl).trim()) {
    return [DEFAULT_HOST, DEFAULT_PORT, false];
  }

  fullUrl = String(fullUrl).trim();
  while (fullUrl.endsWith('/')) {
    fullUrl = fullUrl.substring(0, fullUrl.length - 1);
  }

  const useHttps = fullUrl.startsWith('https://');
  let remaining = fullUrl;
  if (useHttps) {
    remaining = remaining.substring(8);
  } else if (remaining.startsWith('http://')) {
    remaining = remaining.substring(7);
  }

  let host = remaining;
  let port = '';

  const colonIdx = remaining.lastIndexOf(':');
  if (colonIdx !== -1) {
    const possiblePort = remaining.substring(colonIdx + 1);
    if (/^\d+$/.test(possiblePort)) {
      port = possiblePort;
      host = remaining.substring(0, colonIdx);
    }
  }

  if (!port) {
    port = useHttps ? '' : DEFAULT_PORT;
  }

  return [host, port, useHttps];
}

/**
 * 读取本地持久化服务器配置
 */
export function getServerConfig() {
  if (!isCapacitor()) return null;
  if (cachedConfig) return cachedConfig;

  try {
    const stored = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('server_config');
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed && parsed.serverUrl) {
        cachedConfig = parsed;
        return cachedConfig;
      }
    }
  } catch (e) {
    console.warn('[ServerConfig] 解析本地存储失败:', e);
  }

  return null;
}

/**
 * 设置并保存服务器配置
 */
export function setServerConfig(config) {
  if (!isCapacitor()) return;

  if (!config) {
    cachedConfig = null;
    localStorage.removeItem(STORAGE_KEY);
    return;
  }

  let finalUrl = config.serverUrl;
  let host = config.host;
  let port = config.port;
  let useHttps = config.useHttps !== undefined ? !!config.useHttps : (finalUrl ? finalUrl.startsWith('https://') : false);

  if (!finalUrl && host) {
    finalUrl = buildServerUrl(host, port, useHttps);
  } else if (finalUrl && (!host || port === undefined)) {
    const parts = parseServerUrl(finalUrl);
    host = parts[0];
    port = parts[1];
    useHttps = parts[2];
  }

  finalUrl = (finalUrl || '').replace(/\/+$/, '');

  const payload = {
    host: host || DEFAULT_HOST,
    port: port !== undefined ? port : DEFAULT_PORT,
    useHttps,
    serverUrl: finalUrl
  };

  cachedConfig = payload;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
}

/**
 * 检查当前原生端是否已配置好可用的服务器连接
 */
export function hasServerConfig() {
  if (!isCapacitor()) return false;
  const config = getServerConfig();
  return !!(config && config.serverUrl);
}

/**
 * 获取完整的服务器根地址（如 http://192.168.1.100:8666）
 */
export function getServerUrl() {
  const config = getServerConfig();
  return config?.serverUrl || '';
}

/**
 * 获取当前运行环境的有效服务端 Origin
 * Web 端：直接使用 window.location.origin
 * Capacitor 原生端：优先使用配置的真实服务器地址
 */
export function getBaseOrigin() {
  if (isCapacitor()) {
    const sUrl = getServerUrl();
    if (sUrl) return sUrl.replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined' && window.location && window.location.origin) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return '';
}

/**
 * 将相对路径或媒体资源补全为完整目标 URL（带 Token 鉴权）
 */
export function buildFullUrl(url) {
  if (!url || typeof url !== 'string') return url || '';
  if (url.startsWith('data:') || url.startsWith('blob:')) return url;

  let finalUrl = url;

  // 1. 在 Capacitor 原生环境下为相对路径补全真实服务端地址
  if (isCapacitor()) {
    const origin = getBaseOrigin();
    if (origin) {
      if (!url.startsWith('http://') && !url.startsWith('https://') && !url.startsWith('capacitor://')) {
        const normalizedPath = url.startsWith('/') ? url : `/${url}`;
        finalUrl = origin + normalizedPath;
      } else if (
        url.startsWith('http://localhost/') ||
        url.startsWith('https://localhost/') ||
        url.startsWith('capacitor://localhost/') ||
        /^https?:\/\/localhost(:\d+)?\//i.test(url)
      ) {
        finalUrl = url.replace(/^(http|https|capacitor):\/\/localhost(:\d+)?\//i, origin + '/');
      }
    }
  }

  // 2. 媒体、封面与游戏资源统一防 401 破图注入 Token
  let token = null;
  if (typeof localStorage !== 'undefined') {
    token = localStorage.getItem('litegame_token') || localStorage.getItem('token');
  }

  if (token) {
    const lowerUrl = finalUrl.toLowerCase();
    const isProtectedResource =
      lowerUrl.includes('/cover') ||
      lowerUrl.includes('/covers') ||
      lowerUrl.includes('/games_data') ||
      lowerUrl.includes('/play/') ||
      lowerUrl.includes('/emulator/') ||
      lowerUrl.includes('/api/stream') ||
      lowerUrl.includes('/upload') ||
      lowerUrl.includes('/avatar');

    if (isProtectedResource && !lowerUrl.includes('token=') && !lowerUrl.includes('/api/public/')) {
      finalUrl += finalUrl.includes('?') ? `&token=${encodeURIComponent(token)}` : `?token=${encodeURIComponent(token)}`;
    }
  }

  return finalUrl;
}

/**
 * 构造合法的 WebSocket 连接 URL
 * Web 端：自动使用 location.host
 * Capacitor 原生端：使用配置的远程服务器地址 (将 http/https 转换为 ws/wss)
 */
export function buildWsUrl(path) {
  const cleanPath = (path || '').startsWith('/') ? path : `/${path}`;
  let token = '';
  if (typeof localStorage !== 'undefined') {
    token = localStorage.getItem('litegame_token') || localStorage.getItem('token') || '';
  }
  const tokenQuery = token ? `?token=${encodeURIComponent(token)}` : '';

  if (isCapacitor()) {
    const sUrl = getServerUrl();
    if (sUrl) {
      let wsOrigin = sUrl.replace(/\/+$/, '');
      if (wsOrigin.startsWith('https://')) {
        wsOrigin = 'wss://' + wsOrigin.substring(8);
      } else if (wsOrigin.startsWith('http://')) {
        wsOrigin = 'ws://' + wsOrigin.substring(7);
      }
      return `${wsOrigin}${cleanPath}${tokenQuery}`;
    }
  }

  // Web 端或原生端保底逻辑
  const protocol = typeof window !== 'undefined' && window.location && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = typeof window !== 'undefined' && window.location && window.location.host ? window.location.host : 'localhost:8666';
  return `${protocol}//${host}${cleanPath}${tokenQuery}`;
}

/**
 * 验证服务器连通性（探测 /api/public/settings）
 */
export function verifyServerConnection(targetUrl) {
  const originalFetch = window.__originalFetch || fetch;
  const cleanUrl = (targetUrl || '').replace(/\/+$/, '');
  return originalFetch(`${cleanUrl}/api/public/settings`, {
    method: 'GET',
    credentials: 'omit',
    headers: { 'Accept': 'application/json' }
  });
}

// =========================================================================
// 🌟 核心引擎：全局无侵入透明拦截 window.fetch 与 XMLHttpRequest
// 1. 在 Capacitor 原生环境下，自动将相对路径 /api/... 代理至远程服务器
// 2. 原生端强制设置 credentials: 'omit'，避免跨域 Cookie 安全挂起与 CORS 冲突
// 3. 自动注入 Authorization 标头与 Token，现有代码完全零侵入无需改造
// =========================================================================
if (typeof window !== 'undefined') {
  if (!window.__originalFetch) {
    window.__originalFetch = window.fetch;
    window.fetch = function (input, init) {
      let finalInput = input;
      let urlStr = '';

      const isLocalhostOrRelative = (u) =>
        typeof u === 'string' &&
        (u.startsWith('/') ||
          u.startsWith('http://localhost/') ||
          u.startsWith('https://localhost/') ||
          u.startsWith('capacitor://localhost/') ||
          /^https?:\/\/localhost(:\d+)?\//i.test(u));

      if (typeof input === 'string') {
        urlStr = input;
        if (isCapacitor() && isLocalhostOrRelative(input)) {
          finalInput = buildFullUrl(input);
          urlStr = finalInput;
        }
      } else if (input && typeof input === 'object' && typeof input.url === 'string') {
        urlStr = input.url;
        if (isCapacitor() && isLocalhostOrRelative(input.url)) {
          const newUrl = buildFullUrl(input.url);
          finalInput = new Request(newUrl, input);
          urlStr = newUrl;
        }
      }

      // 如果是 API 请求，统一补充 credentials 与 Authorization
      const isApiCall = urlStr.includes('/api/');
      if (isApiCall) {
        init = init ? { ...init } : {};

        // 🌟 核心：Capacitor 原生跨域强制设置为 'omit'，避免触发浏览器对跨域带 cookie 的安全限制或挂起
        if (isCapacitor()) {
          init.credentials = 'omit';
        } else if (!init.credentials) {
          init.credentials = 'include';
        }

        // 统一注入 Bearer Token
        let token = null;
        if (typeof localStorage !== 'undefined') {
          token = localStorage.getItem('litegame_token') || localStorage.getItem('token');
        }

        if (token) {
          if (!init.headers) {
            init.headers = {};
          }

          if (init.headers instanceof Headers) {
            if (!init.headers.has('Authorization')) {
              init.headers.set('Authorization', `Bearer ${token}`);
            }
          } else if (Array.isArray(init.headers)) {
            const hasAuth = init.headers.some(([k]) => k.toLowerCase() === 'authorization');
            if (!hasAuth) {
              init.headers.push(['Authorization', `Bearer ${token}`]);
            }
          } else if (typeof init.headers === 'object') {
            const keys = Object.keys(init.headers);
            const hasAuth = keys.some((k) => k.toLowerCase() === 'authorization');
            if (!hasAuth) {
              init.headers['Authorization'] = `Bearer ${token}`;
            }
          }
        }
      }

      return window.__originalFetch.call(this, finalInput, init);
    };
  }

  // 🌟 拦截 XMLHttpRequest（用于 GamesManager 等处的大文件/ROM 分片上传进度）
  if (window.XMLHttpRequest && !window.__originalXhrOpen) {
    window.__originalXhrOpen = window.XMLHttpRequest.prototype.open;
    window.XMLHttpRequest.prototype.open = function (method, url, async, user, password) {
      let finalUrl = url;
      if (isCapacitor() && typeof url === 'string') {
        const isLocalhostOrRelative =
          url.startsWith('/') ||
          url.startsWith('http://localhost/') ||
          url.startsWith('https://localhost/') ||
          url.startsWith('capacitor://localhost/') ||
          /^https?:\/\/localhost(:\d+)?\//i.test(url);

        if (isLocalhostOrRelative) {
          finalUrl = buildFullUrl(url);
        }
      }
      return window.__originalXhrOpen.call(this, method, finalUrl, async === undefined ? true : async, user, password);
    };
  }
}

export default {
  isCapacitor,
  hasServerConfig,
  getServerUrl,
  getBaseOrigin,
  getServerConfig,
  setServerConfig,
  buildServerUrl,
  parseServerUrl,
  buildFullUrl,
  buildWsUrl,
  verifyServerConnection,
  DEFAULT_PORT,
  DEFAULT_HOST,
  DEFAULT_SERVER_URL
};
