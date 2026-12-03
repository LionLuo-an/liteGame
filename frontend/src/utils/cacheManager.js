/**
 * LiteGame 细粒度缓存管理引擎
 * 负责扫描、统计及定向清理各类本地临时缓存
 * 🛡️ 核心准则：绝对不触碰游戏存档（LiteGameSavesDB、EmulatorJS-states、litegame_save_*、litegame_flash_vpad_*）
 */
import { registerPlugin } from '@capacitor/core';

export const CACHE_CATEGORIES = [
  {
    id: 'basic',
    name: '基础配置与列表缓存',
    desc: '游戏列表、分类信息与临时聊天记录',
    tag: '推荐清理',
    tagColor: 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20',
    defaultChecked: true,
    recommend: true,
  },
  {
    id: 'orphanRoms',
    name: '无关联/孤立游戏数据',
    desc: '已删除或下架游戏的残留 ROM 与历史记录',
    tag: '释放空间',
    tagColor: 'text-blue-500 bg-blue-500/10 border-blue-500/20',
    defaultChecked: true,
    recommend: true,
  },
  {
    id: 'covers',
    name: '封面与网页静态资源',
    desc: '已缓存的封面图片与离线静态网页资源',
    tag: '可安全清理',
    tagColor: 'text-indigo-500 bg-indigo-500/10 border-indigo-500/20',
    defaultChecked: true,
    recommend: true,
  },
  {
    id: 'cores',
    name: '模拟器内核引擎',
    desc: '各机种运行引擎 (WASM文件)，清理后启动游戏需重下',
    tag: '建议保留',
    tagColor: 'text-amber-500 bg-amber-500/10 border-amber-500/20',
    defaultChecked: false,
    recommend: false,
  },
  {
    id: 'activeRoms',
    name: '已关联的游戏 ROM 数据',
    desc: '现有游戏的本地已下载 ROM，清理后下次游玩需重新下载',
    tag: '建议保留',
    tagColor: 'text-amber-500 bg-amber-500/10 border-amber-500/20',
    defaultChecked: false,
    recommend: false,
  },
  {
    id: 'h5Data',
    name: 'H5 游戏本地临时数据',
    desc: 'H5 游戏的非存档本地临时资源与缓存',
    tag: '谨慎清理',
    tagColor: 'text-gray-500 bg-gray-500/10 border-gray-500/20',
    defaultChecked: false,
    recommend: false,
  }
];

export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function openIDB(dbName) {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(dbName);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch (e) {
      resolve(null);
    }
  });
}

function getEntryByteLength(val) {
  if (!val) return 0;
  if (val.data) {
    if (typeof val.data.byteLength === 'number') return val.data.byteLength;
    if (typeof val.data.length === 'number') return val.data.length;
    if (typeof val.data === 'string') return new Blob([val.data]).size;
  }
  if (typeof val.byteLength === 'number') return val.byteLength;
  if (typeof val.length === 'number') return val.length;
  if (typeof val === 'string') return new Blob([val]).size;
  return 0;
}

export function isRomActive(romKey, activeGames = []) {
  if (!activeGames || activeGames.length === 0) return true; // 安全起见：若无游戏库数据则默认当做活跃，避免误判

  const cleanKey = String(romKey || '').split('?')[0];
  const filename = cleanKey.split('/').pop();
  const rawBaseName = filename.replace(/\.[^/.]+$/, '').trim();
  const normBaseName = rawBaseName.replace(/[^\w\u4e00-\u9fa5]/g, '').toLowerCase();
  const lowerFilename = filename.toLowerCase();

  for (const game of activeGames) {
    // 1. 检查各游戏的最近 ROM 记录
    try {
      const recentList = JSON.parse(localStorage.getItem(`litegame_recent_roms_${game.id}`) || '[]');
      if (Array.isArray(recentList)) {
        if (recentList.some(r => String(r).toLowerCase() === lowerFilename || String(r).toLowerCase() === rawBaseName.toLowerCase())) {
          return true;
        }
      }
    } catch (e) { }

    // 2. 检查与游戏名称匹配
    const gameName = String(game.name || '').trim();
    const normGameName = gameName.replace(/[^\w\u4e00-\u9fa5]/g, '').toLowerCase();
    if (normGameName && normBaseName) {
      if (normBaseName.includes(normGameName) || normGameName.includes(normBaseName)) {
        return true;
      }
    }

    // 3. 检查与游戏 rom_path 匹配
    if (game.rom_path) {
      const gameRomFilename = String(game.rom_path).split('/').pop().toLowerCase();
      const gameRomBase = gameRomFilename.replace(/\.[^/.]+$/, '').trim();
      if (gameRomFilename === lowerFilename || (gameRomBase && gameRomBase === rawBaseName.toLowerCase())) {
        return true;
      }
    }
  }

  return false;
}

/**
 * 完整扫描各项缓存的当前占用空间
 */
export async function scanAllCaches(activeGames = []) {
  const result = {
    basic: { size: 0, count: 0 },
    orphanRoms: { size: 0, count: 0 },
    covers: { size: 0, count: 0 },
    cores: { size: 0, count: 0 },
    activeRoms: { size: 0, count: 0 },
    h5Data: { size: 0, count: 0 }
  };

  // 1. 扫描基础配置与列表缓存
  const BASIC_KEYS = [
    'litegame_cache_games_list',
    'litegame_cache_games_stats',
    'litegame_cache_categories_list',
    'litegame_cache_categories_stats',
    'cache_chat_history'
  ];
  BASIC_KEYS.forEach(key => {
    const item = localStorage.getItem(key);
    if (item) {
      result.basic.size += new Blob([item]).size;
      result.basic.count++;
    }
  });

  // 2. 扫描 CacheStorage (封面与 Web 资源)
  if ('caches' in window) {
    try {
      const cacheNames = await caches.keys();
      for (const name of cacheNames) {
        const cache = await caches.open(name);
        const requests = await cache.keys();
        result.covers.count += requests.length;
        for (const req of requests) {
          const res = await cache.match(req);
          if (res) {
            const blob = await res.clone().blob().catch(() => null);
            if (blob) result.covers.size += blob.size;
          }
        }
      }
    } catch (e) { }
  }

  // 3. 扫描 IndexedDB: EmulatorJS-roms (区分关联 ROM vs 孤立 ROM)
  try {
    const romDB = await openIDB('EmulatorJS-roms');
    if (romDB && romDB.objectStoreNames.contains('rom')) {
      await new Promise((resolve) => {
        const tx = romDB.transaction('rom', 'readonly');
        const store = tx.objectStore('rom');
        const reqKeys = store.getAllKeys();
        const reqVals = store.getAll ? store.getAll() : null;

        tx.oncomplete = () => {
          const keys = reqKeys.result || [];
          const vals = reqVals ? (reqVals.result || []) : [];
          for (let i = 0; i < keys.length; i++) {
            const key = keys[i];
            if (key === '?EJS_KEYS!') continue;
            const size = getEntryByteLength(vals[i]);
            const active = isRomActive(key, activeGames);
            if (active) {
              result.activeRoms.size += size;
              result.activeRoms.count++;
            } else {
              result.orphanRoms.size += size;
              result.orphanRoms.count++;
            }
          }
          resolve();
        };
        tx.onerror = () => resolve();
      });
      romDB.close();
    }
  } catch (e) { }

  // 补充孤立的 recent_roms 统计
  const activeIds = new Set(activeGames.map(g => String(g.id)));
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith('litegame_recent_roms_')) {
      const gId = k.replace('litegame_recent_roms_', '');
      if (!activeIds.has(gId)) {
        const val = localStorage.getItem(k);
        if (val) {
          result.orphanRoms.size += new Blob([val]).size;
          result.orphanRoms.count++;
        }
      }
    }
  }

  // 4. 扫描 IndexedDB: EmulatorJS-core & bios
  try {
    const coreDB = await openIDB('EmulatorJS-core');
    if (coreDB && coreDB.objectStoreNames.contains('core')) {
      await new Promise((resolve) => {
        const tx = coreDB.transaction('core', 'readonly');
        const store = tx.objectStore('core');
        const reqVals = store.getAll ? store.getAll() : null;
        tx.oncomplete = () => {
          const vals = reqVals ? (reqVals.result || []) : [];
          for (const val of vals) {
            result.cores.size += getEntryByteLength(val);
            result.cores.count++;
          }
          resolve();
        };
        tx.onerror = () => resolve();
      });
      coreDB.close();
    }
  } catch (e) { }

  try {
    const biosDB = await openIDB('EmulatorJS-bios');
    if (biosDB && biosDB.objectStoreNames.contains('bios')) {
      await new Promise((resolve) => {
        const tx = biosDB.transaction('bios', 'readonly');
        const store = tx.objectStore('bios');
        const reqVals = store.getAll ? store.getAll() : null;
        tx.oncomplete = () => {
          const vals = reqVals ? (reqVals.result || []) : [];
          for (const val of vals) {
            result.cores.size += getEntryByteLength(val);
            result.cores.count++;
          }
          resolve();
        };
        tx.onerror = () => resolve();
      });
      biosDB.close();
    }
  } catch (e) { }

  // 5. 扫描 H5 临时数据
  const PROTECTED_KEYS = [
    'litegame_user', 'litegame_token', 'litegame_app_theme', 'litegame_saved_username',
    'litegame_server_config', 'litegame_last_server_url', 'litegallery_', 'litegame_recent_games_list',
    'litegame_cache_games_list', 'litegame_cache_categories_list', 'litegame_cache_games_stats', 'litegame_cache_categories_stats',
    'cache_chat_history'
  ];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k) continue;
    if (k.startsWith('litegame_save_') || k.startsWith('litegame_flash_vpad_')) continue;
    if (PROTECTED_KEYS.some(p => k.startsWith(p))) continue;
    if (k.startsWith('h5_temp_') || k.includes('_cache') || k.includes('temp_')) {
      const val = localStorage.getItem(k);
      if (val) {
        result.h5Data.size += new Blob([val]).size;
        result.h5Data.count++;
      }
    }
  }

  return result;
}

/**
 * 执行选择性清理
 */
export async function cleanSelectedCaches({
  selectedCategoryIds = [],
  activeGames = [],
  isCapacitor = false
}) {
  const selectedSet = new Set(selectedCategoryIds);

  // 1. 基础配置与列表缓存
  if (selectedSet.has('basic')) {
    const BASIC_KEYS = [
      'litegame_cache_games_list',
      'litegame_cache_games_stats',
      'litegame_cache_categories_list',
      'litegame_cache_categories_stats',
      'cache_chat_history'
    ];
    BASIC_KEYS.forEach(k => localStorage.removeItem(k));
    sessionStorage.removeItem('cache_chat_history');
  }

  // 2. 封面与静态资源
  if (selectedSet.has('covers')) {
    if ('caches' in window) {
      try {
        const names = await caches.keys();
        await Promise.all(names.map(n => caches.delete(n)));
      } catch (e) {
        console.warn('CacheStorage delete failed:', e);
      }
    }
    if (isCapacitor) {
      try {
        const FullScreen = registerPlugin('FullScreen');
        if (typeof FullScreen.clearCache === 'function') {
          await FullScreen.clearCache();
        }
      } catch (e) {
        console.warn('Native clearCache call failed:', e);
      }
    }
  }

  // 3. 模拟器内核
  if (selectedSet.has('cores')) {
    try {
      indexedDB.deleteDatabase('EmulatorJS-core');
      indexedDB.deleteDatabase('EmulatorJS-bios');
    } catch (e) {
      console.warn('Delete EmulatorJS-core failed:', e);
    }
  }

  // 4. ROMs (activeRoms vs orphanRoms)
  const cleanActiveRoms = selectedSet.has('activeRoms');
  const cleanOrphanRoms = selectedSet.has('orphanRoms');

  if (cleanActiveRoms && cleanOrphanRoms) {
    try {
      indexedDB.deleteDatabase('EmulatorJS-roms');
    } catch (e) { }
    cleanOrphanRecentRoms(activeGames);
  } else if (cleanActiveRoms || cleanOrphanRoms) {
    await selectivelyDeleteRoms({
      targetType: cleanActiveRoms ? 'active' : 'orphan',
      activeGames
    });
    if (cleanOrphanRoms) {
      cleanOrphanRecentRoms(activeGames);
    }
  }

  // 5. H5 临时数据
  if (selectedSet.has('h5Data')) {
    cleanH5TempData();
  }
}

async function selectivelyDeleteRoms({ targetType, activeGames }) {
  try {
    const db = await openIDB('EmulatorJS-roms');
    if (!db || !db.objectStoreNames.contains('rom')) {
      if (db) db.close();
      return;
    }
    const tx = db.transaction('rom', 'readwrite');
    const store = tx.objectStore('rom');
    const allKeys = await new Promise((res) => {
      const req = store.getAllKeys();
      req.onsuccess = () => res(req.result || []);
      req.onerror = () => res([]);
    });

    const deletedKeys = [];
    for (const key of allKeys) {
      if (key === '?EJS_KEYS!') continue;
      const active = isRomActive(key, activeGames);
      if ((targetType === 'active' && active) || (targetType === 'orphan' && !active)) {
        store.delete(key);
        deletedKeys.push(key);
      }
    }

    const ejsKeysReq = store.get('?EJS_KEYS!');
    ejsKeysReq.onsuccess = () => {
      let ejsKeys = ejsKeysReq.result;
      if (Array.isArray(ejsKeys)) {
        ejsKeys = ejsKeys.filter(k => !deletedKeys.includes(k));
        store.put(ejsKeys, '?EJS_KEYS!');
      }
    };

    await new Promise((res) => {
      tx.oncomplete = () => res();
      tx.onerror = () => res();
      tx.onabort = () => res();
    });
    db.close();
  } catch (e) {
    console.warn('selectivelyDeleteRoms failed:', e);
  }
}

function cleanOrphanRecentRoms(activeGames = []) {
  const activeIds = new Set(activeGames.map(g => String(g.id)));
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (k && k.startsWith('litegame_recent_roms_')) {
      const gameId = k.replace('litegame_recent_roms_', '');
      if (!activeIds.has(gameId)) {
        localStorage.removeItem(k);
      }
    }
  }
}

function cleanH5TempData() {
  const PROTECTED_PREFIXES = [
    'litegame_user', 'litegame_token', 'litegame_app_theme', 'litegame_saved_username',
    'litegame_server_config', 'litegame_last_server_url', 'litegame_save_', 'litegame_flash_vpad_',
    'litegallery_', 'litegame_recent_games_list', 'litegame_cache_'
  ];
  const initialKeys = window.__initialLocalStorageKeys || [];

  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (!k) continue;
    if (initialKeys.includes(k)) continue;
    if (PROTECTED_PREFIXES.some(p => k.startsWith(p))) continue;
    if (k.startsWith('h5_temp_') || k.includes('_cache') || k.includes('temp_')) {
      localStorage.removeItem(k);
    }
  }
}
