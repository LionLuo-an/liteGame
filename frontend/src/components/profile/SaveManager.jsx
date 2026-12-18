import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Loader2, Upload, Plus, Save, RotateCcw, Download, Edit, Trash2, AlertCircle } from 'lucide-react';
import CustomModal from './CustomModal';
import { SaveDB } from './SaveDB';
import { showToast } from '../Toast';

const SaveManager = ({ isDark, fetchWithAuth }) => {
  const createEmptyModal = () => ({
    isOpen: false,
    type: '',
    backupId: null,
    inputValue: '',
    title: '',
    message: '',
    confirmText: '确定',
    confirmColor: 'bg-blue-600',
    dangerAction: '',
    payload: null
  });

  const [activeTab, setActiveTab] = useState('backups'); // 'backups' | 'games' | 'orphans'
  const [backups, setBackups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(createEmptyModal);
  const [exportingIds, setExportingIds] = useState([]);
  const [exportProgress, setExportProgress] = useState({});
  const [isImporting, setIsImporting] = useState(false);
  const importInputRef = useRef(null);

  // 所有游戏存档 tab 逻辑
  const [games, setGames] = useState([]);
  const [selectedGameType, setSelectedGameType] = useState('all');
  const [gameSaveSizes, setGameSaveSizes] = useState({});
  const [emulatorSubSaves, setEmulatorSubSaves] = useState({}); // { [gameId]: [ { saveKey, romName, size }, ... ] }
  const [h5CollectionSaveSize, setH5CollectionSaveSize] = useState(0);
  const [h5CloudSavesByGame, setH5CloudSavesByGame] = useState({});
  const [residualSaves, setResidualSaves] = useState([]);
  const [importingGameId, setImportingGameId] = useState(null);
  const [targetGameForImport, setTargetGameForImport] = useState(null);
  const [importTargetSaveKey, setImportTargetSaveKey] = useState(null);
  const [isImportingH5Collection, setIsImportingH5Collection] = useState(false);
  const singleGameImportRef = useRef(null);
  const h5CollectionImportRef = useRef(null);

  const formatSize = (bytes) => {
    if (!bytes || bytes === 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const uint8ToBase64 = (bytes) => {
    try {
      if (!bytes || typeof bytes.length !== 'number') return null;
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        const chunk = bytes.subarray(i, i + chunkSize);
        binary += String.fromCharCode(...chunk);
      }
      return btoa(binary);
    } catch (e) {
      return null;
    }
  };

  const normalizeSaveBytes = (value) => {
    if (!value) return null;
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    return null;
  };

  const closeModal = useCallback(() => {
    setModal(createEmptyModal());
  }, []);

  const openDangerModal = useCallback((config) => {
    setModal({
      ...createEmptyModal(),
      isOpen: true,
      type: 'danger_action',
      title: config.title,
      message: config.message,
      confirmText: config.confirmText || '确认',
      confirmColor: config.confirmColor || 'bg-red-500',
      dangerAction: config.dangerAction,
      payload: config.payload ?? null
    });
  }, []);

  const clearRestorableLocalState = useCallback(async () => {
    const initialKeys = window.__initialLocalStorageKeys || [];
    const ignoreKeys = ['litegame_app_theme', 'litegame_saved_username', 'litegame_user', 'litegame_token'];
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && !ignoreKeys.includes(key)) {
        if (key.startsWith('litegame_') || (!initialKeys.includes(key) && !key.startsWith('litegallery_'))) {
          keysToRemove.push(key);
        }
      }
    }
    keysToRemove.forEach(k => localStorage.removeItem(k));

    const dbKeys = await SaveDB.getAllKeys();
    const dbKeysToRemove = dbKeys.filter(key => {
      if (typeof key !== 'string') return false;
      if (ignoreKeys.includes(key)) return false;
      if (key.startsWith('litegallery_')) return false;
      return key.startsWith('litegame_') || !initialKeys.includes(key);
    });

    if (dbKeysToRemove.length > 0) {
      await SaveDB.batchDelete(dbKeysToRemove);
    }
  }, []);

  // 云存档同步触发函数
  const syncCloudSave = useCallback(async () => {
    const payload = {};
    const ignoreKeys = [
      'litegame_app_theme', 'litegame_saved_username', 'litegame_user', 'litegame_token',
      'litegame_cache_games_list', 'litegame_cache_categories_list', 'litegame_cache_games_stats', 'litegame_cache_categories_stats',
      'litegame_recent_games_list', 'litegame_h5_key_map', 'user', 'token', 'app_theme', 'saved_username',
      'cache_games_list', 'cache_categories_list', 'cache_games_stats', 'cache_categories_stats', 'recent_games_list'
    ];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && !k.startsWith('litegallery_') && !k.startsWith('__lg_g') && !ignoreKeys.includes(k)) {
        payload[k] = localStorage.getItem(k);
      }
    }

    const idbEntries = await SaveDB.getAllEntries();
    for (const [key, dbValue] of idbEntries) {
      if (!(typeof key === 'string') || key.startsWith('litegallery_') || key.startsWith('__lg_g') || key.startsWith('__litegame_h5_sync_meta_') || ignoreKeys.includes(key)) continue;

      if (key.startsWith('litegame_save_')) {
        const bytes = normalizeSaveBytes(dbValue);
        if (bytes && typeof bytes.length === 'number' && bytes.length > 0) {
          const encoded = uint8ToBase64(bytes);
          if (encoded) payload[key] = encoded;
        }
      } else if (!(key in payload) && typeof dbValue === 'string') {
        payload[key] = dbValue;
      }
    }

    try {
      const res = await fetchWithAuth("/api/user/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        console.log("⬆️ 存档变动已同步至云端");
      }
    } catch (e) {
      console.error("Cloud sync error:", e);
    }
  }, [fetchWithAuth]);

  // 拉取所有游戏并计算各个模拟器子游戏 ROM 存档与 H5 游戏合集大小
  const fetchGamesAndCalculateSaves = useCallback(async () => {
    try {
      // 优先从本地缓存提取游戏列表，秒级响应，杜绝网络通道再次被堵死
      let gamesData = [];
      try {
        const cached = localStorage.getItem('litegame_cache_games_list');
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed) && parsed.length > 0) {
            gamesData = parsed;
            setGames(gamesData);
          }
        }
      } catch (e) {}

      // 如果本地没有缓存，才阻断等待网络拉取；若已有缓存，则在后台静默异步刷新
      const fetchGamesPromise = fetchWithAuth(`/api/games?_t=${Date.now()}`)
        .then(async (res) => {
          if (res.ok) {
            const fresh = await res.json();
            if (Array.isArray(fresh) && fresh.length > 0) {
              setGames(fresh);
              return fresh;
            }
          }
          return gamesData;
        })
        .catch(() => gamesData);

      if (gamesData.length === 0) {
        gamesData = await fetchGamesPromise;
      }

      let localH5KeyMap = {};
      try { localH5KeyMap = JSON.parse(localStorage.getItem('litegame_h5_key_map') || '{}'); } catch (e) {}

      let h5CloudSaves = {};
      try {
        const cloudRes = await fetchWithAuth(`/api/user/game-saves?_t=${Date.now()}`);
        if (cloudRes.ok) {
          const rows = await cloudRes.json();
          for (const row of Array.isArray(rows) ? rows : []) {
            h5CloudSaves[String(row.game_id)] = row;
          }
        }
      } catch (e) {}
      setH5CloudSavesByGame(h5CloudSaves);

      // 系统内部键黑名单（配置与缓存）
      const ignoreKeys = [
        'litegame_app_theme', 'litegame_saved_username', 'litegame_user', 'litegame_token',
        'litegame_cache_games_list', 'litegame_cache_categories_list', 'litegame_cache_games_stats', 'litegame_cache_categories_stats',
        'litegame_recent_games_list', 'litegame_h5_key_map', 'user', 'token', 'app_theme', 'saved_username',
        'cache_games_list', 'cache_categories_list', 'cache_games_stats', 'cache_categories_stats', 'recent_games_list'
      ];

      // 获取本地 localStorage 与 SaveDB 中所有的非系统 Key
      const localKeys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && !k.startsWith('litegallery_') && !k.startsWith('__lg_g') && !ignoreKeys.includes(k)) {
          localKeys.push(k);
        }
      }

      // 核心优化：单事务一次性拉取全部 IndexedDB 键值对，彻底消除几十次循环 await 和锁争抢
      const idbEntriesMap = await SaveDB.getAllEntries();
      const saveKeysInDb = [];
      for (const [k] of idbEntriesMap) {
        if (typeof k === 'string' && !k.startsWith('litegallery_') && !k.startsWith('__lg_g') && !k.startsWith('__litegame_h5_sync_meta_') && !ignoreKeys.includes(k)) {
          saveKeysInDb.push(k);
        }
      }
      const allSaveKeys = Array.from(new Set([...localKeys, ...saveKeysInDb]));

      const sizes = {};
      const subSavesMap = {};
      const h5SavesMap = {};
      const activeGameMap = new Map((gamesData || []).map(g => [g.id.toString(), g]));
      const orphans = [];
      let h5CollectionSize = 0;

      for (const key of allSaveKeys) {
        let matchedGameId = null;
        let romName = key;
        const isEmulatorKey = key.startsWith('litegame_save_');

        let byteSize = 0;
        const idbVal = idbEntriesMap.get(key);
        if (idbVal) {
          if (idbVal && typeof idbVal.length === 'number') byteSize = idbVal.length;
          else if (idbVal && typeof idbVal.byteLength === 'number') byteSize = idbVal.byteLength;
          else if (typeof idbVal === 'string') byteSize = new Blob([idbVal]).size;
        } else {
          const localVal = localStorage.getItem(key);
          if (localVal) {
            if (localVal.startsWith('ey') || localVal.startsWith('iVBOR') || localVal.length > 500) {
              byteSize = Math.round((localVal.length * 3) / 4);
            } else {
              byteSize = new Blob([localVal]).size;
            }
          }
        }

        const isFlashVpadKey = key.startsWith('litegame_flash_vpad_');
        if (isFlashVpadKey) {
          const flashMatch = key.match(/^litegame_flash_vpad_(\d+)(?:_(.+))?$/i);
          if (flashMatch && activeGameMap.has(flashMatch[1])) {
            matchedGameId = flashMatch[1];
            romName = flashMatch[2] ? `${flashMatch[2]} (按键配置)` : '按键默认配置';
            sizes[matchedGameId] = (sizes[matchedGameId] || 0) + byteSize;
            if (!subSavesMap[matchedGameId]) subSavesMap[matchedGameId] = [];
            subSavesMap[matchedGameId].push({
              saveKey: key,
              romName: romName,
              size: byteSize
            });
          }
          continue;
        }

        if (isEmulatorKey) {
          if (matchedGameId) {
            sizes[matchedGameId] = (sizes[matchedGameId] || 0) + byteSize;
            if (!subSavesMap[matchedGameId]) subSavesMap[matchedGameId] = [];
            subSavesMap[matchedGameId].push({
              saveKey: key,
              romName: romName,
              size: byteSize
            });
          } else {
            // 孤立的模拟器 Key（原游戏已下架/删除）
            orphans.push({
              key,
              gameId: '模拟器孤立存档',
              romName: key.replace(/^litegame_save_\d+_/, ''),
              size: byteSize
            });
          }
        } else if (key.startsWith('__lg_g') || localH5KeyMap[key]) {
          const match = key.match(/^__lg_g(\d+)_/);
          const mappedGameId = match?.[1] || String(localH5KeyMap[key] || '');
          if (mappedGameId && activeGameMap.has(mappedGameId)) {
            const gameId = mappedGameId;
            if (!h5SavesMap[gameId]) h5SavesMap[gameId] = new Map();
            h5SavesMap[gameId].set(key, byteSize);
          } else {
            h5CollectionSize += byteSize;
          }
        } else {
          h5CollectionSize += byteSize;
        }
      }

      for (const [gameId, row] of Object.entries(h5CloudSaves)) {
        const game = activeGameMap.get(gameId);
        const gameType = (game?.game_type || '').toUpperCase();
        const isH5 = ['H5', 'WEB', 'HTML5', 'WEB_GAME', 'H5_WEB', 'WEB_PAGE'].includes(gameType);
        if (!isH5) continue;
        if (!h5SavesMap[gameId]) h5SavesMap[gameId] = new Map();
        for (const [key, value] of Object.entries(row.data || {})) {
          const size = new Blob([typeof value === 'string' ? value : JSON.stringify(value)]).size;
          if (!h5SavesMap[gameId].has(key)) h5SavesMap[gameId].set(key, size);
        }
      }

      const h5Details = {};
      for (const [gameId, entries] of Object.entries(h5SavesMap)) {
        h5Details[gameId] = Array.from(entries, ([saveKey, size]) => ({ saveKey, size }));
        h5CollectionSize += Array.from(entries.values()).reduce((sum, size) => sum + size, 0);
      }

      // 扫描 Emscripten IDBFS 数据库 (/data/saves) 中的 IndexedDB 残留存档
      try {
        const dbReq = await new Promise((resolve) => {
          const req = indexedDB.open("/data/saves");
          req.onsuccess = (e) => resolve(e.target.result);
          req.onerror = () => resolve(null);
        });

        if (dbReq && dbReq.objectStoreNames.contains("FILE_DATA")) {
          const idbfsKeys = await new Promise((resolve) => {
            const tx = dbReq.transaction("FILE_DATA", "readonly");
            const store = tx.objectStore("FILE_DATA");
            const req = store.getAllKeys();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => resolve([]);
          });

          const activeGamesNormalized = Array.from(activeGameMap.values()).map(g => ({
            id: g.id,
            name: g.name,
            normName: (g.name || '').replace(/[^\w\u4e00-\u9fa5]/g, '').toLowerCase()
          })).filter(g => g.normName);

          for (const path of idbfsKeys) {
            if (typeof path !== 'string') continue;
            
            // 1. 提取文件名并去除可能携带的 query 参数（如 ?token=...）以及 hash
            let filename = path.split('/').pop().split('#')[0].split('?')[0];
            if (!filename) continue;

            const fileData = await new Promise((resolve) => {
              const tx = dbReq.transaction("FILE_DATA", "readonly");
              const store = tx.objectStore("FILE_DATA");
              const req = store.get(path);
              req.onsuccess = () => resolve(req.result);
              req.onerror = () => resolve(null);
            });

            // 2. 过滤文件夹/目录数据（Emscripten IDBFS 包含目录节点）
            const isDir = fileData && (
              (typeof fileData.mode === 'number' && (fileData.mode & 0o170000) === 0o040000) ||
              !fileData.contents
            );
            if (isDir) continue;

            // 3. 将 URL 编码的内容（如 %E5%8F%A3）解码成正常的中文字符，以便进行包含匹配
            let decodedFilename = filename;
            try {
              decodedFilename = decodeURIComponent(filename);
            } catch (e) {}

            const cleanName = decodedFilename.replace(/\.(sav|dsv|srm|state\d*|ram|nvram|gba|zip|bin|nes|sfc|gbc|gb)$/i, '');
            const normCleanName = cleanName.replace(/[^\w\u4e00-\u9fa5]/g, '').toLowerCase();

            let belongsToActiveGame = false;
            // 1. 常规匹配：尝试匹配游戏名称 (适用于大部分单 ROM 游戏)
            for (const g of activeGamesNormalized) {
              if (normCleanName.includes(g.normName) || g.normName.includes(normCleanName)) {
                belongsToActiveGame = true;
                break;
              }
            }
            
            // 2. 街机匹配补充：对于街机游戏，ROM名(如mslug)和游戏名(如合金弹头)不一致
            // 我们通过它在主存里是否有关联的活跃子 ROM 存档 (litegame_save_xxx_mslug) 来二次判定
            if (!belongsToActiveGame) {
              for (const [gId, subSaves] of Object.entries(subSavesMap)) {
                if (subSaves.some(s => {
                  const sNorm = s.romName.replace(/[^\w\u4e00-\u9fa5]/g, '').toLowerCase();
                  return sNorm && (normCleanName.includes(sNorm) || sNorm.includes(normCleanName));
                })) {
                  belongsToActiveGame = true;
                  break;
                }
              }
            }

            if (!belongsToActiveGame && cleanName) {
            let byteSize = 0;
            if (fileData) {
              if (fileData.contents && typeof fileData.contents.byteLength === 'number') byteSize = fileData.contents.byteLength;
              else if (typeof fileData.byteLength === 'number') byteSize = fileData.byteLength;
              else if (typeof fileData.length === 'number') byteSize = fileData.length;
            }

              orphans.push({
                key: `idbfs:${path}`,
                isIdbfs: true,
                idbfsPath: path,
                gameId: 'IndexedDB (IDBFS)',
                romName: decodedFilename, // 展示解码后的中文名，更友好
                size: byteSize
              });
            }
          }
        }
      } catch (idbfsErr) {
        console.warn("Scan IDBFS saves skipped:", idbfsErr);
      }

      setH5CollectionSaveSize(h5CollectionSize);
      setH5CloudSavesByGame(current => {
        const merged = {};
        for (const [gameId, row] of Object.entries(h5CloudSaves)) {
          merged[gameId] = { ...row, localSaves: h5Details[gameId] || [] };
        }
        for (const [gameId, saves] of Object.entries(h5Details)) {
          if (!merged[gameId]) merged[gameId] = { game_id: Number(gameId), data: {}, updated_at: 0, localSaves: saves };
          else merged[gameId] = { ...merged[gameId], localSaves: saves };
        }
        return merged;
      });
      setGameSaveSizes(sizes);
      setEmulatorSubSaves(subSavesMap);
      setResidualSaves(orphans);
    } catch (e) {
      console.error("Failed to calculate save sizes:", e);
    }
  }, [fetchWithAuth]);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const backupPromise = fetchWithAuth(`/api/user/backups?_t=${Date.now()}`)
        .then(async (res) => {
          if (res.ok) {
            const data = await res.json();
            setBackups(Array.isArray(data) ? data : []);
          }
        })
        .catch(() => {});

      const calcPromise = fetchGamesAndCalculateSaves();

      await Promise.all([backupPromise, calcPromise]);
    } catch (e) {
      console.error("fetchData error:", e);
    } finally {
      setLoading(false);
    }
  }, [fetchWithAuth, fetchGamesAndCalculateSaves]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // 导出 H5 游戏存档合集 (.json)
  const handleExportH5Collection = async () => {
    const ignoreKeys = [
      'litegame_app_theme', 'litegame_saved_username', 'litegame_user', 'litegame_token',
      'litegame_cache_games_list', 'litegame_cache_categories_list', 'litegame_cache_games_stats', 'litegame_cache_categories_stats',
      'litegame_recent_games_list', 'litegame_h5_key_map', 'user', 'token', 'app_theme', 'saved_username',
      'cache_games_list', 'cache_categories_list', 'cache_games_stats', 'cache_categories_stats', 'recent_games_list'
    ];

    const h5Saves = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && !k.startsWith('litegallery_') && !k.startsWith('litegame_save_') && !k.startsWith('litegame_flash_vpad_') && !ignoreKeys.includes(k)) {
        const val = localStorage.getItem(k);
        try { h5Saves[k] = JSON.parse(val); } catch (e) { h5Saves[k] = val; }
      }
    }
    const idbEntries = await SaveDB.getAllEntries();
    for (const [k, val] of idbEntries) {
      if (typeof k === 'string' && !k.startsWith('litegallery_') && !k.startsWith('__litegame_h5_sync_meta_') && !k.startsWith('litegame_save_') && !k.startsWith('litegame_flash_vpad_') && !ignoreKeys.includes(k)) {
        if (val) {
          if (typeof val === 'string') {
            try { h5Saves[k] = JSON.parse(val); } catch (e) { h5Saves[k] = val; }
          } else {
            h5Saves[k] = val;
          }
        }
      }
    }
    for (const row of Object.values(h5CloudSavesByGame)) {
      for (const [key, value] of Object.entries(row.data || {})) {
        if (key.startsWith('__lg_g')) {
          try { h5Saves[key] = JSON.parse(value); } catch (e) { h5Saves[key] = value; }
        }
      }
    }

    if (Object.keys(h5Saves).length === 0) {
      return showToast.error("暂无 H5 游戏存档数据可供导出");
    }

    const exportObj = {
      type: "H5_GAMES_COLLECTION",
      export_at: new Date().toLocaleString(),
      saves: h5Saves
    };
    const blob = new Blob([JSON.stringify(exportObj, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `h5_games_collection_backup_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast.success(`已成功导出 H5 游戏存档合集 (${formatSize(blob.size)})`);
  };

  // 清理 H5 游戏存档合集（乐观更新）
  const handleClearH5Collection = async () => {
    setH5CollectionSaveSize(0);
    showToast.success("已清理所有 H5 游戏的本地与云端存档");

    try {
      const ignoreKeys = [
        'litegame_app_theme', 'litegame_saved_username', 'litegame_user', 'litegame_token',
        'litegame_cache_games_list', 'litegame_cache_categories_list', 'litegame_cache_games_stats', 'litegame_cache_categories_stats',
        'litegame_recent_games_list', 'litegame_h5_key_map', 'user', 'token', 'app_theme', 'saved_username',
        'cache_games_list', 'cache_categories_list', 'cache_games_stats', 'cache_categories_stats', 'recent_games_list'
      ];
      const keysToRemove = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && !k.startsWith('litegallery_') && !k.startsWith('litegame_save_') && !k.startsWith('litegame_flash_vpad_') && !ignoreKeys.includes(k)) {
          keysToRemove.push(k);
        }
      }
      const idbEntries = await SaveDB.getAllEntries();
      for (const [k] of idbEntries) {
      if (typeof k === 'string' && !k.startsWith('litegallery_') && !k.startsWith('__litegame_h5_sync_meta_') && !k.startsWith('litegame_save_') && !k.startsWith('litegame_flash_vpad_') && !ignoreKeys.includes(k)) {
          keysToRemove.push(k);
        }
      }
      const uniqueKeys = Array.from(new Set(keysToRemove));
      for (const k of uniqueKeys) {
        localStorage.removeItem(k);
      }
      if (uniqueKeys.length > 0) {
        await SaveDB.batchDelete(uniqueKeys);
      }
      const gameRows = Object.values(h5CloudSavesByGame).filter(row => {
        const game = games.find(item => String(item.id) === String(row.game_id));
        return game && ['H5', 'WEB', 'HTML5', 'WEB_GAME', 'H5_WEB', 'WEB_PAGE'].includes((game.game_type || 'H5').toUpperCase());
      });
      await Promise.all(gameRows.map(row => fetchWithAuth(`/api/user/game-saves/${row.game_id}`, { method: 'DELETE' })));
      localStorage.removeItem('litegame_h5_key_map');
      setH5CloudSavesByGame(current => {
        const next = { ...current };
        gameRows.forEach(row => delete next[String(row.game_id)]);
        return next;
      });
    } catch (e) {
      console.error("Clear H5 collection error:", e);
    }
  };

  // 触发 H5 游戏合集存档导入
  const triggerImportH5Collection = () => {
    h5CollectionImportRef.current?.click();
  };

  const handleH5CollectionImport = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setIsImportingH5Collection(true);
    showToast.info("正在导入 H5 游戏存档合集...");
    try {
      const text = await file.text();
      const importedJson = JSON.parse(text);
      const savesObj = importedJson.saves || importedJson.data || importedJson;
      if (typeof savesObj === 'object' && !Array.isArray(savesObj)) {
        const importGameId = importedJson.game_id ? String(importedJson.game_id) : '';
        let localH5KeyMap = {};
        try { localH5KeyMap = JSON.parse(localStorage.getItem('litegame_h5_key_map') || '{}'); } catch (err) {}
        const canonicalSaves = {};
        for (const key in savesObj) {
          const val = savesObj[key];
          const valStr = typeof val === 'object' ? JSON.stringify(val) : String(val);
          const mappedId = importGameId || String(localH5KeyMap[key] || '');
          const targetKey = key.startsWith('__lg_g') || !mappedId ? key : `__lg_g${mappedId}_${key}`;
          canonicalSaves[targetKey] = valStr;
        }
        const perGame = {};
        for (const [key, value] of Object.entries(canonicalSaves)) {
          const match = key.match(/^__lg_g(\d+)_/);
          if (!match) continue;
          const gameId = match[1];
          if (!perGame[gameId]) perGame[gameId] = {};
          perGame[gameId][key] = typeof value === 'object' ? JSON.stringify(value) : String(value);
        }
        const importedCloudVersions = {};
        for (const [gameId, data] of Object.entries(perGame)) {
          const existingRes = await fetchWithAuth(`/api/user/game-saves/${gameId}`);
          if (!existingRes.ok) throw new Error(`读取游戏 ${gameId} 云存档失败`);
          const existing = await existingRes.json();
          const res = await fetchWithAuth(`/api/user/game-saves/${gameId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ data, base_updated_at: existing.updated_at || 0 })
          });
          if (!res.ok) throw new Error(`游戏 ${gameId} 云存档导入失败`);
          const result = await res.json();
          importedCloudVersions[gameId] = result.updated_at || 0;
        }

        // 云端整份导入全部确认后，再用导入快照替换本地对应游戏并清理旧副本。
        const allDbEntries = await SaveDB.getAllEntries();
        const staleLocalKeys = [];
        for (const gameId of Object.keys(perGame)) {
          const prefix = `__lg_g${gameId}_`;
          const importedKeys = new Set(Object.keys(perGame[gameId]));
          for (const key of allDbEntries.keys()) {
            if (typeof key === 'string' && key.startsWith(prefix) && !importedKeys.has(key)) {
              staleLocalKeys.push(key);
            }
          }
          for (const key of Object.keys(localH5KeyMap)) {
            if (String(localH5KeyMap[key]) === String(gameId)) {
              localStorage.removeItem(key);
              delete localH5KeyMap[key];
            }
          }
          await SaveDB.set(`__litegame_h5_sync_meta_${gameId}`, {
            dirty: false,
            serverUpdatedAt: importedCloudVersions[gameId] || 0
          });
        }
        if (staleLocalKeys.length > 0) await SaveDB.batchDelete(staleLocalKeys);
        const importedEntries = Object.entries(perGame).flatMap(([, data]) => Object.entries(data));
        if (importedEntries.length > 0) await SaveDB.batchSet(importedEntries);
        localStorage.setItem('litegame_h5_key_map', JSON.stringify(localH5KeyMap));
        if (Object.keys(canonicalSaves).some(key => !key.startsWith('__lg_g'))) await syncCloudSave();
        showToast.success("H5 游戏存档合集导入成功并已同步云端");
        fetchGamesAndCalculateSaves();
      } else {
        showToast.error("存档格式不符合 JSON 规则");
      }
    } catch (err) {
      showToast.error(err.message || "读取 JSON 存档文件失败");
    } finally {
      setIsImportingH5Collection(false);
      e.target.value = '';
    }
  };

  // 导出单款模拟器子 ROM 存档
  const handleExportSubRomSave = async (subSave, game) => {
    const rawType = (game.game_type || 'GBA').toUpperCase();
    let saveBytes = null;

    const idbVal = await SaveDB.get(subSave.saveKey);
    if (idbVal && (idbVal instanceof Uint8Array || (typeof idbVal.length === 'number'))) {
      saveBytes = new Uint8Array(idbVal);
    } else {
      const localVal = localStorage.getItem(subSave.saveKey);
      if (localVal) {
        try {
          const binStr = atob(localVal);
          const bytes = new Uint8Array(binStr.length);
          for (let j = 0; j < binStr.length; j++) bytes[j] = binStr.charCodeAt(j);
          saveBytes = bytes;
        } catch (e) {
          saveBytes = new TextEncoder().encode(localVal);
        }
      }
    }

    if (!saveBytes || saveBytes.length === 0) {
      return showToast.error(`《${subSave.romName}》暂无有效存档字节可供导出`);
    }

    const ext = rawType === 'NDS' ? 'sav' : (rawType === 'GBA' ? 'srm' : 'sav');
    const blob = new Blob([saveBytes], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${subSave.romName}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
    showToast.success(`已成功导出《${subSave.romName}》存档 (${formatSize(saveBytes.length)})`);
  };

  // 清理单款模拟器子 ROM 存档（乐观更新）
  const handleClearSubRomSave = async (subSave, game) => {
    const gIdStr = game.id.toString();
    // 乐观更新
    setEmulatorSubSaves(prev => ({
      ...prev,
      [gIdStr]: (prev[gIdStr] || []).filter(s => s.saveKey !== subSave.saveKey)
    }));
    showToast.success(`已清理《${subSave.romName}》存档`);

    try {
      localStorage.removeItem(subSave.saveKey);
      await SaveDB.delete(subSave.saveKey);
      await syncCloudSave();
    } catch (e) {
      console.error("Clear sub ROM save error:", e);
    }
  };

  // 触发模拟器子 ROM 存档导入
  const triggerImportSubRomSave = (subSave, game) => {
    setTargetGameForImport(game);
    setImportTargetSaveKey(subSave ? subSave.saveKey : null);
    singleGameImportRef.current?.click();
  };

  const handleSingleGameImport = async (e) => {
    const file = e.target.files[0];
    if (!file || !targetGameForImport) return;
    const game = targetGameForImport;
    setImportingGameId(game.id);

    const fileNameWithoutExt = file.name.replace(/\.[^/.]+$/, "");
    const saveKey = importTargetSaveKey || `litegame_save_${game.id}_${fileNameWithoutExt}`;
    const targetRomTitle = importTargetSaveKey ? importTargetSaveKey.replace(/^litegame_save_\d+_/, '') : fileNameWithoutExt;

    showToast.info(`正在导入《${targetRomTitle}》存档...`);

    try {
      const arrayBuffer = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);

      await SaveDB.set(saveKey, bytes);
      try {
        let binary = '';
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        const base64 = btoa(binary);
        localStorage.setItem(saveKey, base64);
      } catch (err) {}

      await syncCloudSave();
      showToast.success(`《${targetRomTitle}》存档导入成功并已同步至云端`);
      fetchGamesAndCalculateSaves();
    } catch (err) {
      showToast.error("读取存档文件失败，请确认文件格式");
    } finally {
      setImportingGameId(null);
      setTargetGameForImport(null);
      setImportTargetSaveKey(null);
      e.target.value = '';
    }
  };

  // 清理单个游戏存档（乐观更新）
  const handleClearGameSave = async (game) => {
    const gIdStr = game.id.toString();
    const rawType = (game.game_type || '').toUpperCase();
      const isH5Game = !rawType || ['H5', 'WEB', 'HTML5', 'WEB_GAME', 'H5_WEB', 'WEB_PAGE'].includes(rawType);
    // 乐观更新
    setGameSaveSizes(prev => ({ ...prev, [gIdStr]: 0 }));
    setEmulatorSubSaves(prev => ({ ...prev, [gIdStr]: [] }));
    showToast.success(`已清理《${game.name}》的本地及云端存档`);

    try {
      let h5KeyMap = {};
      try {
        const mapStr = localStorage.getItem('litegame_h5_key_map');
        if (mapStr) h5KeyMap = JSON.parse(mapStr);
      } catch (e) {}

      const prefix = `litegame_save_${game.id}_`;
      const keysToRemove = [];
      const isH5SaveKey = (key) => isH5Game
        ? key.startsWith(`__lg_g${gIdStr}_`) || h5KeyMap[key] === gIdStr
        : key.startsWith(prefix) || key.startsWith(`__lg_g${gIdStr}_`) || key.startsWith(`litegame_flash_vpad_${game.id}`) || key.includes(`_${game.id}_`) || h5KeyMap[key] === gIdStr;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && isH5SaveKey(k)) keysToRemove.push(k);
      }
      const idbEntries = await SaveDB.getAllEntries();
      for (const [k] of idbEntries) {
        if (typeof k === 'string' && isH5SaveKey(k)) {
          keysToRemove.push(k);
        }
      }
      const uniqueKeys = Array.from(new Set(keysToRemove));

      // 云端删除确认后再清理本地副本，避免网络失败时本地仍有存档可恢复、云端却未删除。
      if (isH5Game) {
        const res = await fetchWithAuth(`/api/user/game-saves/${game.id}`, { method: 'DELETE' });
        if (!res.ok && res.status !== 404) throw new Error('云端 H5 存档清理失败');
      } else {
        await syncCloudSave();
      }

      for (const k of uniqueKeys) {
        localStorage.removeItem(k);
        delete h5KeyMap[k];
      }
      if (uniqueKeys.length > 0) {
        await SaveDB.batchDelete(uniqueKeys);
      }
      localStorage.setItem('litegame_h5_key_map', JSON.stringify(h5KeyMap));

      setH5CloudSavesByGame(current => {
        const next = { ...current };
        delete next[gIdStr];
        return next;
      });
      fetchGamesAndCalculateSaves();
    } catch (e) {
      console.error("Clear game save error:", e);
    }
  };

  // 导出单个游戏存档（智能识别 H5 导出为 JSON，模拟器导出为 .sav/.srm）
  const handleExportGameSave = async (game) => {
    const rawType = (game.game_type || '').toUpperCase();
    const isH5Game = !rawType || ['H5', 'WEB', 'HTML5', 'WEB_GAME', 'H5_WEB', 'WEB_PAGE'].includes(rawType);
    const gIdStr = game.id.toString();

    let h5KeyMap = {};
    try {
      const mapStr = localStorage.getItem('litegame_h5_key_map');
      if (mapStr) h5KeyMap = JSON.parse(mapStr);
    } catch (e) {}

    const prefix = `litegame_save_${game.id}_`;
    const matchedKeys = [];

    // 1. 查找 SaveDB 中与该游戏相关的 Key
    const dbKeys = await SaveDB.getAllKeys();
    for (const k of dbKeys) {
      if (typeof k === 'string' && (k.startsWith(prefix) || k.startsWith(`__lg_g${gIdStr}_`) || k.includes(`_${game.id}_`) || k.startsWith(`${game.id}_`) || h5KeyMap[k] === gIdStr)) {
        matchedKeys.push(k);
      }
    }

    // 2. 查找 localStorage 中与该游戏相关的 Key
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith(prefix) || k.startsWith(`__lg_g${gIdStr}_`) || k.includes(`_${game.id}_`) || k.startsWith(`${game.id}_`) || h5KeyMap[k] === gIdStr)) {
        matchedKeys.push(k);
      }
    }

    // 3. 智能模糊搜寻名称/词组标识
    if (matchedKeys.length === 0 && game.name) {
      const lowerName = game.name.toLowerCase();
      const tokens = lowerName.split(/[\s\-_,()（）]+/).filter(t => t.length >= 2);
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && !k.startsWith('litegame_') && !k.startsWith('litegallery_')) {
          const lk = k.toLowerCase();
          if (lk.includes(lowerName) || tokens.some(tok => lk.includes(tok))) {
            matchedKeys.push(k);
          }
        }
      }
    }

    const uniqueKeys = Array.from(new Set(matchedKeys));

    if (isH5Game) {
      const cloudRow = h5CloudSavesByGame[gIdStr];
      for (const key of Object.keys(cloudRow?.data || {})) {
        if (!uniqueKeys.includes(key)) uniqueKeys.push(key);
      }
    }

    if (uniqueKeys.length === 0) {
      return showToast.error(`《${game.name}》暂无有效存档可供导出`);
    }

    if (isH5Game) {
      // H5 游戏：智能导出为结构化 JSON 文件
      const saveMap = {};
      for (const [key, value] of Object.entries(h5CloudSavesByGame[gIdStr]?.data || {})) {
        try { saveMap[key] = JSON.parse(value); } catch (e) { saveMap[key] = value; }
      }
      for (const k of uniqueKeys) {
        const idbVal = await SaveDB.get(k);
        if (idbVal) {
          if (typeof idbVal === 'string') {
            try { saveMap[k] = JSON.parse(idbVal); } catch(e) { saveMap[k] = idbVal; }
          } else {
            saveMap[k] = idbVal;
          }
        } else {
          const localVal = localStorage.getItem(k);
          if (localVal) {
            try { saveMap[k] = JSON.parse(localVal); } catch(e) { saveMap[k] = localVal; }
          }
        }
      }

      const exportObj = {
        game_id: game.id,
        game_name: game.name,
        game_type: "H5",
        export_at: new Date().toLocaleString(),
        saves: saveMap
      };

      const jsonStr = JSON.stringify(exportObj, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${game.name}_h5_save.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast.success(`已成功导出《${game.name}》H5 游戏 JSON 存档 (${formatSize(blob.size)})`);
    } else {
      // 模拟器游戏：导出二进制文件（.sav / .srm）
      let saveBytes = null;
      for (const k of uniqueKeys) {
        const idbVal = await SaveDB.get(k);
        if (idbVal && (idbVal instanceof Uint8Array || (typeof idbVal.length === 'number'))) {
          saveBytes = new Uint8Array(idbVal);
          break;
        }
        const localVal = localStorage.getItem(k);
        if (localVal) {
          try {
            const binStr = atob(localVal);
            const bytes = new Uint8Array(binStr.length);
            for (let j = 0; j < binStr.length; j++) bytes[j] = binStr.charCodeAt(j);
            saveBytes = bytes;
            break;
          } catch(e) {
            saveBytes = new TextEncoder().encode(localVal);
            break;
          }
        }
      }

      if (!saveBytes || saveBytes.length === 0) {
        return showToast.error(`《${game.name}》暂无有效存档字节可供导出`);
      }

      const ext = rawType === 'NDS' ? 'sav' : (rawType === 'GBA' ? 'srm' : 'sav');
      const blob = new Blob([saveBytes], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${game.name}_save.${ext}`;
      a.click();
      URL.revokeObjectURL(url);
      showToast.success(`已成功导出《${game.name}》存档 (${formatSize(saveBytes.length)})`);
    }
  };

  // 单个删除残留存档（乐观更新）
  const handleDeleteResidualSave = async (orphan) => {
    setResidualSaves(prev => prev.filter(o => o.key !== orphan.key));
    showToast.success(`已删除残留记录`);

    try {
      if (orphan.isIdbfs && orphan.idbfsPath) {
        const dbReq = await new Promise((resolve) => {
          const req = indexedDB.open("/data/saves");
          req.onsuccess = (e) => resolve(e.target.result);
          req.onerror = () => resolve(null);
        });
        if (dbReq && dbReq.objectStoreNames.contains("FILE_DATA")) {
          await new Promise((resolve) => {
            const tx = dbReq.transaction("FILE_DATA", "readwrite");
            const store = tx.objectStore("FILE_DATA");
            const req = store.delete(orphan.idbfsPath);
            req.onsuccess = () => resolve();
            req.onerror = () => resolve();
          });
        }
      } else {
        localStorage.removeItem(orphan.key);
        await SaveDB.delete(orphan.key);
        await syncCloudSave();
      }
    } catch (e) {
      console.error("Delete residual save error:", e);
    }
  };

  // 批量一键删除残留存档（乐观更新）
  const handleClearAllResidualSaves = async () => {
    const targets = [...residualSaves];
    setResidualSaves([]);
    showToast.success(`已成功清理 ${targets.length} 条残留记录`);

    try {
      let syncNeeded = false;
      for (const orphan of targets) {
        if (orphan.isIdbfs && orphan.idbfsPath) {
          const dbReq = await new Promise((resolve) => {
            const req = indexedDB.open("/data/saves");
            req.onsuccess = (e) => resolve(e.target.result);
            req.onerror = () => resolve(null);
          });
          if (dbReq && dbReq.objectStoreNames.contains("FILE_DATA")) {
            await new Promise((resolve) => {
              const tx = dbReq.transaction("FILE_DATA", "readwrite");
              const store = tx.objectStore("FILE_DATA");
              const req = store.delete(orphan.idbfsPath);
              req.onsuccess = () => resolve();
              req.onerror = () => resolve();
            });
          }
        } else {
          localStorage.removeItem(orphan.key);
          await SaveDB.delete(orphan.key);
          syncNeeded = true;
        }
      }
      if (syncNeeded) {
        await syncCloudSave();
      }
    } catch (e) {
      console.error("Clear all residual saves error:", e);
    }
  };

  // 提取模拟器类型列表，H5 独立展示为合集
  const rawEmulatorTypes = Array.from(new Set(
    games.map(g => (g.game_type || '').toUpperCase()).filter(t => t && t !== 'H5' && t !== 'WEB' && t !== 'HTML5' && t !== 'WEB_GAME' && t !== 'H5_WEB' && t !== 'WEB_PAGE')
  ));
  const gameTypesList = ['all', 'H5', ...rawEmulatorTypes];

  // 过滤出模拟器游戏列表（排除 H5 游戏，H5 统一通过合集卡片管理）
  const filteredEmulatorGames = games.filter(g => {
    const gType = (g.game_type || 'H5').toUpperCase();
    const isH5 = gType === 'H5' || gType === 'WEB' || gType === 'HTML5' || gType === 'WEB_GAME' || gType === 'H5_WEB' || gType === 'WEB_PAGE';
    if (isH5) return false;
    if (selectedGameType === 'all') return true;
    return gType === selectedGameType;
  });

  const hasAnySubSaves = filteredEmulatorGames.some(g => {
    const subs = emulatorSubSaves[g.id.toString()] || [];
    return subs.length > 0;
  });

  const handleConfirm = useCallback(async () => {
    if (modal.type === 'add' || modal.type === 'edit') {
      const inputValue = document.getElementById("backup-title-input")?.value || "";
      if (!inputValue.trim()) return showToast.error("标题不能为空");
      const url = modal.type === 'add' ? '/api/user/backups' : `/api/user/backups/${modal.backupId}`;
      const method = modal.type === 'add' ? 'POST' : 'PUT';
      const res = await fetchWithAuth(url, {
        method, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: inputValue })
      });
      if (res.ok) {
        showToast.success(`备份${modal.type === 'add' ? '创建' : '修改'}成功`);
        closeModal();
        fetchData();
      } else {
        const d = await res.json();
        showToast.error(d.error || "操作失败");
      }
    } else if (modal.type === 'delete') {
      const res = await fetchWithAuth(`/api/user/backups/${modal.backupId}`, { method: 'DELETE' });
      if (res.ok) { showToast.success("备份已删除"); closeModal(); fetchData(); }
    } else if (modal.type === 'restore') {
      const res = await fetchWithAuth(`/api/user/backups/${modal.backupId}/restore`, { method: 'POST' });
      if (res.ok) {
        const resData = await res.json();
        if (resData && resData.data) {
          try {
            const cleanAndMigrateCloudSave = (rawData) => {
              if (!rawData || typeof rawData !== 'object') return {};
              const cleanedData = { ...rawData };
              if (cleanedData['recent_games_list'] && !cleanedData['litegame_recent_games_list']) {
                try {
                  const localRecent = localStorage.getItem('litegame_recent_games_list');
                  if (!localRecent) {
                    localStorage.setItem('litegame_recent_games_list', cleanedData['recent_games_list']);
                  }
                } catch (e) { }
              }
              const systemKeysBlacklist = [
                'user', 'token', 'app_theme', 'saved_username', 'recent_games_list', 'cache_games_list', 'cache_categories_list', 'cache_games_stats', 'cache_categories_stats',
                'litegame_user', 'litegame_token', 'litegame_app_theme', 'litegame_saved_username', 'litegame_recent_games_list', 'litegame_cache_games_list', 'litegame_cache_categories_list', 'litegame_cache_games_stats', 'litegame_cache_categories_stats'
              ];
              systemKeysBlacklist.forEach(key => delete cleanedData[key]);
              for (const key in cleanedData) {
                if (key.startsWith('litegallery_')) {
                  delete cleanedData[key];
                }
              }
              return cleanedData;
            };

            const rawData = JSON.parse(resData.data);
            const data = cleanAndMigrateCloudSave(rawData);

            await clearRestorableLocalState();

            const base64ToUint8 = (base64) => {
              const binStr = atob(base64);
              const len = binStr.length;
              const bytes = new Uint8Array(len);
              for (let i = 0; i < len; i++) {
                bytes[i] = binStr.charCodeAt(i);
              }
              return bytes;
            };

            for (const key in data) {
              try {
              if (key.startsWith('__lg_g')) {
                await SaveDB.set(key, data[key]);
              } else {
                try { localStorage.setItem(key, data[key]); } catch (e) {}
              }
              } catch (e) {}
              if (key.startsWith('litegame_save_')) {
                try {
                  const bytes = base64ToUint8(data[key]);
                  await SaveDB.set(key, bytes);
                } catch (e) {}
              }
            }
            showToast.success("存档已成功还原至云端及本地！");
          } catch (e) {
            console.error("Local restore failed", e);
            showToast.success("存档已还原至云端，请刷新页面同步本地");
          }
        } else {
          showToast.success("存档已还原，刷新页面后生效");
        }
        closeModal();
        fetchGamesAndCalculateSaves();
      }
    } else if (modal.type === 'danger_action') {
      const payload = modal.payload;
      if (modal.dangerAction === 'clear_h5_collection') {
        await handleClearH5Collection();
      } else if (modal.dangerAction === 'clear_sub_rom_save' && payload?.subSave && payload?.game) {
        await handleClearSubRomSave(payload.subSave, payload.game);
      } else if (modal.dangerAction === 'clear_game_save' && payload?.game) {
        await handleClearGameSave(payload.game);
      } else if (modal.dangerAction === 'delete_residual_save' && payload?.orphan) {
        await handleDeleteResidualSave(payload.orphan);
      } else if (modal.dangerAction === 'clear_all_residual_saves') {
        await handleClearAllResidualSaves();
      }
      closeModal();
    }
  }, [clearRestorableLocalState, closeModal, fetchGamesAndCalculateSaves, fetchData, fetchWithAuth, modal]);

  const renderExportBadge = (backupId) => {
    if (!exportingIds.includes(backupId)) return null;
    const progress = exportProgress[backupId];
    let text = '导出中';
    if (progress === 'packing') text = '打包中';
    else if (progress === 'saving') text = '保存中';
    else if (typeof progress === 'number') text = `下载中 ${progress}%`;

    return (
      <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-black uppercase tracking-widest border transition-all shrink-0 ${
        isDark 
          ? 'bg-blue-500/10 text-blue-400 border-blue-500/20' 
          : 'bg-blue-50 text-blue-600 border-blue-200'
      }`}>
        {text}
      </span>
    );
  };

  const handleExport = async (backupId, title) => {
    if (exportingIds.includes(backupId)) return;
    setExportingIds(prev => [...prev, backupId]);
    setExportProgress(prev => ({ ...prev, [backupId]: 'packing' }));

    try {
      const res = await fetchWithAuth(`/api/user/backups/${backupId}/export`);
      if (!res.ok) throw new Error('导出失败');

      setExportProgress(prev => ({ ...prev, [backupId]: 0 }));

      const contentLength = res.headers.get('content-length');
      const total = contentLength ? parseInt(contentLength, 10) : 0;
      let loaded = 0;
      const reader = res.body.getReader();
      const chunks = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.length;
        if (total) {
          setExportProgress(prev => ({ ...prev, [backupId]: Math.round((loaded / total) * 100) }));
        } else {
          setExportProgress(prev => ({ ...prev, [backupId]: Math.min(99, Math.round(loaded / 1024 / 1024)) }));
        }
      }

      setExportProgress(prev => ({ ...prev, [backupId]: 'saving' }));

      const blob = new Blob(chunks, { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `save_backup_${title}_${new Date().getTime()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast.success("备份导出成功");
    } catch (e) { showToast.error("导出失败"); }
    finally {
      setExportingIds(prev => prev.filter(id => id !== backupId));
      setExportProgress(prev => { const np = { ...prev }; delete np[backupId]; return np; });
    }
  };

  const handleImport = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setIsImporting(true);
    showToast.info("正在导入备份...");
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetchWithAuth('/api/user/backups/import', { method: 'POST', body: formData });
      if (res.ok) { showToast.success("备份导入成功"); fetchData(); }
      else { showToast.error("导入失败，格式不正确"); }
    } catch (e) { showToast.error("上传失败"); }
    finally { setIsImporting(false); e.target.value = ''; }
  };

  return (
    <div className="p-5 space-y-4">
      {/* 隐藏的单模拟器游戏存档导入 input */}
      <input
        type="file"
        ref={singleGameImportRef}
        hidden
        accept=".sav,.srm,.dsv,.bin,.json"
        onChange={handleSingleGameImport}
      />
      {/* 隐藏的 H5 游戏合集存档导入 input */}
      <input
        type="file"
        ref={h5CollectionImportRef}
        hidden
        accept=".json"
        onChange={handleH5CollectionImport}
      />

      {/* 顶部胶囊 Tab 切换 */}
      <div className="sticky top-[60px] z-40 page-bar backdrop-blur-md pt-1 pb-3 -mx-5 px-5 border-b border-black/5 dark:border-white/5">
        <div className="flex bg-gray-100 dark:bg-white/5 p-1 rounded-2xl border border-black/5 dark:border-white/5 shadow-inner">
          <button
            onClick={() => setActiveTab('backups')}
            className={`flex-1 py-2 text-xs font-black rounded-xl transition-all duration-300 ${activeTab === 'backups'
                ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20 scale-[1.02]'
                : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
              }`}
          >
            云端快照
          </button>
          <button
            onClick={() => setActiveTab('games')}
            className={`flex-1 py-2 text-xs font-black rounded-xl transition-all duration-300 ${activeTab === 'games'
                ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20 scale-[1.02]'
                : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
              }`}
          >
            所有游戏存档
          </button>
          <button
            onClick={() => setActiveTab('orphans')}
            className={`flex-1 py-2 text-xs font-black rounded-xl transition-all duration-300 relative flex items-center justify-center gap-1 ${activeTab === 'orphans'
                ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20 scale-[1.02]'
                : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
              }`}
          >
            残留记录
            {residualSaves.length > 0 && (
              <span className="px-1.5 py-0.2 text-[9px] font-black rounded-full bg-red-500 text-white animate-pulse">
                {residualSaves.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* TAB 1: 默认云端快照存档管理 */}
      {activeTab === 'backups' && (
        <div className="space-y-4 pt-1">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-black text-gray-400 uppercase tracking-widest pl-1">我的存档备份</h3>
            <div className="flex gap-2">
              <button onClick={() => importInputRef.current?.click()} className={`flex items-center gap-1 font-bold text-xs px-3 py-1.5 rounded-full ${isImporting ? 'bg-gray-100 text-gray-400' : 'text-green-600 bg-green-500/10 active:scale-95'}`}>
                {isImporting ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} 导入
              </button>
              <input type="file" ref={importInputRef} hidden accept=".json" onChange={handleImport} />
              <button onClick={() => setModal({ isOpen: true, type: 'add', inputValue: '' })} className="flex items-center gap-1 text-blue-500 font-bold text-xs bg-blue-500/10 px-3 py-1.5 rounded-full active:scale-95"><Plus size={14} /> 新建备份</button>
            </div>
          </div>
          {loading ? <div className="text-center py-10 text-gray-500 text-xs">加载中...</div> : (
            (!backups || backups.length === 0) ? <div className="text-center py-10 text-gray-400 text-xs font-bold bg-white dark:bg-white/5 rounded-3xl border border-dashed border-black/10 dark:border-white/10">暂无存档备份，点击“新建备份”将当前云存档存入快照</div> :
              backups.map(b => (
                <div key={b.id} className={`p-4 rounded-2xl flex items-center justify-between border border-black/5 dark:border-white/5 ${isDark ? 'bg-white/5' : 'bg-white'}`}>
                  <div className="flex items-center gap-3 flex-1 min-w-0 pr-2">
                    <div className="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center shrink-0"><Save size={20} /></div>
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-sm truncate">{b.title}</div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        {exportingIds.includes(b.id) ? (
                          renderExportBadge(b.id)
                        ) : (
                          <span className={`text-[9px] px-1.5 py-0.5 rounded font-black shrink-0 ${isDark ? 'bg-blue-500/20 text-blue-400' : 'bg-blue-50 text-blue-600'}`}>
                            {formatSize(b.size)}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-gray-500 font-medium uppercase">{new Date(b.created_at).toLocaleString()}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button onClick={() => setModal({ isOpen: true, type: 'restore', backupId: b.id })} className="p-2 text-amber-500/80 hover:text-amber-500" title="还原"><RotateCcw size={18} /></button>
                    <button onClick={() => handleExport(b.id, b.title)} className={`p-2 relative ${exportingIds.includes(b.id) ? 'text-green-500' : 'text-gray-400 hover:text-green-500'}`} title="导出">
                      {exportingIds.includes(b.id) ? (
                        <div className="relative flex items-center justify-center w-5 h-5">
                          <Loader2 size={18} className="animate-spin opacity-50" />
                          {typeof exportProgress[b.id] === 'number' && (
                            <span className="absolute text-[7px] font-black scale-75">{exportProgress[b.id]}%</span>
                          )}
                        </div>
                      ) : <Download size={18} />}
                    </button>
                    <button onClick={() => setModal({ isOpen: true, type: 'edit', backupId: b.id, inputValue: b.title })} className="p-2 text-gray-400 hover:text-blue-500"><Edit size={18} /></button>
                    <button onClick={() => setModal({ isOpen: true, type: 'delete', backupId: b.id })} className="p-2 text-red-500/50 hover:text-red-500"><Trash2 size={18} /></button>
                  </div>
                </div>
              ))
          )}
        </div>
      )}

      {/* TAB 2: 所有游戏存档 */}
      {activeTab === 'games' && (
        <div className="space-y-4 pt-1">
          {/* 游戏类型筛选标签 */}
          <div className="sticky top-[118px] z-30 page-bar backdrop-blur-md pt-1 pb-3 -mx-5 px-5 border-b border-black/5 dark:border-white/5">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {gameTypesList.map(type => (
                <button
                  key={type}
                  onClick={() => setSelectedGameType(type)}
                  className={`px-3 py-1 rounded-full text-xs font-black whitespace-nowrap transition-all duration-200 ${selectedGameType === type
                      ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20 scale-[1.02]'
                      : 'bg-white dark:bg-white/5 text-gray-500 dark:text-gray-400 border border-black/5 dark:border-white/5 hover:text-gray-900 dark:hover:text-white'
                    }`}
                >
                  {type === 'all' ? '全部类型' : (type === 'H5' ? 'H5 游戏' : type)}
                </button>
              ))}
            </div>
          </div>

          {/* H5 游戏存档合集卡片 */}
          {(selectedGameType === 'all' || selectedGameType === 'H5') && (
            <div className={`p-4 rounded-2xl flex items-center justify-between border border-black/5 dark:border-white/5 transition-all ${isDark ? 'bg-gradient-to-r from-blue-900/20 to-indigo-900/20' : 'bg-gradient-to-r from-blue-50/80 to-indigo-50/80'}`}>
              <div className="flex items-center gap-3 flex-1 min-w-0 pr-2">
                <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 font-black text-xs shadow-md shadow-blue-500/20">
                  H5
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="font-bold text-sm truncate text-gray-900 dark:text-white">H5 游戏存档合集</div>
                    <span className={`text-[9px] px-1.5 py-0.5 rounded font-black shrink-0 ${h5CollectionSaveSize > 0
                        ? (isDark ? 'bg-blue-500/20 text-blue-400' : 'bg-blue-100 text-blue-700')
                        : 'bg-gray-100 text-gray-400 dark:bg-white/10 dark:text-gray-500'
                      }`}>
                      {h5CollectionSaveSize > 0 ? `预估: ${formatSize(h5CollectionSaveSize)}` : '暂无存档'}
                    </span>
                  </div>
                  <div className="text-[10px] text-gray-400 font-medium truncate mt-0.5">
                    已汇总所有 H5 网页游戏在本地与云端的进度、关卡及得分数据
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={triggerImportH5Collection}
                  disabled={isImportingH5Collection}
                  className="p-2 text-green-600 dark:text-green-400 hover:bg-green-500/10 rounded-xl transition-all"
                  title="导入 H5 游戏存档合集"
                >
                  {isImportingH5Collection ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
                </button>
                <button
                  onClick={handleExportH5Collection}
                  disabled={h5CollectionSaveSize <= 0}
                  className={`p-2 rounded-xl transition-all ${h5CollectionSaveSize > 0
                      ? 'text-blue-500 hover:bg-blue-500/10'
                      : 'text-gray-300 dark:text-gray-600 cursor-not-allowed'
                    }`}
                  title="导出 H5 游戏存档合集 (.json)"
                >
                  <Download size={16} />
                </button>
                <button
                  onClick={() => openDangerModal({
                    title: '清理 H5 存档合集',
                    message: '此操作会删除所有 H5 游戏在本地与云端的存档数据，且不可撤销。确定继续吗？',
                    confirmText: '确认清理',
                    confirmColor: 'bg-red-500',
                    dangerAction: 'clear_h5_collection'
                  })}
                  disabled={h5CollectionSaveSize <= 0}
                  className={`p-2 rounded-xl transition-all ${h5CollectionSaveSize > 0
                      ? 'text-red-500 hover:bg-red-500/10'
                      : 'text-gray-300 dark:text-gray-600 cursor-not-allowed'
                    }`}
                  title="清理所有 H5 游戏存档"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </div>
          )}

          {(selectedGameType === 'all' || selectedGameType === 'H5') && games
            .filter(game => !game.game_type || ['H5', 'WEB', 'HTML5', 'WEB_GAME', 'H5_WEB', 'WEB_PAGE'].includes(game.game_type.toUpperCase()))
            .map(game => {
              const entry = h5CloudSavesByGame[String(game.id)];
              const saves = entry?.localSaves || Object.entries(entry?.data || {}).map(([saveKey, value]) => ({
                saveKey,
                size: new Blob([typeof value === 'string' ? value : JSON.stringify(value)]).size
              }));
              const totalSize = saves.reduce((sum, save) => sum + (save.size || 0), 0);
              if (totalSize === 0) return null;
              return (
                <div key={`h5-save-${game.id}`} className={`p-4 rounded-2xl flex items-center justify-between border border-black/5 dark:border-white/5 ${isDark ? 'bg-white/5' : 'bg-white'}`}>
                  <div className="flex items-center gap-3 min-w-0 pr-2">
                    <div className="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center shrink-0 font-black text-xs">H5</div>
                    <div className="min-w-0">
                      <div className="font-bold text-sm truncate text-gray-900 dark:text-white">{game.name}</div>
                      <div className="text-[10px] text-gray-400 mt-1">{saves.length} 个存档键 · {formatSize(totalSize)}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button onClick={() => handleExportGameSave(game)} className="p-2 text-blue-500 hover:bg-blue-500/10 rounded-xl" title="导出此游戏存档"><Download size={16} /></button>
                    <button onClick={() => openDangerModal({
                      title: '清理游戏存档',
                      message: `此操作会删除《${game.name}》的本地与云端存档，且不可撤销。确定继续吗？`,
                      confirmText: '确认清理',
                      confirmColor: 'bg-red-500',
                      dangerAction: 'clear_game_save',
                      payload: { game }
                    })} className="p-2 text-red-500 hover:bg-red-500/10 rounded-xl" title="清理此游戏存档"><Trash2 size={16} /></button>
                  </div>
                </div>
              );
            })}

          {/* 模拟器单游戏列表展示 */}
          {loading ? (
            <div className="text-center py-10 text-gray-500 text-xs">正在计算存档大小...</div>
          ) : (!hasAnySubSaves && selectedGameType !== 'all' && selectedGameType !== 'H5') ? (
            <div className="text-center py-10 text-gray-400 text-xs font-bold bg-white dark:bg-white/5 rounded-3xl border border-dashed border-black/10 dark:border-white/10">
              暂无匹配的模拟器游戏
            </div>
          ) : (
            filteredEmulatorGames.map(game => {
              const subs = emulatorSubSaves[game.id.toString()] || [];
              const gType = (game.game_type || 'GBA').toUpperCase();

              // 如果该模拟器合集暂无任何子 ROM 存档，则直接不显示
              if (subs.length === 0) {
                return null;
              }

              // 每个子 ROM 存档均独立展现
              return subs.map((sub, sIdx) => (
                <div
                  key={`${game.id}_sub_${sIdx}`}
                  className={`p-4 rounded-2xl flex items-center justify-between border border-black/5 dark:border-white/5 transition-all ${isDark ? 'bg-white/5' : 'bg-white'}`}
                >
                  <div className="flex items-center gap-3 flex-1 min-w-0 pr-2">
                    <div className="w-10 h-10 rounded-xl bg-indigo-500/10 text-indigo-500 flex items-center justify-center shrink-0 font-black text-xs">
                      {gType}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-sm truncate text-gray-900 dark:text-white">
                        {sub.romName}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className={`text-[9px] px-1.5 py-0.5 rounded font-black shrink-0 ${isDark ? 'bg-blue-500/20 text-blue-400' : 'bg-blue-50 text-blue-600'}`}>
                          预估: {formatSize(sub.size)}
                        </span>
                        {subs.length > 1 && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded font-black shrink-0 bg-purple-500/10 text-purple-600 dark:text-purple-400">
                            合集子游戏
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-gray-400 font-medium uppercase mt-0.5 truncate border-none">
                        {subs.length > 1 ? `所属合集: ${game.name}` : `游戏: ${game.name}`} · ID: {game.id}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => triggerImportSubRomSave(sub, game)}
                      disabled={importingGameId === game.id}
                      className="p-2 text-green-600 dark:text-green-400 hover:bg-green-500/10 rounded-xl transition-all"
                      title={`覆盖导入《${sub.romName}》存档`}
                    >
                      {importingGameId === game.id ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
                    </button>
                    <button
                      onClick={() => handleExportSubRomSave(sub, game)}
                      className="p-2 text-blue-500 hover:bg-blue-500/10 rounded-xl transition-all"
                      title={`单独导出《${sub.romName}》存档`}
                    >
                      <Download size={16} />
                    </button>
                    <button
                      onClick={() => openDangerModal({
                        title: '清理单 ROM 存档',
                        message: `此操作会删除《${sub.romName}》在本地与云端的存档，且不可撤销。确定继续吗？`,
                        confirmText: '确认清理',
                        confirmColor: 'bg-red-500',
                        dangerAction: 'clear_sub_rom_save',
                        payload: { subSave: sub, game }
                      })}
                      className="p-2 text-red-500 hover:bg-red-500/10 rounded-xl transition-all"
                      title={`单独清理《${sub.romName}》存档`}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              ));
            })
          )}
        </div>
      )}

      {/* TAB 3: 残留记录存档 */}
      {activeTab === 'orphans' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between mb-2 pl-1">
            <h3 className="text-sm font-black text-gray-400 uppercase tracking-widest">
              孤立/残留记录存档 ({residualSaves.length})
            </h3>
            {residualSaves.length > 0 && (
              <button
                onClick={() => openDangerModal({
                  title: '清理所有残留',
                  message: `此操作会删除当前扫描到的 ${residualSaves.length} 条残留记录，部分数据可能无法恢复。确定继续吗？`,
                  confirmText: '确认清理',
                  confirmColor: 'bg-red-500',
                  dangerAction: 'clear_all_residual_saves'
                })}
                className="flex items-center gap-1 text-xs font-bold text-red-500 bg-red-500/10 px-3 py-1.5 rounded-full active:scale-95 transition-all"
              >
                <Trash2 size={14} /> 一键清理所有残留
              </button>
            )}
          </div>

          {loading ? (
            <div className="text-center py-10 text-gray-500 text-xs">正在扫描残留存档...</div>
          ) : residualSaves.length === 0 ? (
            <div className="text-center py-10 text-gray-400 text-xs font-bold bg-white dark:bg-white/5 rounded-3xl border border-dashed border-black/10 dark:border-white/10">
              ✅ 未检测到任何已删除游戏或孤立的残留存档记录
            </div>
          ) : (
            residualSaves.map((orphan, idx) => (
              <div
                key={orphan.key || idx}
                className={`p-4 rounded-2xl flex items-center justify-between border border-black/5 dark:border-white/5 ${isDark ? 'bg-white/5' : 'bg-white'}`}
              >
                <div className="flex items-center gap-3 flex-1 min-w-0 pr-2">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-500 flex items-center justify-center shrink-0">
                    <AlertCircle size={20} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-sm truncate text-gray-800 dark:text-gray-200">
                      {orphan.romName}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                      <span className="text-[9px] px-1.5 py-0.5 rounded font-black shrink-0 bg-amber-500/10 text-amber-600 dark:text-amber-400">
                        {formatSize(orphan.size)}
                      </span>
                    </div>
                    <div className="text-[10px] text-gray-400 font-medium truncate mt-0.5">
                      残留 Key: {orphan.key} (原游戏ID: {orphan.gameId})
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => openDangerModal({
                    title: '删除残留记录',
                    message: `此操作会删除残留记录《${orphan.romName}》，且不可撤销。确定继续吗？`,
                    confirmText: '确认删除',
                    confirmColor: 'bg-red-500',
                    dangerAction: 'delete_residual_save',
                    payload: { orphan }
                  })}
                  className="p-2 text-red-500 hover:bg-red-500/10 rounded-xl transition-all"
                  title="删除此残留记录"
                >
                  <Trash2 size={18} />
                </button>
              </div>
            ))
          )}
        </div>
      )}

      <CustomModal
        isOpen={modal.isOpen}
        title={modal.type === 'danger_action' ? modal.title : (modal.type === 'delete' ? '删除备份' : (modal.type === 'restore' ? '还原存档' : (modal.type === 'edit' ? '编辑标题' : '创建备份')))}
        onClose={closeModal}
        onConfirm={handleConfirm}
        confirmText={modal.type === 'danger_action' ? modal.confirmText : (modal.type === 'delete' ? '确认删除' : (modal.type === 'restore' ? '确认还原' : '确定'))}
        confirmColor={modal.type === 'danger_action' ? modal.confirmColor : (modal.type === 'delete' ? 'bg-red-500' : (modal.type === 'restore' ? 'bg-amber-500' : 'bg-blue-600'))}
      >
        {modal.type === 'danger_action' ? <p className="text-sm font-bold text-red-500">{modal.message}</p> :
          modal.type === 'delete' ? <p className="text-sm font-bold text-red-500">确定要删除这个备份吗？此操作不可撤销。</p> :
          modal.type === 'restore' ? <p className="text-sm font-bold text-amber-600">警告：还原此备份将覆盖您当前的云存档！建议在还原前先对当前存档进行一次备份。</p> :
            <input id="backup-title-input" type="text" placeholder="输入备份标题..." defaultValue={modal.inputValue} className="w-full bg-gray-100 dark:bg-white/5 rounded-2xl px-4 py-3 text-sm font-bold outline-none" autoFocus />}
      </CustomModal>
    </div>
  );
};

export default SaveManager;
