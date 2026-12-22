import JSZip from 'jszip';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ArrowLeft, Search, X, Upload, Plus, Gamepad2, EyeOff, FolderDown, Edit, Trash2, Check, CheckSquare, Loader2, AlertCircle, Download
} from 'lucide-react';
import CustomModal from './CustomModal';
import CustomSelect from './CustomSelect';
import PathPicker from './PathPicker';
import { showToast } from '../Toast';
import { CACHE_KEYS, loadVersionedGameList, loadVersionedList, readCachedJson, removeCachedKeys } from '../../utils/listCache';
import { getMediaUrl } from '../../utils/api';

const isDeprecatedType = (type) => {
  const raw = (type || '').toUpperCase();
  return raw === 'J2ME' || raw === 'JAR' || raw === 'JAVA' || raw === 'J2ME_GAME';
};

const generateTextCover = (name, gameType = 'H5') => {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 450;
    const ctx = canvas.getContext('2d');

    // 1. 精心挑选的渐变底色 & 纹理
    let grad;
    if (gameType === 'FC') {
      // FC 经典红金/深红配色
      grad = ctx.createLinearGradient(0, 0, 800, 450);
      grad.addColorStop(0, '#800000'); // 深红
      grad.addColorStop(0.5, '#b91c1c'); // 经典FC红
      grad.addColorStop(1, '#600000'); // 极暗红
    } else if (gameType === 'GBA') {
      // GBA 经典千禧数码紫/靛蓝配色
      grad = ctx.createLinearGradient(0, 0, 800, 450);
      grad.addColorStop(0, '#312e81'); // 靛蓝
      grad.addColorStop(0.5, '#4f46e5'); // 经典GBA紫
      grad.addColorStop(1, '#1e1b4b'); // 极暗靛蓝
    } else if (gameType === 'SNES') {
      // SNES 经典灰紫配色
      grad = ctx.createLinearGradient(0, 0, 800, 450);
      grad.addColorStop(0, '#3f3d56');
      grad.addColorStop(0.5, '#5c5b7f');
      grad.addColorStop(1, '#252431');
    } else if (gameType === 'GB' || gameType === 'GBC') {
      // Game Boy 复古像素绿
      grad = ctx.createLinearGradient(0, 0, 800, 450);
      grad.addColorStop(0, '#0f4c3a');
      grad.addColorStop(0.5, '#10b981');
      grad.addColorStop(1, '#022c22');
    } else if (gameType === 'MD') {
      // Sega MD 霓虹深空蓝配色
      grad = ctx.createLinearGradient(0, 0, 800, 450);
      grad.addColorStop(0, '#0f172a');
      grad.addColorStop(0.5, '#2563eb');
      grad.addColorStop(1, '#090d16');
    } else if (gameType === 'N64') {
      // N64 经典立体深蓝
      grad = ctx.createLinearGradient(0, 0, 800, 450);
      grad.addColorStop(0, '#1e3a8a');
      grad.addColorStop(0.5, '#3b82f6');
      grad.addColorStop(1, '#172554');
    } else if (gameType === 'NDS') {
      // NDS 银灰科技质感配色
      grad = ctx.createLinearGradient(0, 0, 800, 450);
      grad.addColorStop(0, '#475569');
      grad.addColorStop(0.5, '#64748b');
      grad.addColorStop(1, '#1e293b');
    } else if (gameType === 'ARCADE') {
      // 街机霓虹国潮风格
      grad = ctx.createLinearGradient(0, 0, 800, 450);
      grad.addColorStop(0, '#581c87'); // 深纸
      grad.addColorStop(0.5, '#dc2626'); // 街机摇杆红
      grad.addColorStop(1, '#1e1b4b'); // 极暗靛蓝
    } else if (gameType === 'DOS') {
      // DOS 经典终端黑绿配色
      grad = ctx.createLinearGradient(0, 0, 800, 450);
      grad.addColorStop(0, '#090d16');
      grad.addColorStop(0.5, '#1e293b');
      grad.addColorStop(1, '#020617');
    } else if (gameType === 'WS') {
      // Wonderswan 活力暖阳橙色
      grad = ctx.createLinearGradient(0, 0, 800, 450);
      grad.addColorStop(0, '#ea580c');
      grad.addColorStop(0.5, '#f97316');
      grad.addColorStop(1, '#7c2d12');
    } else if (gameType === 'NGP') {
      // NeoGeo Pocket 极客蓝紫
      grad = ctx.createLinearGradient(0, 0, 800, 450);
      grad.addColorStop(0, '#1e1b4b');
      grad.addColorStop(0.5, '#4338ca');
      grad.addColorStop(1, '#312e81');
    } else if (gameType === 'GG' || gameType === 'SMS') {
      // Sega Game Gear/MS 复古宝蓝
      grad = ctx.createLinearGradient(0, 0, 800, 450);
      grad.addColorStop(0, '#1d4ed8');
      grad.addColorStop(0.5, '#2563eb');
      grad.addColorStop(1, '#172554');
    } else if (gameType === 'A2600' || gameType === 'A7800' || gameType === 'LYNX') {
      // Atari 经典复古木质褐金/彩虹色
      grad = ctx.createLinearGradient(0, 0, 800, 450);
      grad.addColorStop(0, '#78350f'); // 木褐
      grad.addColorStop(0.5, '#b45309'); // 亮褐
      grad.addColorStop(1, '#451a03'); // 暗褐
    } else if (gameType === 'FLASH') {
      // Flash 经典火炎红橙配色
      grad = ctx.createLinearGradient(0, 0, 800, 450);
      grad.addColorStop(0, '#991b1b');
      grad.addColorStop(0.5, '#ef4444');
      grad.addColorStop(1, '#7f1d1d');
    } else {
      // H5 通用渐变底色
      const gradients = [
        ['#6366F1', '#A855F7'], // Indigo -> Purple
        ['#3B82F6', '#8B5CF6'], // Blue -> Violet
        ['#EC4899', '#8B5CF6'], // Pink -> Violet
        ['#F59E0B', '#EF4444'], // Amber -> Red
        ['#10B981', '#3B82F6'], // Emerald -> Blue
      ];
      let hash = 0;
      for (let i = 0; i < name.length; i++) {
        hash = name.charCodeAt(i) + ((hash << 5) - hash);
      }
      const gradientPair = gradients[Math.abs(hash) % gradients.length];
      grad = ctx.createLinearGradient(0, 0, 800, 450);
      grad.addColorStop(0, gradientPair[0]);
      grad.addColorStop(1, gradientPair[1]);
    }

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 800, 450);

    // 2. 背景纹理绘制
    if (gameType === 'FC') {
      // 绘制像素风网格及斑点装饰
      ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
      for (let i = 0; i < 800; i += 20) {
        for (let j = 0; j < 450; j += 20) {
          if ((i + j) % 40 === 0) {
            ctx.fillRect(i, j, 8, 8);
          }
        }
      }
      // 绘制一个复古的手柄十字键剪影在右下角
      ctx.fillStyle = 'rgba(255, 215, 0, 0.08)'; // 金色半透明
      ctx.beginPath();
      const cx = 680, cy = 330, w = 30;
      ctx.fillRect(cx - w / 2, cy - w * 1.5, w, w * 3);
      ctx.fillRect(cx - w * 1.5, cy - w / 2, w * 3, w);
    } else if (gameType === 'GBA') {
      // 绘制动感斜线条纹理
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.lineWidth = 6;
      for (let i = -450; i < 800; i += 50) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + 450, 450);
        ctx.stroke();
      }
      // 绘制 GBA 手柄圆弧凹槽线
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(80, 225, 120, -Math.PI / 2, Math.PI / 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(720, 225, 120, Math.PI / 2, -Math.PI / 2);
      ctx.stroke();
    } else if (gameType === 'SNES') {
      // SFC/SNES 的四色按键圆影
      ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
      ctx.fillRect(0, 0, 800, 450);
      const colors = ['rgba(239, 68, 68, 0.08)', 'rgba(245, 158, 11, 0.08)', 'rgba(59, 130, 246, 0.08)', 'rgba(16, 185, 129, 0.08)'];
      const positions = [[650, 310], [710, 310], [680, 270], [680, 350]];
      positions.forEach((pos, idx) => {
        ctx.fillStyle = colors[idx];
        ctx.beginPath();
        ctx.arc(pos[0], pos[1], 25, 0, Math.PI * 2);
        ctx.fill();
      });
    } else if (gameType === 'GB' || gameType === 'GBC') {
      // 像素网格
      ctx.fillStyle = 'rgba(255, 255, 255, 0.02)';
      for (let i = 0; i < 800; i += 16) {
        ctx.fillRect(i, 0, 2, 450);
      }
      // 扬声器条纹在右下角
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.12)';
      ctx.lineWidth = 6;
      for (let i = 0; i < 5; i++) {
        ctx.beginPath();
        ctx.moveTo(650 + i * 20, 380);
        ctx.lineTo(620 + i * 20, 420);
        ctx.stroke();
      }
    } else if (gameType === 'MD') {
      // Sega MD 科技感交错线条
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.08)';
      ctx.lineWidth = 4;
      for (let i = 0; i < 800; i += 80) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i - 100, 450);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(37, 99, 235, 0.05)';
      ctx.beginPath();
      ctx.arc(680, 320, 60, 0, Math.PI * 2);
      ctx.fill();
    } else if (gameType === 'NDS') {
      // 模拟双屏幕
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.lineWidth = 3;
      ctx.strokeRect(630, 250, 110, 80);
      ctx.strokeRect(630, 340, 110, 80);
    } else if (gameType === 'ARCADE') {
      // 街机摇杆与按键剪影
      ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
      // 摇杆球
      ctx.beginPath();
      ctx.arc(630, 300, 24, 0, Math.PI * 2);
      ctx.fill();
      // 摇杆杆
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(630, 324);
      ctx.lineTo(630, 360);
      ctx.stroke();
      // 按钮
      const btnColors = ['#dc2626', '#3b82f6', '#10b981', '#f59e0b'];
      const btnPositions = [[690, 310], [730, 310], [710, 350], [750, 350]];
      btnPositions.forEach((pos, idx) => {
        ctx.fillStyle = btnColors[idx];
        ctx.globalAlpha = 0.08;
        ctx.beginPath();
        ctx.arc(pos[0], pos[1], 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1.0;
      });
    } else if (gameType === 'DOS') {
      // 模拟经典终端提示符
      ctx.fillStyle = 'rgba(34, 197, 94, 0.08)'; // 终端绿
      ctx.font = '900 140px monospace';
      ctx.fillText('>_', 620, 360);
    } else {
      // 绘制标准科技网格
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.lineWidth = 1;
      for (let i = 0; i < 800; i += 40) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, 450);
        ctx.stroke();
      }
      for (let j = 0; j < 450; j += 40) {
        ctx.beginPath();
        ctx.moveTo(0, j);
        ctx.lineTo(800, j);
        ctx.stroke();
      }
    }

    // 3. 绘制多层装饰边框
    let borderColor = 'rgba(255, 255, 255, 0.25)';
    if (gameType === 'FC') borderColor = 'rgba(255, 215, 0, 0.2)';
    else if (gameType === 'GBA') borderColor = 'rgba(139, 92, 246, 0.3)';
    else if (gameType === 'SNES') borderColor = 'rgba(167, 139, 250, 0.25)';
    else if (gameType === 'GB' || gameType === 'GBC') borderColor = 'rgba(52, 211, 153, 0.25)';
    else if (gameType === 'MD') borderColor = 'rgba(96, 165, 250, 0.3)';
    else if (gameType === 'N64') borderColor = 'rgba(248, 113, 113, 0.25)';
    else if (gameType === 'NDS') borderColor = 'rgba(148, 163, 184, 0.25)';
    else if (gameType === 'ARCADE') borderColor = 'rgba(244, 63, 94, 0.35)';
    else if (gameType === 'DOS') borderColor = 'rgba(34, 197, 94, 0.35)';
    else if (gameType === 'WS') borderColor = 'rgba(249, 115, 22, 0.35)';
    else if (gameType === 'NGP') borderColor = 'rgba(99, 102, 241, 0.35)';
    else if (gameType === 'GG' || gameType === 'SMS') borderColor = 'rgba(37, 99, 235, 0.35)';
    else if (gameType === 'A2600' || gameType === 'A7800' || gameType === 'LYNX') borderColor = 'rgba(217, 119, 6, 0.35)';

    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 4;
    ctx.strokeRect(30, 30, 740, 390);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.strokeRect(20, 20, 760, 410);

    // 4. 文字展示处理（最多取9个字）
    let displayName = name.trim();
    if (displayName.length > 9) {
      displayName = displayName.slice(0, 9);
    }

    // 5. 根据字数自适应字号
    let fontSize = 68;
    if (displayName.length <= 4) {
      fontSize = 68;
    } else if (displayName.length <= 6) {
      fontSize = 54;
    } else {
      fontSize = 42;
    }

    // 6. 绘制阴影字
    ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 4;

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${fontSize}px -apple-system, BlinkMacSystemFont, "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(displayName, 400, 215);

    // 7. 下方小标签
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = gameType === 'FC' ? 'rgba(255, 215, 0, 0.45)' : 'rgba(255, 255, 255, 0.35)';
    ctx.font = 'bold 20px monospace';

    let subLabel = 'LITE GAME';
    switch (gameType) {
      case 'FC':
        subLabel = 'NES / FAMICOM';
        break;
      case 'GBA':
        subLabel = 'GAME BOY ADVANCE';
        break;
      case 'SNES':
        subLabel = 'SUPER NINTENDO';
        break;
      case 'GB':
        subLabel = 'GAME BOY';
        break;
      case 'GBC':
        subLabel = 'GAME BOY COLOR';
        break;
      case 'MD':
        subLabel = 'SEGA MEGADRIVE';
        break;
      case 'N64':
        subLabel = 'NINTENDO 64';
        break;
      case 'NDS':
        subLabel = 'NINTENDO DS';
        break;
      case 'FLASH':
        subLabel = 'ADOBE FLASH SWF';
        break;
      default:
        subLabel = 'LITE GAME';
    }
    ctx.fillText(subLabel, 400, 310);

    let result = '';
    try {
      result = canvas.toDataURL('image/webp', 0.82);
    } catch(e) {}
    if (!result || !result.startsWith('data:image/webp')) {
      result = canvas.toDataURL('image/jpeg', 0.85);
    }
    return result;
  } catch (e) {
    console.error("Failed to generate text cover:", e);
    return "";
  }
};

const getAuthenticatedUrl = getMediaUrl;

const GamesManager = ({ isDark, fetchWithAuth, onBack }) => {
  const [games, setGames] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);

  // 顶部与分页状态
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [visibleCount, setVisibleCount] = useState(20);
  const observer = useRef(null);

  // 搜索相关状态
  const [isSearching, setIsSearching] = useState(false);
  const [searchVal, setSearchVal] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');

  // 基础表单弹窗
  const [showAddModal, setShowAddModal] = useState(false);
  const [showPathPicker, setShowPathPicker] = useState(false);
  const [purgePlayers, setPurgePlayers] = useState(false);
  const [dataRows, setDataRows] = useState(null);
  const packagePicker = useRef(null);
  const packageTarget = useRef(null);
  const [dataAction, setDataAction] = useState(null);
  const [busy, setBusy] = useState(false);
  const [deleteModal, setDeleteModal] = useState({ isOpen: false, id: null });
  const [formData, setFormData] = useState({ name: '', mount_path: '', category_id: '', cover_path: '', cover_is_auto: 0, sort_order: 0, tag: 'default', is_landscape: 1, is_hidden: 0, game_type: 'H5' });
  const [isEditing, setIsEditing] = useState(false);
  const [editId, setEditId] = useState(null);

  // 批量操作状态
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);

  // 导出状态与进度锁定
  const [exportingIds, setExportingIds] = useState([]);
  const [exportProgress, setExportProgress] = useState({});
  const activeExportControllers = useRef(new Map());
  const pendingCloseActionRef = useRef(null);

  useEffect(() => {
    if (exportingIds.length > 0) {
      window.__confirmGamesManagerClose = (onApproved) => {
        pendingCloseActionRef.current = typeof onApproved === 'function' ? onApproved : null;
        setCloseConfirmModal({ isOpen: true, type: 'exporting' });
        return false;
      };
    } else {
      delete window.__confirmGamesManagerClose;
      pendingCloseActionRef.current = null;
    }
    return () => {
      delete window.__confirmGamesManagerClose;
      pendingCloseActionRef.current = null;
    };
  }, [exportingIds]);

  // 批量导入队列状态与 XHR 控制
  const [showImportModal, setShowImportModal] = useState(false);
  const [importQueue, setImportQueue] = useState([]);
  const [isUploadingQueue, setIsUploadingQueue] = useState(false);
  const [importSelectedIds, setImportSelectedIds] = useState([]);
  const [showAutoDetectedOnly, setShowAutoDetectedOnly] = useState(false);
  const [closeConfirmModal, setCloseConfirmModal] = useState({ isOpen: false, type: '' });
  const currentXHR = useRef(null);
  const importQueueRef = useRef(importQueue);

  useEffect(() => { importQueueRef.current = importQueue; }, [importQueue]);

  // 单个游戏 ROM 导入队列状态与 XHR 控制
  const [showRomImportModal, setShowRomImportModal] = useState(false);
  const [romImportGame, setRomImportGame] = useState(null);
  const [romImportQueue, setRomImportQueue] = useState([]);
  const [isUploadingRomQueue, setIsUploadingRomQueue] = useState(false);
  const currentRomXHR = useRef(null);
  const romImportQueueRef = useRef(romImportQueue);

  useEffect(() => { romImportQueueRef.current = romImportQueue; }, [romImportQueue]);

  const [batchEditModal, setBatchEditModal] = useState({ isOpen: false, categoryId: '', source: '' });
  const [batchDeleteModal, setBatchDeleteModal] = useState(false);
  const [batchExportModal, setBatchExportModal] = useState({ isOpen: false, phase: 'packing', progress: 0, loadedMB: 0, totalMB: 0, count: 0 });

  const coverInputRef = useRef(null);

  const invalidateGamesCache = useCallback(() => {
    removeCachedKeys(CACHE_KEYS.gamesStats, CACHE_KEYS.gamesList);
  }, []);

  const fetchData = useCallback(async () => {
    const cachedGames = readCachedJson(CACHE_KEYS.gamesList, null);
    const cachedCats = readCachedJson(CACHE_KEYS.categoriesList, null);

    if (Array.isArray(cachedGames)) {
      setGames(cachedGames);
    }
    if (Array.isArray(cachedCats)) {
      setCategories(cachedCats);
      setLoading(false);
    } else {
      setLoading(true);
    }

    try {
      const [catsResult, gamesResult] = await Promise.all([
        loadVersionedList({
          fetchWithAuth,
          listUrl: '/api/categories',
          statsUrl: '/api/categories/stats',
          listCacheKey: CACHE_KEYS.categoriesList,
          statsCacheKey: CACHE_KEYS.categoriesStats,
          fallback: []
        }),
        loadVersionedGameList({
          fetchWithAuth,
          listUrl: '/api/games',
          statsUrl: '/api/games/stats',
          changesUrl: '/api/games/changes',
          listCacheKey: CACHE_KEYS.gamesList,
          statsCacheKey: CACHE_KEYS.gamesStats,
          fallback: []
        })
      ]);

      setCategories(Array.isArray(catsResult.data) ? catsResult.data : []);
      setGames(Array.isArray(gamesResult.data) ? gamesResult.data : []);
    } catch (e) { }
    setLoading(false);
  }, [fetchWithAuth]);

  useEffect(() => { fetchData(); }, [fetchData]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchQuery(searchVal);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchVal]);

  const searchedGames = React.useMemo(() => {
    if (!debouncedSearchQuery.trim()) return games;
    const q = debouncedSearchQuery.toLowerCase().trim();
    return games.filter(game =>
      game.name.toLowerCase().includes(q) ||
      (game.tag && game.tag.toLowerCase().includes(q))
    );
  }, [games, debouncedSearchQuery]);

  const allCount = searchedGames.length;
  const catCounts = React.useMemo(() => {
    const counts = {};
    searchedGames.forEach(game => {
      const catId = game.category_id;
      counts[catId] = (counts[catId] || 0) + 1;
    });
    return counts;
  }, [searchedGames]);

  const filteredGames = React.useMemo(() => {
    return searchedGames.filter(game =>
      selectedCategory === 'all' || game.category_id.toString() === selectedCategory
    );
  }, [searchedGames, selectedCategory]);

  const displayedGames = React.useMemo(() => {
    return filteredGames.slice(0, visibleCount);
  }, [filteredGames, visibleCount]);

  const prioritizedImportQueue = React.useMemo(() => {
    const getPriority = (item) => {
      if (item.status === 'success' && item.game?.auto_detected) return 0;
      if (item.status === 'success') return 1;
      return 2;
    };

    return [...importQueue].sort((a, b) => getPriority(a) - getPriority(b));
  }, [importQueue]);

  const autoDetectedSelectableIds = React.useMemo(() => {
    return importQueue
      .filter(item => item.status === 'success' && item.game?.auto_detected)
      .map(item => item.id);
  }, [importQueue]);

  const uncategorizedAutoDetectedSelectableIds = React.useMemo(() => {
    return importQueue
      .filter(item => item.status === 'success' && item.game?.auto_detected && (!item.game?.category_id || item.game?.category_id === 0))
      .map(item => item.id);
  }, [importQueue]);

  const visibleImportQueue = React.useMemo(() => {
    if (!showAutoDetectedOnly) return prioritizedImportQueue;
    return prioritizedImportQueue.filter(item => item.status === 'success' && item.game?.auto_detected);
  }, [prioritizedImportQueue, showAutoDetectedOnly]);

  useEffect(() => {
    setVisibleCount(20);
  }, [selectedCategory, debouncedSearchQuery]);

  const loadMoreRef = useCallback(node => {
    if (loading) return;
    if (observer.current) observer.current.disconnect();
    if (node) {
      observer.current = new IntersectionObserver(entries => {
        if (entries[0].isIntersecting) {
          setVisibleCount(prev => prev + 20);
        }
      }, { rootMargin: '100px' });
      observer.current.observe(node);
    }
  }, [loading, visibleCount, filteredGames.length]);

  const currentCategoryGameIds = React.useMemo(() => filteredGames.map(g => g.id), [filteredGames]);
  const isAllCurrentSelected = currentCategoryGameIds.length > 0 && currentCategoryGameIds.every(id => selectedIds.includes(id));

  const toggleSelectAllCurrentCategory = () => {
    if (isAllCurrentSelected) {
      setSelectedIds(prev => prev.filter(id => !currentCategoryGameIds.includes(id)));
    } else {
      setSelectedIds(prev => Array.from(new Set([...prev, ...currentCategoryGameIds])));
    }
  };

  const toggleSelection = (id) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  };

  const handleGameClick = (game) => {
    if (isLongPress.current) { isLongPress.current = false; return; }
    if (selectionMode) {
      toggleSelection(game.id);
    } else {
      openEditModal(game);
    }
  };

  const confirmBatchEdit = async () => {
    if (batchEditModal.categoryId === '') return showToast.error("请先选择一个目标分类");

    if (batchEditModal.source === 'import') {
      showToast.info("正在批量修改导入游戏的分类...");
      try {
        const gamesToUpdate = importQueue
          .filter(item => importSelectedIds.includes(item.id) && item.status === 'success' && item.game)
          .map(item => item.game);

        await Promise.all(gamesToUpdate.map(g => {
          return fetchWithAuth(`/api/games/${g.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...g, category_id: parseInt(batchEditModal.categoryId) || 0 })
          });
        }));

        setImportQueue(prev => prev.map(item => {
          if (importSelectedIds.includes(item.id) && item.game) {
            return {
              ...item,
              game: { ...item.game, category_id: parseInt(batchEditModal.categoryId) || 0 }
            };
          }
          return item;
        }));

        showToast.success("批量分类修改成功");
        setBatchEditModal({ isOpen: false, categoryId: '', source: '' });
        setImportSelectedIds([]);
        invalidateGamesCache();
        fetchData();
      } catch (e) {
        showToast.error("批量修改失败");
      }
    } else {
      showToast.info("正在批量修改...");
      try {
        await Promise.all(selectedIds.map(id => {
          const game = games.find(g => g.id === id);
          if (!game) return Promise.resolve();
          return fetchWithAuth(`/api/games/${id}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...game, category_id: parseInt(batchEditModal.categoryId) || 0 })
          });
        }));
        showToast.success("批量分类修改成功");
        setBatchEditModal({ isOpen: false, categoryId: '', source: '' });
        setSelectionMode(false);
        setSelectedIds([]);
        invalidateGamesCache();
        fetchData();
      } catch (e) {
        showToast.error("批量修改失败");
      }
    }
  };

  const scanData = async () => {
    try {
      const res = await fetchWithAuth('/api/game-data');
      if (!res.ok) throw new Error();
      setDataRows(Object.values((await res.json()).games));
    } catch { showToast.error('扫描玩家数据失败'); }
  };

  const deleteGames = async ids => {
    if (busy) return;
    setBusy(true);
    let failed = 0;
    for (const id of ids) {
      try {
        const res = await fetchWithAuth(`/api/games/${id}?purge=${purgePlayers}`, { method: 'DELETE' });
        if (!res.ok) failed++;
      } catch { failed++; }
    }
    if (failed) showToast.error(`${failed} 个游戏删除失败`);
    else showToast.success(purgePlayers ? '已删除游戏及玩家数据' : '游戏已移除，玩家数据已保留');
    setBusy(false);
    setDeleteModal({ isOpen: false });
    setBatchDeleteModal(false);
    setSelectionMode(false);
    setSelectedIds([]);
    invalidateGamesCache();
    fetchData();
  };

  const submitDataAction = async () => {
    const { kind, id, file, total } = dataAction;
    const cleaning = kind === 'purge';
    const body = new FormData();
    if (file) body.append('file', file);
    setBusy(true);
    try {
      const res = await fetchWithAuth(cleaning ? `/api/game-data/${id}/purge` : `/api/games/${id}/package?restore=${kind === 'restore'}`, {
        method: 'POST', body: cleaning ? JSON.stringify({ confirm: id, total }) : body
      });
      if (!res.ok) throw new Error((await res.json()).error);
      showToast.success(cleaning ? '已清理玩家数据' : '安装成功，游戏 ID 和玩家数据已保留');
      setDataAction(null);
      invalidateGamesCache();
      fetchData();
      if (dataRows) await scanData();
    } catch (e) { showToast.error(e.message || '操作失败'); }
    finally { setBusy(false); }
  };

  const normalizeGameType = (type) => {
    if (!type) return 'H5';
    const t = String(type).toUpperCase();
    if (t === 'H5_WEB' || t === 'WEB_PAGE' || t === 'H5_PAGE') return 'H5_WEB';
    if (t === 'WEB' || t === 'HTML5' || t === 'WEB_GAME' || t === 'H5_GAME') return 'H5';
    if (t === 'SWF' || t === 'FLASH_GAME') return 'FLASH';
    return type;
  };

  const ALL_GAME_TYPE_OPTIONS = [
    { label: 'H5 网页小游戏 (标准单屏/模拟手机框)', value: 'H5' },
    { label: 'H5 全屏网页 (整页自适应/支持滚动/无外框)', value: 'H5_WEB' },
    { label: 'Flash 游戏 (Adobe Flash SWF)', value: 'FLASH' },
    { label: 'FC (任天堂 NES)', value: 'FC' },
    { label: 'SNES/SFC (超级任天堂)', value: 'SNES' },
    { label: 'N64 (任天堂64)', value: 'N64' },
    { label: 'GB (Game Boy)', value: 'GB' },
    { label: 'GBC (Game Boy Color)', value: 'GBC' },
    { label: 'GBA (Game Boy Advance)', value: 'GBA' },
    { label: 'NDS (任天堂 DS)', value: 'NDS' },
    { label: 'VB (Virtual Boy)', value: 'VB' },
    { label: 'PS1 / PSX (PlayStation)', value: 'PSX' },
    { label: 'MD (世嘉 Mega Drive)', value: 'MD' },
    { label: 'Sega CD (世嘉光驱扩展)', value: 'SEGACD' },
    { label: 'Sega 32X (世嘉32位卡带)', value: 'SEGA32X' },
    { label: 'Sega GG (世嘉掌机 Game Gear)', value: 'GG' },
    { label: 'Sega MS (世嘉 Master System)', value: 'SMS' },
    { label: 'Sega Saturn (世嘉土星)', value: 'SATURN' },
    { label: 'Arcade (街机 - FBNeo)', value: 'ARCADE' },
    { label: 'MAME (街机 - Mame2003)', value: 'MAME' },
    { label: 'Atari 2600 (雅达利)', value: 'A2600' },
    { label: 'Atari 5200 (雅达利)', value: 'A5200' },
    { label: 'Atari 7800 (雅达利)', value: 'A7800' },
    { label: 'Atari Lynx (雅达利掌机)', value: 'LYNX' },
    { label: 'Jaguar (雅达利美洲豹)', value: 'JAGUAR' },
    { label: 'PC Engine (PCE / TG16)', value: 'PCE' },
    { label: 'PC-FX (NEC 光盘游戏机)', value: 'PCFX' },
    { label: '3DO (三洋/松下3DO)', value: '3DO' },
    { label: 'WS (万代 Wonderswan)', value: 'WS' },
    { label: 'NGP (SNK NeoGeo Pocket)', value: 'NGP' },
    { label: 'ColecoVision (科莱科游戏机)', value: 'COLECO' }
  ];

  const H5_GAME_TYPE_OPTIONS = [
    { label: 'H5 网页小游戏 (标准单屏/模拟手机框)', value: 'H5' },
    { label: 'H5 全屏网页 (整页自适应/支持滚动/无外框)', value: 'H5_WEB' }
  ];

  const getGameTypeLabel = (type) => {
    const t = normalizeGameType(type);
    const found = ALL_GAME_TYPE_OPTIONS.find(opt => opt.value === t);
    return found ? found.label : t;
  };

  const openAddModal = () => { setFormData({ name: '', mount_path: '', category_id: '', cover_path: '', cover_is_auto: 0, sort_order: 0, tag: 'default', is_landscape: 1, is_hidden: 0, game_type: 'H5' }); setIsEditing(false); setEditId(null); setShowAddModal(true); };
  const openEditModal = (game) => { setFormData({ name: game.name, mount_path: game.mount_path, category_id: game.category_id || '', cover_path: game.cover_path || '', cover_is_auto: game.cover_is_auto || 0, sort_order: game.sort_order || 0, tag: game.tag || 'default', is_landscape: game.is_landscape, is_hidden: game.is_hidden, game_type: normalizeGameType(game.game_type) }); setIsEditing(true); setEditId(game.id); setShowAddModal(true); };

  const handleCoverUpload = (e) => {
    const file = e.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const img = new Image();
        img.onload = () => {
          const MAX_WIDTH = 800;
          let width = img.width;
          let height = img.height;

          if (width > MAX_WIDTH) {
            height = Math.round((height *= MAX_WIDTH / width));
            width = MAX_WIDTH;
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');

          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, width, height);

          let compressedBase64 = '';
          try {
            compressedBase64 = canvas.toDataURL('image/webp', 0.82);
          } catch(err) {}
          if (!compressedBase64 || !compressedBase64.startsWith('data:image/webp')) {
            compressedBase64 = canvas.toDataURL('image/jpeg', 0.82);
          }
          setFormData(prev => ({ ...prev, cover_path: compressedBase64, cover_is_auto: 0 }));
        };
        img.src = event.target.result;
      };
      reader.readAsDataURL(file);
    }
    e.target.value = '';
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.name.trim() || !formData.mount_path.trim()) return showToast.error('请填写完整信息');
    if (!formData.category_id) return showToast.error('请选择分类');

    let finalFormData = { ...formData };
    if (!finalFormData.cover_path) {
      finalFormData.cover_path = generateTextCover(formData.name.trim(), formData.game_type);
      finalFormData.cover_is_auto = 1;
    }

    const res = await fetchWithAuth(isEditing ? `/api/games/${editId}` : formData.restoreId ? `/api/games?restoreId=${formData.restoreId}` : '/api/games', {
      method: isEditing ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...finalFormData, category_id: parseInt(finalFormData.category_id) || 0 })
    });

    if (res.ok) {
      showToast.success(`配置已${isEditing ? '更新' : '保存'}`);
      setShowAddModal(false);
      if (isEditing) {
        setImportQueue(prev => prev.map(item => {
          if (item.game && item.game.id === editId) {
            return {
              ...item,
              game: {
                ...item.game,
                name: finalFormData.name,
                cover_path: finalFormData.cover_path,
                cover_is_auto: finalFormData.cover_is_auto,
                category_id: parseInt(finalFormData.category_id) || 0,
                sort_order: finalFormData.sort_order,
                tag: finalFormData.tag,
                is_landscape: finalFormData.is_landscape,
                is_hidden: finalFormData.is_hidden
              }
            };
          }
          return item;
        }));
      }
      invalidateGamesCache();
      fetchData();
    } else {
      const errData = await res.json().catch(() => null);
      showToast.error(errData?.error || errData?.message || '保存失败');
    }
  };

  const renderExportBadge = (gameId) => {
    if (!exportingIds.includes(gameId)) return null;
    const progress = exportProgress[gameId];
    let text = '导出中';
    if (progress === 'packing') text = '打包中';
    else if (progress === 'saving') text = '保存中';
    else if (typeof progress === 'number') text = `下载中 ${progress}%`;

    return (
      <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-black uppercase tracking-widest border transition-all shrink-0 ${isDark
        ? 'bg-blue-500/10 text-blue-400 border-blue-500/20'
        : 'bg-blue-50 text-blue-600 border-blue-200'
        }`}>
        {text}
      </span>
    );
  };

  const handleExport = async (gameId, gameName) => {
    if (exportingIds.includes(gameId)) return showToast.info('该游戏已经在导出队列中，请稍候');

    const controller = new AbortController();
    activeExportControllers.current.set(gameId, controller);

    setExportingIds(prev => [...prev, gameId]);
    setExportProgress(prev => ({ ...prev, [gameId]: 'packing' }));
    showToast.info(`后端正在打包 ${gameName}，请保持页面常亮...`);

    try {
      const res = await fetchWithAuth(`/api/games/${gameId}/export`, {
        signal: controller.signal
      });
      if (!res.ok) throw new Error('导出请求失败');

      setExportProgress(prev => ({ ...prev, [gameId]: 0 }));

      const contentLength = res.headers.get('content-length');
      const total = contentLength ? parseInt(contentLength, 10) : 0;

      if (total > 50 * 1024 * 1024) {
        setExportProgress(prev => ({ ...prev, [gameId]: 'saving' }));
        const token = localStorage.getItem('litegame_token');
        const tokenQuery = token ? `?token=${encodeURIComponent(token)}` : '';
        const downloadUrl = `/api/games/${gameId}/export${tokenQuery}`;

        const iframe = document.createElement('iframe');
        iframe.style.display = 'none';
        iframe.src = downloadUrl;
        document.body.appendChild(iframe);
        setTimeout(() => {
          try { document.body.removeChild(iframe); } catch (e) { }
        }, 60000);
        showToast.success(`🎉 ${gameName} 超大导出文件已交由浏览器原生下载流处理！`);
        return;
      }

      let loaded = 0;
      const reader = res.body.getReader();
      const chunks = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        chunks.push(value);
        loaded += value.length;

        if (total) {
          const progress = Math.round((loaded / total) * 100);
          setExportProgress(prev => ({ ...prev, [gameId]: progress }));
        } else {
          setExportProgress(prev => ({ ...prev, [gameId]: Math.min(99, Math.round(loaded / 1024 / 1024)) }));
        }
      }

      setExportProgress(prev => ({ ...prev, [gameId]: 'saving' }));

      const blob = new Blob(chunks);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;

      const now = new Date();
      const pad = n => String(n).padStart(2, '0');
      const timeStr = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
      const safeGameName = (gameName || 'game').replace(/[/\\:*?"<>|]/g, '_');
      a.download = `${timeStr}_${safeGameName}.zip`;
      a.click();
      URL.revokeObjectURL(url);

      showToast.success(`🎉 ${gameName} 导出成功！`);
    } catch (e) {
      if (e.name === 'AbortError') {
        console.log(`Export of game ${gameId} was aborted.`);
      } else {
        showToast.error(`${gameName} 导出失败`);
      }
    } finally {
      activeExportControllers.current.delete(gameId);
      setExportingIds(prev => prev.filter(id => id !== gameId));
      setExportProgress(prev => { const np = { ...prev }; delete np[gameId]; return np; });
    }
  };

  const handleBatchExport = async () => {
    if (selectedIds.length === 0) return showToast.info('请先选择要导出的游戏');

    const count = selectedIds.length;
    setBatchExportModal({
      isOpen: true,
      phase: 'packing',
      progress: 0,
      loadedMB: 0,
      totalMB: 0,
      count: count
    });

    try {
      const res = await fetchWithAuth('/api/games/batch-export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selectedIds })
      });

      if (!res.ok) throw new Error('批量导出请求失败');

      const contentLength = res.headers.get('content-length');
      const totalBytes = contentLength ? parseInt(contentLength, 10) : 0;
      const totalMB = totalBytes ? parseFloat((totalBytes / (1024 * 1024)).toFixed(1)) : 0;

      setBatchExportModal(prev => ({
        ...prev,
        phase: 'downloading',
        totalMB: totalMB
      }));

      const reader = res.body.getReader();
      const chunks = [];
      let loadedBytes = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        chunks.push(value);
        loadedBytes += value.length;

        const loadedMB = parseFloat((loadedBytes / (1024 * 1024)).toFixed(1));
        const pct = totalBytes ? Math.min(Math.round((loadedBytes / totalBytes) * 100), 99) : 0;

        setBatchExportModal(prev => ({
          ...prev,
          progress: pct,
          loadedMB: loadedMB
        }));
      }

      setBatchExportModal(prev => ({ ...prev, phase: 'saving', progress: 100 }));

      const blob = new Blob(chunks, { type: 'application/zip' });
      const downloadUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = downloadUrl;
      const now = new Date();
      const pad = n => String(n).padStart(2, '0');
      const timeStr = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
      a.download = `${timeStr}_批量游戏导出.zip`;
      a.click();
      URL.revokeObjectURL(downloadUrl);

      showToast.success(`🎉 成功导出 ${count} 款游戏！`);
      setSelectionMode(false);
      setSelectedIds([]);
    } catch (e) {
      console.error("Batch export failed:", e);
      showToast.error('批量导出失败，请稍后重试');
    } finally {
      setBatchExportModal({ isOpen: false, phase: 'packing', progress: 0, loadedMB: 0, totalMB: 0, count: 0 });
    }
  };

  const openImportModal = () => {
    setImportQueue([]);
    setIsUploadingQueue(false);
    currentXHR.current = null;
    setShowImportModal(true);
  };

  const handleFileChange = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const newItems = files.map(file => {
      const id = Math.random().toString(36).substring(2, 9) + Date.now();
      return {
        id,
        name: file.name,
        size: file.size,
        file,
        status: 'checking',
        progress: 0,
        errorMsg: ''
      };
    });

    setImportQueue(prev => [...prev, ...newItems]);

    for (const item of newItems) {
      try {
        if (typeof JSZip === 'undefined' || !JSZip) {
          console.warn('[Import] JSZip 未加载，跳过客户端校验');
          setImportQueue(prev => prev.map(q => q.id === item.id ? { ...q, status: 'pending' } : q));
          continue;
        }
        const zip = new JSZip();
        const content = await zip.loadAsync(item.file);
        const fileNames = Object.keys(content.files);
        const hasConfig = fileNames.some(name => {
          const parts = name.replace(/\\/g, '/').split('/').filter(Boolean);
          const baseName = parts[parts.length - 1];
          return baseName === 'config.json' && !content.files[name].dir;
        });

        if (!hasConfig) {
          console.warn(`[Import] ${item.name}: 未找到 config.json，标记为 invalid`);
          setImportQueue(prev => prev.map(q => q.id === item.id ? { ...q, status: 'invalid', errorMsg: '缺失 config.json，不符合游戏包规范' } : q));
        } else {
          console.log(`[Import] ${item.name}: 校验通过`);
          setImportQueue(prev => prev.map(q => q.id === item.id ? { ...q, status: 'pending' } : q));
        }
      } catch (err) {
        console.error(`[Import] ${item.name}: 校验异常`, err);
        setImportQueue(prev => prev.map(q => q.id === item.id ? { ...q, status: 'invalid', errorMsg: '无法读取压缩包，格式不符' } : q));
      }
    }
    try { e.target.value = ''; } catch (_) { }
  };

  const handleRemoveFromQueue = (id) => {
    if (isUploadingQueue) return;
    setImportQueue(prev => prev.filter(item => item.id !== id));
  };

  const startQueueUpload = () => {
    if (isUploadingQueue) return;
    const latestQueue = importQueueRef.current;
    const pendingItems = latestQueue.filter(item => item.status === 'pending');
    if (pendingItems.length === 0) {
      showToast.error('没有符合上传条件的游戏包');
      return;
    }

    setIsUploadingQueue(true);
    let index = 0;

    const uploadNext = () => {
      const queue = importQueueRef.current;
      while (index < queue.length && queue[index].status !== 'pending') {
        index++;
      }

      if (index >= queue.length) {
        setIsUploadingQueue(false);
        currentXHR.current = null;
        invalidateGamesCache();
        fetchData();
        const autoDetectedCount = queue.filter(item => item.status === 'success' && item.game?.auto_detected).length;
        showToast.success(autoDetectedCount > 0 ? `批量导入完成，${autoDetectedCount} 个游戏使用了自动识别` : '批量导入完成');
        return;
      }

      const currentItem = queue[index];
      setImportQueue(prev => prev.map(q => q.id === currentItem.id ? { ...q, status: 'uploading', progress: 0 } : q));

      const xhr = new XMLHttpRequest();
      currentXHR.current = xhr;

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          const percent = Math.round((e.loaded / e.total) * 100);
          setImportQueue(prev => prev.map(q => q.id === currentItem.id ? { ...q, progress: percent } : q));
        }
      };

      xhr.onload = async () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const game = JSON.parse(xhr.responseText);
            let updatedGame = game;
            if (!game.cover_path) {
              const textCover = generateTextCover(game.name);
              if (textCover) {
                const saveRes = await fetchWithAuth(`/api/games/${game.id}`, {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ ...game, cover_path: textCover, cover_is_auto: 1 })
                });
                if (saveRes.ok) {
                  updatedGame = { ...game, cover_path: textCover, cover_is_auto: 1 };
                }
              }
            }
            setImportQueue(prev => prev.map(q => q.id === currentItem.id ? { ...q, status: 'success', progress: 100, game: updatedGame } : q));
          } catch (err) {
            setImportQueue(prev => prev.map(q => q.id === currentItem.id ? { ...q, status: 'error', errorMsg: '解析响应失败' } : q));
          }
        } else {
          let errMsg = '上传失败';
          try {
            const d = JSON.parse(xhr.responseText);
            errMsg = d.error || errMsg;
          } catch (e) { }
          setImportQueue(prev => prev.map(q => q.id === currentItem.id ? { ...q, status: 'error', errorMsg: errMsg } : q));
        }
        index++;
        uploadNext();
      };

      xhr.onerror = () => {
        setImportQueue(prev => prev.map(q => q.id === currentItem.id ? { ...q, status: 'error', errorMsg: '网络错误' } : q));
        index++;
        uploadNext();
      };

      const fd = new FormData();
      fd.append('file', currentItem.file);
      const token = localStorage.getItem('litegame_token');
      xhr.open('POST', '/api/games/import', true);
      xhr.withCredentials = true;
      if (token) {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }
      xhr.send(fd);
    };

    uploadNext();
  };

  const handleCloseImportModal = () => {
    if (isUploadingQueue) {
      setCloseConfirmModal({ isOpen: true, type: 'import_queue' });
    } else {
      setShowAutoDetectedOnly(false);
      setShowImportModal(false);
    }
  };

  const toggleSelectAutoDetectedItems = () => {
    if (autoDetectedSelectableIds.length === 0) return;
    const allSelected = autoDetectedSelectableIds.every(id => importSelectedIds.includes(id));
    if (allSelected) {
      setImportSelectedIds(prev => prev.filter(id => !autoDetectedSelectableIds.includes(id)));
    } else {
      setImportSelectedIds(prev => Array.from(new Set([...prev, ...autoDetectedSelectableIds])));
    }
  };

  const toggleSelectUncategorizedAutoDetectedItems = () => {
    if (uncategorizedAutoDetectedSelectableIds.length === 0) return;
    const allSelected = uncategorizedAutoDetectedSelectableIds.every(id => importSelectedIds.includes(id));
    if (allSelected) {
      setImportSelectedIds(prev => prev.filter(id => !uncategorizedAutoDetectedSelectableIds.includes(id)));
    } else {
      setImportSelectedIds(prev => Array.from(new Set([...prev, ...uncategorizedAutoDetectedSelectableIds])));
    }
  };

  const clearImportSelections = () => {
    setImportSelectedIds([]);
  };

  const getAllowedRomExtensions = (gameType) => {
    const t = String(gameType).toUpperCase();
    switch (t) {
      case 'GBA':
        return ['.gba', '.zip'];
      case 'FLASH':
        return ['.swf', '.zip'];
      case 'FC':
        return ['.nes', '.fc', '.zip'];
      case 'SNES':
        return ['.sfc', '.smc', '.zip'];
      case 'GB':
        return ['.gb', '.zip'];
      case 'GBC':
        return ['.gbc', '.zip'];
      case 'MD':
        return ['.md', '.gen', '.smd', '.zip'];
      case 'N64':
        return ['.n64', '.z64', '.zip'];
      case 'NDS':
        return ['.nds', '.zip'];
      case 'ARCADE':
        return ['.zip'];
      case 'DOS':
        return ['.zip'];
      case 'PSX':
        return ['.bin', '.cue', '.img', '.m3u', '.iso', '.chd', '.pbp', '.zip'];
      case 'SATURN':
        return ['.bin', '.cue', '.iso', '.chd', '.zip'];
      case 'SEGACD':
        return ['.bin', '.cue', '.iso', '.chd', '.zip'];
      case 'SEGA32X':
        return ['.32x', '.bin', '.zip'];
      case 'MAME':
        return ['.zip'];
      case 'PCE':
        return ['.pce', '.bin', '.cue', '.zip'];
      case 'VB':
        return ['.vb', '.bin', '.zip'];
      case '3DO':
        return ['.iso', '.bin', '.cue', '.chd', '.zip'];
      case 'A5200':
        return ['.a52', '.bin', '.zip'];
      case 'COLECO':
        return ['.col', '.bin', '.zip'];
      case 'PCFX':
        return ['.bin', '.cue', '.img', '.iso', '.zip'];
      case 'JAGUAR':
        return ['.j64', '.jag', '.bin', '.zip'];
      case 'WS':
        return ['.ws', '.wsc', '.zip'];
      case 'NGP':
        return ['.ngp', '.ngc', '.zip'];
      case 'GG':
        return ['.gg', '.zip'];
      case 'SMS':
        return ['.sms', '.zip'];
      case 'A2600':
        return ['.a26', '.zip'];
      case 'A7800':
        return ['.a78', '.zip'];
      case 'LYNX':
        return ['.lnx', '.zip'];
      default:
        return ['.zip'];
    }
  };

  const openRomImportModal = (game) => {
    setRomImportGame(game);
    setRomImportQueue([]);
    setIsUploadingRomQueue(false);
    currentRomXHR.current = null;
    setShowRomImportModal(true);
  };

  const handleRomFileChange = (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const gameType = romImportGame ? romImportGame.game_type : '';
    const allowedExtensions = getAllowedRomExtensions(gameType);

    const newItems = [];
    const duplicates = [];
    const invalidExts = [];

    files.forEach(file => {
      const ext = file.name.substring(file.name.lastIndexOf('.')).toLowerCase();
      const isDuplicate = romImportQueue.some(item => item.name === file.name);

      if (!allowedExtensions.includes(ext)) {
        invalidExts.push(file.name);
      } else if (isDuplicate) {
        duplicates.push(file.name);
      } else {
        const id = Math.random().toString(36).substring(2, 9) + Date.now();
        newItems.push({
          id,
          name: file.name,
          size: file.size,
          file,
          status: 'pending',
          progress: 0,
          errorMsg: ''
        });
      }
    });

    if (invalidExts.length > 0) {
      showToast.error(`不支持的文件格式: ${invalidExts.join(', ')}`);
    }
    if (duplicates.length > 0) {
      showToast.warning(`忽略重复文件: ${duplicates.join(', ')}`);
    }

    if (newItems.length > 0) {
      setRomImportQueue(prev => [...prev, ...newItems]);
    }

    try { e.target.value = ''; } catch (_) { }
  };

  const handleRemoveFromRomQueue = (id) => {
    if (isUploadingRomQueue) return;
    setRomImportQueue(prev => prev.filter(item => item.id !== id));
  };

  const startRomQueueUpload = () => {
    if (isUploadingRomQueue) return;
    const latestQueue = romImportQueueRef.current;
    const pendingItems = latestQueue.filter(item => item.status === 'pending');
    if (pendingItems.length === 0) {
      showToast.error('没有可上传的 ROM 文件');
      return;
    }

    setIsUploadingRomQueue(true);
    let index = 0;

    const uploadNext = () => {
      const queue = romImportQueueRef.current;
      while (index < queue.length && queue[index].status !== 'pending') {
        index++;
      }

      if (index >= queue.length) {
        setIsUploadingRomQueue(false);
        currentRomXHR.current = null;
        showToast.success('所有 ROM 导入完成');
        return;
      }

      const currentItem = queue[index];
      setRomImportQueue(prev => prev.map(q => q.id === currentItem.id ? { ...q, status: 'uploading', progress: 0 } : q));

      const xhr = new XMLHttpRequest();
      currentRomXHR.current = xhr;

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          const percent = Math.round((e.loaded / e.total) * 100);
          setRomImportQueue(prev => prev.map(q => q.id === currentItem.id ? { ...q, progress: percent } : q));
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          setRomImportQueue(prev => prev.map(q => q.id === currentItem.id ? { ...q, status: 'success', progress: 100 } : q));
        } else {
          let errMsg = '上传失败';
          try {
            const d = JSON.parse(xhr.responseText);
            errMsg = d.error || errMsg;
          } catch (e) { }
          setRomImportQueue(prev => prev.map(q => q.id === currentItem.id ? { ...q, status: 'error', errorMsg: errMsg } : q));
        }
        index++;
        uploadNext();
      };

      xhr.onerror = () => {
        setRomImportQueue(prev => prev.map(q => q.id === currentItem.id ? { ...q, status: 'error', errorMsg: '网络错误' } : q));
        index++;
        uploadNext();
      };

      const fd = new FormData();
      fd.append('file', currentItem.file);

      const token = localStorage.getItem('litegame_token');
      xhr.open('POST', `/api/games/${romImportGame.id}/roms`, true);
      xhr.withCredentials = true;
      if (token) {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }
      xhr.send(fd);
    };

    uploadNext();
  };

  const handleCloseRomImportModal = () => {
    if (isUploadingRomQueue) {
      setCloseConfirmModal({ isOpen: true, type: 'rom_queue' });
    } else {
      setShowRomImportModal(false);
    }
  };

  const confirmCloseQueueModal = () => {
    const pendingAction = pendingCloseActionRef.current;
    pendingCloseActionRef.current = null;

    if (closeConfirmModal.type === 'import_queue') {
      if (currentXHR.current) {
        currentXHR.current.abort();
      }
      setIsUploadingQueue(false);
      currentXHR.current = null;
      setShowImportModal(false);
      setShowAutoDetectedOnly(false);
      invalidateGamesCache();
      fetchData();
    } else if (closeConfirmModal.type === 'rom_queue') {
      if (currentRomXHR.current) {
        currentRomXHR.current.abort();
      }
      setIsUploadingRomQueue(false);
      currentRomXHR.current = null;
      setShowRomImportModal(false);
    } else if (closeConfirmModal.type === 'exporting') {
      activeExportControllers.current.forEach(controller => {
        try { controller.abort(); } catch (e) { }
      });
      activeExportControllers.current.clear();
      setExportingIds([]);
      setExportProgress({});
      delete window.__confirmGamesManagerClose;
    }
    setCloseConfirmModal({ isOpen: false, type: '' });
    if (typeof pendingAction === 'function') {
      setTimeout(() => pendingAction(), 0);
    }
  };

  // 长按与多选逻辑辅助
  const longPressTimer = useRef(null);
  const isLongPress = useRef(false);

  const handleTouchStart = (id) => {
    if (selectionMode) return;
    isLongPress.current = false;
    longPressTimer.current = setTimeout(() => {
      isLongPress.current = true;
      setSelectionMode(true);
      setSelectedIds([id]);
      if (navigator.vibrate) navigator.vibrate(50);
    }, 500);
  };

  const handleTouchEnd = () => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
  };

  return (
    <>
      {/* 1. Sticky 固定的头部容器，包含 SubHeader、控制栏和分类 Tabs */}
      <div className="sticky top-0 z-50 page-bar pb-2 flex-shrink-0">
        {/* 1.1 页面头部 SubHeader */}
        <div className="px-5 pt-safe-top pb-2 border-none flex items-center justify-between bg-inherit min-h-[52px]">
          {!isSearching ? (
            <>
              <div className="flex items-center gap-3">
                <button onClick={onBack} className="w-10 h-10 rounded-full flex items-center justify-center active:bg-gray-100 dark:active:bg-white/5 -ml-2"><ArrowLeft size={24} /></button>
                <h2 className="text-xl font-black tracking-tight">游戏管理</h2>
              </div>
              {!selectionMode && (
                <button
                  onClick={() => setIsSearching(true)}
                  className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-white transition-all active:scale-95 rounded-full hover:bg-black/5 dark:hover:bg-white/5 mr-1"
                >
                  <Search size={20} />
                </button>
              )}
            </>
          ) : (
            <div className="flex-1 flex items-center gap-3 animate-in fade-in slide-in-from-right-4 duration-300">
              <button
                onClick={() => {
                  setIsSearching(false);
                  setSearchVal('');
                }}
                className="w-10 h-10 rounded-full flex items-center justify-center active:bg-gray-100 dark:active:bg-white/5 -ml-2 flex-shrink-0"
              >
                <ArrowLeft size={24} />
              </button>
              <div className="flex-1 relative flex items-center">
                <Search size={14} className="absolute left-3 text-gray-400" />
                <input
                  type="text"
                  value={searchVal}
                  onChange={(e) => setSearchVal(e.target.value)}
                  placeholder="搜索游戏名称或标签..."
                  autoFocus
                  className={`w-full pl-9 pr-8 py-1.5 rounded-full text-xs font-medium border focus:outline-none transition-all ${isDark
                    ? 'bg-white/5 border-white/10 text-white focus:border-blue-500 focus:bg-white/10'
                    : 'bg-gray-100 border-black/5 text-gray-800 focus:border-blue-500 focus:bg-white'
                    }`}
                />
                {searchVal && (
                  <button
                    onClick={() => setSearchVal('')}
                    className="absolute right-3 p-0.5 text-gray-400 hover:text-gray-600 dark:hover:text-white rounded-full"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
              <button
                onClick={() => {
                  setIsSearching(false);
                  setSearchVal('');
                }}
                className="text-xs font-bold text-blue-500 px-2.5 py-1.5 rounded-full hover:bg-blue-500/5 active:scale-95 flex-shrink-0"
              >
                取消
              </button>
            </div>
          )}
        </div>

        {/* 1.2 顶部控制栏区 */}
        <div className="px-5 pb-2 flex items-center justify-between min-h-[44px] bg-inherit">
          {selectionMode ? (
            <>
              <div className="flex items-center gap-2">
                <button onClick={() => { setSelectionMode(false); setSelectedIds([]); }} className="p-2 -ml-2 text-gray-500"><X size={20} /></button>
                <span className="font-bold text-sm">已选择 {selectedIds.length} 项</span>
                <button
                  onClick={toggleSelectAllCurrentCategory}
                  className={`text-xs font-bold px-2.5 py-1 rounded-full border transition-all active:scale-95 flex items-center gap-1 ${isAllCurrentSelected
                    ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                    : 'bg-black/5 dark:bg-white/10 text-gray-700 dark:text-gray-200 border-black/5 dark:border-white/10 hover:bg-black/10'
                    }`}
                >
                  <CheckSquare size={13} />
                  {isAllCurrentSelected ? '取消全选' : '全选'}
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={handleBatchExport} className="text-emerald-600 dark:text-emerald-400 font-bold text-xs bg-emerald-500/10 px-3 py-1.5 rounded-full active:scale-95 flex items-center gap-1"><Download size={12} />导出</button>
                <button onClick={() => setBatchEditModal({ isOpen: true, categoryId: '', source: '' })} className="text-blue-500 font-bold text-xs bg-blue-500/10 px-3 py-1.5 rounded-full active:scale-95">编辑</button>
                <button onClick={() => { setPurgePlayers(false); setBatchDeleteModal(true); }} className="text-red-500 font-bold text-xs bg-red-500/10 px-3 py-1.5 rounded-full active:scale-95">删除</button>
              </div>
            </>
          ) : (
            <>
              <button onClick={scanData} className="text-xs font-bold rounded-full bg-blue-500/10 text-blue-500 px-3 py-1.5">玩家数据</button>
              <div className="flex items-center gap-2">
                <button
                  onClick={openImportModal}
                  className="flex items-center gap-1 font-bold text-xs px-3 py-1.5 rounded-full transition-all text-green-600 bg-green-500/10 active:scale-95"
                >
                  <Upload size={14} />
                  导入
                </button>

                <button onClick={openAddModal} className="flex items-center gap-1 text-blue-500 font-bold text-xs bg-blue-500/10 px-3 py-1.5 rounded-full active:scale-95"><Plus size={14} /> 新增</button>
              </div>
            </>
          )}
        </div>

        {/* 1.3 分类切换 Tabs */}
        {!selectionMode && (
          <div className="px-5 pb-2 flex gap-2 overflow-x-auto no-scrollbar bg-inherit">
            <button
              onClick={() => setSelectedCategory('all')}
              className={`px-4 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5 ${selectedCategory === 'all'
                ? 'bg-blue-600 text-white shadow-md'
                : 'bg-gray-200 dark:bg-white/10 text-gray-500 dark:text-gray-400'
                }`}
            >
              全部 <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${selectedCategory === 'all' ? 'bg-white/20 text-white' : 'bg-black/10 dark:bg-white/10 text-gray-500 dark:text-gray-400'}`}>{allCount}</span>
            </button>
            {categories.map(c => {
              const count = catCounts[c.id] || 0;
              return (
                <button
                  key={c.id}
                  onClick={() => setSelectedCategory(c.id.toString())}
                  className={`px-4 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5 ${selectedCategory === c.id.toString()
                    ? 'bg-blue-600 text-white shadow-md'
                    : 'bg-gray-200 dark:bg-white/10 text-gray-500 dark:text-gray-400'
                    }`}
                >
                  {c.name} <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${selectedCategory === c.id.toString() ? 'bg-white/20 text-white' : 'bg-black/10 dark:bg-white/10 text-gray-500 dark:text-gray-400'}`}>{count}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 2. 列表区 */}
      <div className="px-5 pb-5 space-y-4">
        {loading ? <div className="text-center py-10 text-gray-500 text-xs">加载中...</div> : displayedGames.map(game => {
          const isDeprecated = isDeprecatedType(game.game_type);
          return (
          <div
            key={game.id}
            onMouseDown={() => { if (!isDeprecated) handleTouchStart(game.id); }} onMouseUp={handleTouchEnd} onMouseLeave={handleTouchEnd}
            onTouchStart={() => { if (!isDeprecated) handleTouchStart(game.id); }} onTouchEnd={handleTouchEnd}
            onClick={() => { if (!isDeprecated) handleGameClick(game); }}
            className={`p-4 rounded-2xl flex items-center justify-between border transition-all relative overflow-hidden ${
              isDeprecated 
                ? 'opacity-40 grayscale bg-gray-500/10 cursor-not-allowed border-dashed border-red-500/30'
                : exportingIds.includes(game.id)
                  ? 'border-blue-500/30 pointer-events-none cursor-pointer'
                  : (selectionMode && selectedIds.includes(game.id) ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20 cursor-pointer' : `border-black/5 dark:border-white/5 ${isDark ? 'bg-white/5' : 'bg-white'} cursor-pointer`)
              } ${game.is_hidden && !isDeprecated ? 'opacity-50' : ''}`}
          >
            {/* 水流进度条背景层 */}
            {exportingIds.includes(game.id) && (
              <div
                className="absolute top-0 left-0 bottom-0 bg-gradient-to-r from-blue-500/10 to-blue-500/25 dark:from-blue-500/15 dark:to-blue-500/30 transition-all duration-300 ease-out z-0"
                style={{ width: `${exportProgress[game.id] || 0}%` }}
              />
            )}

            <div className="flex items-center gap-3 overflow-hidden pointer-events-none relative z-10 flex-1 min-w-0 pr-2">
              <div className="w-10 h-10 rounded-xl shrink-0 relative overflow-hidden bg-gradient-to-br from-indigo-500/10 to-purple-500/10 flex items-center justify-center">
                <Gamepad2 className="absolute w-5 h-5 text-indigo-500/40" />
                {game.cover_path && (
                  <img
                    src={getAuthenticatedUrl(game.cover_path)}
                    className="absolute inset-0 w-full h-full object-cover z-10 bg-white dark:bg-[#1C1C1E]"
                    loading="lazy"
                    decoding="async"
                    onError={e => { e.target.style.display = 'none'; }}
                  />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-bold text-sm truncate">{game.name}</span>
                  {game.netplay_enabled && <span className="shrink-0 rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">可联机</span>}
                  {renderExportBadge(game.id)}
                  {game.is_hidden === 1 && !isDeprecated && <EyeOff size={12} className="text-gray-400 shrink-0" />}
                </div>
                <div className="text-[10px] text-gray-500 font-medium uppercase flex items-center gap-1.5 mt-0.5">
                  {isDeprecated ? (
                    <span className="text-[9px] font-black text-rose-500 bg-rose-500/10 border border-rose-500/20 px-1.5 py-0.5 rounded-full leading-none shrink-0">
                      ⛔ Java 核心已移除 (已置灰 · 仅可删除)
                    </span>
                  ) : (
                    <>
                      <span>{categories.find(c => c.id === game.category_id)?.name || '未知分类'} · {game.tag.toUpperCase()}</span>
                      {(!game.category_id || game.category_id === 0) && (
                        <span className="text-[9px] font-bold text-amber-500 bg-amber-500/10 px-1.5 py-0.5 rounded-full leading-none shrink-0">⚠️ 缺少分类</span>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>

            {!selectionMode && (
              <div className="flex items-center gap-1 relative z-10">
                {isDeprecated ? (
                  <button 
                    onClick={(e) => { e.stopPropagation(); setPurgePlayers(false); setDeleteModal({ isOpen: true, id: game.id, name: game.name }); }}
                    className="px-3 py-1.5 text-xs font-bold text-red-500 bg-red-500/10 hover:bg-red-500 hover:text-white rounded-xl transition-all active:scale-95 flex items-center gap-1"
                    title="彻底删除此废弃游戏"
                  >
                    <Trash2 size={14} /> 删除
                  </button>
                ) : (
                  <>
                    {(game.netplay_enabled || normalizeGameType(game.game_type) === 'H5') && (
                      <button type="button" title="导入新版 ZIP，保留游戏 ID 和玩家数据"
                        className="rounded-full bg-blue-500/10 px-2.5 py-1.5 text-blue-500 text-xs font-bold shrink-0"
                        onClick={e => {
                          e.stopPropagation();
                          packageTarget.current = { kind: 'update', id: game.id, name: game.name };
                          packagePicker.current.value = '';
                          packagePicker.current.click();
                        }}>更新</button>
                    )}
                    {!['H5', 'H5_WEB'].includes(normalizeGameType(game.game_type)) && (
                      <button
                        onClick={(e) => { e.stopPropagation(); openRomImportModal(game); }}
                        className="p-2 text-gray-400 hover:text-green-500"
                        title="导入 ROM 游戏文件"
                      >
                        <Upload size={18} />
                      </button>
                    )}
                    <button
                      onClick={(e) => { e.stopPropagation(); handleExport(game.id, game.name); }}
                      className={`p-2 transition-colors relative ${exportingIds.includes(game.id) ? 'text-green-500 pointer-events-none' : 'text-gray-400 hover:text-green-500'}`}
                    >
                      {exportingIds.includes(game.id) ? (
                        <Loader2 size={18} className="animate-spin" />
                      ) : (
                        <FolderDown size={18} />
                      )}
                    </button>
                    <button onClick={(e) => { e.stopPropagation(); openEditModal(game); }} className="p-2 text-gray-400 hover:text-blue-500"><Edit size={18} /></button>
                    <button onClick={(e) => { e.stopPropagation(); setPurgePlayers(false); setDeleteModal({ isOpen: true, id: game.id, name: game.name }); }} className="p-2 text-red-500/50 hover:text-red-500"><Trash2 size={18} /></button>
                  </>
                )}
              </div>
            )}
            {selectionMode && (
              <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center relative z-10 ${selectedIds.includes(game.id) ? 'bg-blue-500 border-blue-500' : 'border-gray-300 dark:border-gray-600'}`}>
                {selectedIds.includes(game.id) && <Check size={12} className="text-white" />}
              </div>
            )}
          </div>
          );
        })}

        {visibleCount < filteredGames.length && (
          <div ref={loadMoreRef} className="py-4 flex justify-center text-gray-400"><Loader2 size={20} className="animate-spin" /></div>
        )}
      </div>

      <input hidden type="file" accept=".zip,application/zip" ref={packagePicker}
        onChange={e => {
          const file = e.target.files?.[0];
          if (file && packageTarget.current) setDataAction({ ...packageTarget.current, file });
        }} />
      {/* 所有的模态弹窗 */}
      <CustomModal isOpen={deleteModal.isOpen || batchDeleteModal}
        title={batchDeleteModal ? `删除选中的 ${selectedIds.length} 个游戏` : `删除「${deleteModal.name}」`}
        onClose={() => { if (!busy) { setDeleteModal({ isOpen: false }); setBatchDeleteModal(false); } }}
        onConfirm={() => deleteGames(batchDeleteModal ? selectedIds : [deleteModal.id])}
        confirmDisabled={busy} confirmText={busy ? '处理中…' : purgePlayers ? '彻底删除' : '保留数据并删除'} confirmColor="bg-red-500">
        <p className="text-sm">将结束在线对局并移除托管的游戏文件。外部挂载目录不会被删除。更新版本请使用“更新”。</p>
        <label className="flex gap-2 my-4 font-bold text-sm"><input type="checkbox" checked={purgePlayers} disabled={busy} onChange={e => setPurgePlayers(e.target.checked)} />同时清除所有玩家数据</label>
        <p className={purgePlayers ? 'text-red-500 text-xs' : 'text-gray-500 text-xs'}>
          {purgePlayers ? '云存档、好友、排名、互动和战绩等将永久删除。独立备份不受影响。' : '可在“玩家数据”中按原 ID 恢复。普通导入会创建新 ID。'}
        </p>
      </CustomModal>

      <CustomModal isOpen={!!dataRows && !dataAction} title="已移除游戏的玩家数据" maxWidth="max-w-lg"
        onClose={() => setDataRows(null)} onConfirm={scanData} confirmText="重新扫描">
        <p className="text-xs text-gray-500 mb-4">保留数据与历史残留分开标注。恢复前请核对游戏身份，避免其他游戏读取原有存档。</p>
        {dataRows?.length === 0 && <p className="text-sm">没有发现待处理数据。</p>}
        {dataRows?.map(row => <div key={row.id} className="border-t border-gray-400/20 py-3">
          <p className="font-bold text-sm">{row.name || '历史残留'} · ID {row.id} · {row.total} 条{row.name && ' · 已保留'}</p>
          <div className="text-xs text-gray-500 my-2">{Object.entries(row.counts).map(([key,n]) =>
            <span className="inline-block mr-3" key={key}>{{scores:'排行榜',saves:'游戏存档',cloud:'用户云存档',legacy:'旧存档键',results:'战绩',profiles:'公开资料',friends:'好友',interactions:'互动',daily:'每日记录',broadcasts:'广播',romStats:'ROM 统计'}[key]} {n}</span>)}</div>
          <div className="flex gap-4 text-xs font-bold">
            {row.name && normalizeGameType(row.gameType)==='H5' && <button className="text-blue-500" onClick={() => setDataAction({...row,kind:'restore'})}>上传原游戏恢复</button>}
            {row.name && <button className="text-blue-500" onClick={() => {
              setDataRows(null);
              openAddModal();
              setFormData(prev => ({...prev,name:row.name,game_type:row.gameType || 'H5',restoreId:row.id}));
            }}>重新挂载</button>}
            <button className="text-red-500" onClick={() => setDataAction({...row,kind:'purge'})}>清理数据</button>
          </div>
        </div>)}
      </CustomModal>

      <CustomModal isOpen={!!dataAction} title={{update:'更新 H5 游戏包',restore:'恢复原游戏',purge:'永久清除数据'}[dataAction?.kind]}
        onClose={() => !busy && setDataAction(null)} onConfirm={submitDataAction}
        confirmDisabled={busy || (dataAction?.kind !== 'purge' && !dataAction?.file)}
        confirmColor={dataAction?.kind === 'purge' ? 'bg-red-500' : 'bg-blue-600'}
        confirmText={busy ? '处理中…' : dataAction?.kind === 'purge' ? '永久清除' : dataAction?.kind === 'update' ? '确认更新' : '确认安装'}>
        <p className="font-bold text-sm">{dataAction?.name || '历史残留'} · ID {dataAction?.id}</p>
        {dataAction?.kind === 'purge' ? <p className="text-red-500 text-sm mt-3">将删除全部 {dataAction.total} 条关联记录并取消保留。此操作无法撤销。</p> :
        dataAction?.kind === 'update' ? <>
          <p className="mt-3 break-all rounded-xl bg-blue-500/10 p-3 text-sm font-bold">{dataAction.file.name}</p>
          <p className="mt-3 text-sm">请确认这是同一游戏的新版导入包。验证并解压成功后，将结束当前对局、切换到新版本并清理旧版托管文件。</p>
          <p className="mt-2 text-xs text-gray-500">保留原 ID、分类、存档和玩家数据。外部挂载改为平台托管，外部文件不删除。</p>
        </> :
        <><p className="my-3 text-sm">请选择同一游戏的 ZIP 包。安装后沿用原 ID 和玩家数据，结束当前联机。外部挂载将切换为平台托管，外部文件不变。</p>
        <input type="file" accept=".zip" disabled={busy} className="text-sm w-full" onChange={e => setDataAction({...dataAction,file:e.target.files[0]})} /></>}
      </CustomModal>

      <CustomModal isOpen={batchEditModal.isOpen} title="批量修改分类" onClose={() => setBatchEditModal({ isOpen: false, categoryId: '' })} onConfirm={confirmBatchEdit}>
        <CustomSelect
          isDark={isDark}
          value={batchEditModal.categoryId}
          onChange={val => setBatchEditModal({ ...batchEditModal, categoryId: val })}
          placeholder="请选择目标分类..."
          options={categories.map(c => ({ label: c.name, value: c.id }))}
        />
      </CustomModal>

      <CustomModal
        isOpen={closeConfirmModal.isOpen}
        title={closeConfirmModal.type === 'exporting' ? '确认中断导出' : '确认取消上传'}
        onClose={() => {
          pendingCloseActionRef.current = null;
          setCloseConfirmModal({ isOpen: false, type: '' });
        }}
        onConfirm={confirmCloseQueueModal}
        confirmText={closeConfirmModal.type === 'exporting' ? '确认中断' : '确认取消'}
        confirmColor="bg-red-500"
      >
        <p className="text-sm font-bold text-red-500">
          {closeConfirmModal.type === 'exporting'
            ? '当前仍有游戏导出任务在进行中，返回后会中断导出流程。确定继续吗？'
            : closeConfirmModal.type === 'rom_queue'
              ? '正在导入 ROM 文件，关闭后会取消当前以及剩余上传任务。确定继续吗？'
              : '正在导入游戏包，关闭后会取消当前以及剩余上传任务。确定继续吗？'}
        </p>
      </CustomModal>

      {/* 批量导入弹窗 */}
      {showImportModal && (
        <div 
          className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-200 cursor-pointer"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              handleCloseImportModal();
            }
          }}
        >
          <div 
            className={`w-full max-w-xl rounded-[16px] shadow-2xl flex flex-col max-h-[85vh] overflow-hidden border border-black/5 dark:border-white/5 cursor-default ${isDark ? 'bg-[#1C1C1E]' : 'bg-white'}`}
            onClick={(e) => e.stopPropagation()}
          >

            {/* Header */}
            <div className={`p-6 border-b flex justify-between items-center flex-shrink-0 bg-inherit ${isDark ? 'border-white/5' : 'border-black/5'}`}>
              <h3 className="text-xl font-black">批量导入游戏包</h3>
              <button
                onClick={handleCloseImportModal}
                className="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/5 transition-all text-gray-400 hover:text-gray-600 dark:hover:text-white"
              >
                <X size={24} />
              </button>
            </div>

            {/* Selector Area */}
            <div className={`p-6 border-b flex-shrink-0 flex items-center justify-between gap-3 ${isDark ? 'border-white/5 bg-white/5' : 'border-black/5 bg-gray-50'}`}>
              <div>
                <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">请选择游戏包 (.zip)</p>
                <p className="text-[10px] text-gray-500 font-medium mt-1">压缩包根目录必须包含 config.json 配置文件</p>
                {importQueue.length > 0 && (
                  <div className="mt-3 flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setShowAutoDetectedOnly(prev => !prev)}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-bold transition-all ${showAutoDetectedOnly
                        ? 'bg-emerald-500 text-white'
                        : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
                        }`}
                    >
                      {showAutoDetectedOnly ? '显示全部' : '仅看自动识别项'}
                    </button>
                    <span className="text-[10px] text-gray-500 font-medium">
                      自动识别 {autoDetectedSelectableIds.length} 项
                    </span>
                  </div>
                )}
              </div>
              <button
                type="button"
                disabled={isUploadingQueue}
                onClick={() => {
                  const input = document.createElement('input');
                  input.type = 'file';
                  input.multiple = true;
                  input.accept = '.zip';
                  input.onchange = handleFileChange;
                  input.click();
                }}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${isUploadingQueue
                  ? 'bg-gray-400 cursor-not-allowed opacity-50 text-white'
                  : 'bg-blue-600 text-white shadow-md active:scale-95'
                  }`}
              >
                添加
              </button>
            </div>

            {/* File List Area */}
            <div className="flex-1 overflow-y-auto p-6 space-y-3 no-scrollbar min-h-[200px]">
              {importQueue.length === 0 ? (
                <div className={`flex flex-col items-center justify-center py-12 text-gray-400 text-sm font-bold border-2 border-dashed rounded-2xl ${isDark ? 'border-white/5' : 'border-black/5'}`}>
                  <Upload size={36} className="mb-2 opacity-50" />
                  暂无待上传游戏包，请点击上方“添加”
                </div>
              ) : visibleImportQueue.length === 0 ? (
                <div className={`flex flex-col items-center justify-center py-12 text-gray-400 text-sm font-bold border-2 border-dashed rounded-2xl ${isDark ? 'border-white/5' : 'border-black/5'}`}>
                  <Check size={36} className="mb-2 opacity-50" />
                  当前没有自动识别成功的游戏包
                </div>
              ) : (
                visibleImportQueue.map((item) => {
                  const sizeMB = (item.size / (1024 * 1024)).toFixed(2) + ' MB';
                  return (
                    <div
                      key={item.id}
                      className={`p-4 rounded-2xl border flex flex-col gap-2 ${item.status === 'invalid'
                        ? 'border-red-500/20 bg-red-500/5'
                        : item.status === 'error'
                          ? 'border-red-500/20 bg-red-500/5'
                          : item.status === 'success' && item.game?.auto_detected
                            ? 'border-emerald-500/30 bg-emerald-500/10'
                            : item.status === 'success'
                              ? 'border-green-500/20 bg-green-500/5'
                              : isDark ? 'border-white/5 bg-white/5' : 'border-black/5 bg-gray-50'
                        }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center min-w-0 flex-1 pr-4">
                          {item.status === 'success' && (
                            <input
                              type="checkbox"
                              checked={importSelectedIds.includes(item.id)}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setImportSelectedIds(prev => [...prev, item.id]);
                                } else {
                                  setImportSelectedIds(prev => prev.filter(id => id !== item.id));
                                }
                              }}
                              className="w-4 h-4 rounded text-blue-600 cursor-pointer mr-2 flex-shrink-0"
                            />
                          )}
                          <div className="min-w-0">
                            <div className="font-bold text-sm truncate">{item.name}</div>
                            <div className="text-[10px] text-gray-400 font-mono mt-0.5">{sizeMB}</div>
                            {item.status === 'success' && item.game?.auto_detect_reason && (
                              <div className="mt-1 flex items-center gap-1.5 min-w-0">
                                <span className="text-[10px] font-black text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 px-1.5 py-0.5 rounded uppercase tracking-tight shrink-0">
                                  自动识别
                                </span>
                                <div className="text-[10px] text-emerald-600 dark:text-emerald-400 truncate">
                                  {item.game.auto_detect_reason}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-3 flex-shrink-0">
                          {item.status === 'checking' && (
                            <span className="text-[10px] font-black text-gray-500 bg-gray-500/10 px-2 py-0.5 rounded uppercase tracking-tighter animate-pulse">
                              校验中...
                            </span>
                          )}
                          {(item.status === 'pending' || item.status === 'checking') && (
                            <button
                              disabled={isUploadingQueue}
                              onClick={() => handleRemoveFromQueue(item.id)}
                              className="text-gray-400 hover:text-red-500 disabled:opacity-30 disabled:pointer-events-none p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5"
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                          {item.status === 'invalid' && (
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-black text-red-500 bg-red-500/10 px-2 py-0.5 rounded uppercase tracking-tighter">
                                {item.errorMsg || '格式不符'}
                              </span>
                              <button
                                disabled={isUploadingQueue}
                                onClick={() => handleRemoveFromQueue(item.id)}
                                className="text-gray-400 hover:text-red-500 disabled:opacity-30 disabled:pointer-events-none p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5"
                              >
                                <Trash2 size={16} />
                              </button>
                            </div>
                          )}
                          {item.status === 'uploading' && (
                            <span className="text-[10px] font-black text-blue-500 bg-blue-500/10 px-2 py-0.5 rounded uppercase tracking-tighter animate-pulse">
                              传输中 {item.progress}%
                            </span>
                          )}
                          {item.status === 'success' && (
                            <div className="flex items-center gap-2">
                              {(!item.game?.category_id || item.game?.category_id === 0) && (
                                <span className="text-[10px] font-black text-red-500 bg-red-500/10 px-2 py-0.5 rounded uppercase tracking-tighter animate-pulse">
                                  ⚠️ 缺少分类
                                </span>
                              )}
                              <span className="text-[10px] font-black text-green-600 dark:text-green-400 bg-green-500/10 px-2 py-0.5 rounded uppercase tracking-tighter flex items-center gap-0.5">
                                <Check size={10} /> 成功
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditModal(item.game);
                                }}
                                className="px-2.5 py-1 text-[11px] font-bold text-blue-600 bg-blue-500/10 hover:bg-blue-500/20 active:scale-95 transition-all rounded-lg"
                              >
                                {item.game?.auto_detected ? '校正类型' : '编辑'}
                              </button>
                            </div>
                          )}
                          {item.status === 'error' && (
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-black text-red-500 bg-red-500/10 px-2 py-0.5 rounded uppercase tracking-tighter">
                                失败: {item.errorMsg}
                              </span>
                              <button
                                disabled={isUploadingQueue}
                                onClick={() => handleRemoveFromQueue(item.id)}
                                className="text-gray-400 hover:text-red-500 disabled:opacity-30 disabled:pointer-events-none p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5"
                              >
                                <Trash2 size={16} />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      {item.status === 'uploading' && (
                        <div className="w-full bg-gray-200 dark:bg-white/10 h-1.5 rounded-full overflow-hidden">
                          <div
                            className="bg-blue-600 h-full transition-all duration-150 rounded-full"
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer */}
            <div className={`p-6 border-t flex justify-end gap-3 items-center flex-shrink-0 ${isDark ? 'border-white/5' : 'border-black/5'}`}>
              {autoDetectedSelectableIds.length > 0 && (
                <button
                  type="button"
                  onClick={toggleSelectAutoDetectedItems}
                  className="px-5 py-3 rounded-2xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-bold text-xs active:scale-95 transition-all hover:bg-emerald-500/20"
                >
                  {autoDetectedSelectableIds.every(id => importSelectedIds.includes(id)) ? '取消自动识别项' : `选中自动识别项 (${autoDetectedSelectableIds.length})`}
                </button>
              )}
              {uncategorizedAutoDetectedSelectableIds.length > 0 && (
                <button
                  type="button"
                  onClick={toggleSelectUncategorizedAutoDetectedItems}
                  className="px-5 py-3 rounded-2xl bg-amber-500/10 text-amber-700 dark:text-amber-300 font-bold text-xs active:scale-95 transition-all hover:bg-amber-500/20"
                >
                  {uncategorizedAutoDetectedSelectableIds.every(id => importSelectedIds.includes(id)) ? '取消未分类自动识别项' : `只选未分类自动识别项 (${uncategorizedAutoDetectedSelectableIds.length})`}
                </button>
              )}
              {importSelectedIds.length > 0 && (
                <button
                  type="button"
                  onClick={clearImportSelections}
                  className="px-5 py-3 rounded-2xl bg-gray-500/10 text-gray-600 dark:text-gray-300 font-bold text-xs active:scale-95 transition-all hover:bg-gray-500/20"
                >
                  取消全部已选
                </button>
              )}
              {importSelectedIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setBatchEditModal({ isOpen: true, categoryId: '', source: 'import' })}
                  className="px-5 py-3 rounded-2xl bg-blue-500/10 text-blue-600 font-bold text-xs active:scale-95 transition-all hover:bg-blue-500/20 mr-auto"
                >
                  批量修改分类 ({importSelectedIds.length})
                </button>
              )}
              <button
                onClick={handleCloseImportModal}
                className="px-6 py-3 rounded-2xl bg-gray-100 dark:bg-white/5 font-bold text-sm active:scale-95 transition-transform"
              >
                {isUploadingQueue ? '取消并关闭' : '关闭'}
              </button>
              <button
                disabled={isUploadingQueue || importQueue.some(item => item.status === 'checking') || importQueue.filter(item => item.status === 'pending').length === 0}
                onClick={startQueueUpload}
                className={`px-8 py-3 rounded-2xl text-white font-bold text-sm shadow-lg active:scale-95 transition-all ${isUploadingQueue || importQueue.some(item => item.status === 'checking') || importQueue.filter(item => item.status === 'pending').length === 0
                  ? 'bg-gray-400 cursor-not-allowed opacity-50'
                  : 'bg-green-600 hover:bg-green-700'
                  }`}
              >
                {isUploadingQueue ? '正在上传中...' : importQueue.some(item => item.status === 'checking') ? '正在校验中...' : '开始上传'}
              </button>
            </div>

          </div>
        </div>
      )}

      {/* 单个模拟器游戏 ROM 导入弹窗 */}
      {showRomImportModal && romImportGame && (
        <div 
          className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-200 cursor-pointer"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              handleCloseRomImportModal();
            }
          }}
        >
          <div 
            className={`w-full max-w-xl rounded-[16px] shadow-2xl flex flex-col max-h-[85vh] overflow-hidden border border-black/5 dark:border-white/5 cursor-default ${isDark ? 'bg-[#1C1C1E]' : 'bg-white'}`}
            onClick={(e) => e.stopPropagation()}
          >

            {/* Header */}
            <div className={`p-6 border-b flex justify-between items-center flex-shrink-0 bg-inherit ${isDark ? 'border-white/5' : 'border-black/5'}`}>
              <h3 className="text-xl font-black">[{getGameTypeLabel(romImportGame.game_type)}] 导入 ROM 游戏包</h3>
              <button
                onClick={handleCloseRomImportModal}
                className="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/5 transition-all text-gray-400 hover:text-gray-600 dark:hover:text-white"
              >
                <X size={24} />
              </button>
            </div>

            {/* Selector Area */}
            <div className={`p-6 border-b flex-shrink-0 flex items-center justify-between ${isDark ? 'border-white/5 bg-white/5' : 'border-black/5 bg-gray-50'}`}>
              <div>
                <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">请选择 ROM 文件 ({getAllowedRomExtensions(romImportGame.game_type).join(', ')})</p>
                <p className="text-[10px] text-gray-500 font-medium mt-1">支持导入多个文件，已导入的 ROM 文件将覆盖同名文件</p>
              </div>
              <button
                type="button"
                disabled={isUploadingRomQueue}
                onClick={() => {
                  const input = document.createElement('input');
                  input.type = 'file';
                  input.multiple = true;
                  input.accept = getAllowedRomExtensions(romImportGame.game_type).join(',');
                  input.onchange = handleRomFileChange;
                  input.click();
                }}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${isUploadingRomQueue
                  ? 'bg-gray-400 cursor-not-allowed opacity-50 text-white'
                  : 'bg-blue-600 text-white shadow-md active:scale-95'
                  }`}
              >
                添加
              </button>
            </div>

            {/* File List Area */}
            <div className="flex-1 overflow-y-auto p-6 space-y-3 no-scrollbar min-h-[200px]">
              {romImportQueue.length === 0 ? (
                <div className={`flex flex-col items-center justify-center py-12 text-gray-400 text-sm font-bold border-2 border-dashed rounded-2xl ${isDark ? 'border-white/5' : 'border-black/5'}`}>
                  <Upload size={36} className="mb-2 opacity-50" />
                  暂无待上传 ROM 文件，请点击上方“添加”
                </div>
              ) : (
                romImportQueue.map((item) => {
                  const sizeMB = (item.size / (1024 * 1024)).toFixed(2) + ' MB';
                  return (
                    <div
                      key={item.id}
                      className={`p-4 rounded-2xl border flex flex-col gap-2 ${item.status === 'invalid'
                        ? 'border-red-500/20 bg-red-500/5'
                        : item.status === 'error'
                          ? 'border-red-500/20 bg-red-500/5'
                          : item.status === 'success'
                            ? 'border-green-500/20 bg-green-500/5'
                            : isDark ? 'border-white/5 bg-white/5' : 'border-black/5 bg-gray-50'
                        }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center min-w-0 flex-1 pr-4">
                          <div className="min-w-0">
                            <div className="font-bold text-sm truncate">{item.name}</div>
                            <div className="text-[10px] text-gray-400 font-mono mt-0.5">{sizeMB}</div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 flex-shrink-0">
                          {item.status === 'pending' && (
                            <button
                              disabled={isUploadingRomQueue}
                              onClick={() => handleRemoveFromRomQueue(item.id)}
                              className="text-gray-400 hover:text-red-500 disabled:opacity-30 disabled:pointer-events-none p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5"
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                          {item.status === 'uploading' && (
                            <span className="text-[10px] font-black text-blue-500 bg-blue-500/10 px-2 py-0.5 rounded uppercase tracking-tighter animate-pulse">
                              传输中 {item.progress}%
                            </span>
                          )}
                          {item.status === 'success' && (
                            <span className="text-[10px] font-black text-green-600 dark:text-green-400 bg-green-500/10 px-2 py-0.5 rounded uppercase tracking-tighter flex items-center gap-0.5">
                              <Check size={10} /> 成功
                            </span>
                          )}
                          {item.status === 'error' && (
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-black text-red-500 bg-red-500/10 px-2 py-0.5 rounded uppercase tracking-tighter">
                                失败: {item.errorMsg}
                              </span>
                              <button
                                disabled={isUploadingRomQueue}
                                onClick={() => handleRemoveFromRomQueue(item.id)}
                                className="text-gray-400 hover:text-red-500 disabled:opacity-30 disabled:pointer-events-none p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5"
                              >
                                <Trash2 size={16} />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      {item.status === 'uploading' && (
                        <div className="w-full bg-gray-200 dark:bg-white/10 h-1.5 rounded-full overflow-hidden">
                          <div
                            className="bg-blue-600 h-full transition-all duration-150 rounded-full"
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer */}
            <div className={`p-6 border-t flex justify-end gap-3 items-center flex-shrink-0 ${isDark ? 'border-white/5' : 'border-black/5'}`}>
              <button
                onClick={handleCloseRomImportModal}
                className="px-6 py-3 rounded-2xl bg-gray-100 dark:bg-white/5 font-bold text-sm active:scale-95 transition-transform"
              >
                {isUploadingRomQueue ? '取消并关闭' : '关闭'}
              </button>
              <button
                disabled={isUploadingRomQueue || romImportQueue.filter(item => item.status === 'pending').length === 0}
                onClick={startRomQueueUpload}
                className={`px-8 py-3 rounded-2xl text-white font-bold text-sm shadow-lg active:scale-95 transition-all ${isUploadingRomQueue || romImportQueue.filter(item => item.status === 'pending').length === 0
                  ? 'bg-gray-400 cursor-not-allowed opacity-50'
                  : 'bg-green-600 hover:bg-green-700'
                  }`}
              >
                {isUploadingRomQueue ? '正在上传中...' : '开始上传'}
              </button>
            </div>

          </div>
        </div>
      )}

      {showAddModal && (
        <div 
          className="fixed inset-0 z-[250] bg-black/60 backdrop-blur-sm flex items-center justify-center p-5 overflow-y-auto animate-in fade-in duration-200 cursor-pointer"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowAddModal(false);
            }
          }}
        >
          <div 
            className={`w-full max-w-sm rounded-[16px] shadow-2xl ${isDark ? 'bg-[#1C1C1E]' : 'bg-white'} my-10 relative cursor-default`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 border-b border-black/5 dark:border-white/5 flex justify-between items-center sticky top-0 bg-inherit z-10 rounded-t-[16px]">
              <h3 className="font-black text-lg">{isEditing ? '编辑配置' : formData.restoreId ? `恢复游戏 ID ${formData.restoreId}` : '新增配置'}</h3>
              <button onClick={() => setShowAddModal(false)} className="text-gray-400"><X size={24} /></button>
            </div>
            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div onClick={() => coverInputRef.current?.click()} className={`relative w-full h-32 rounded-2xl overflow-hidden flex flex-col items-center justify-center border-2 border-dashed cursor-pointer group transition-all ${isDark ? 'border-white/10 bg-white/5' : 'border-gray-300 bg-gray-50'}`}>
                {formData.cover_path ? (
                  <><img src={getAuthenticatedUrl(formData.cover_path)} className="w-full h-full object-cover" /><div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white text-sm z-20"><Upload size={16} className="mr-1" /> 替换封面</div></>
                ) : formData.name ? (
                  <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-indigo-500 to-purple-600 relative text-white">
                    <div className="absolute inset-0 border-[3px] border-white/20 m-3"></div>
                    <div className="absolute inset-0 border border-white/10 m-2"></div>
                    <span className="font-black text-xl tracking-wide drop-shadow-md text-center max-w-full truncate px-4 select-none">
                      {formData.name.slice(0, 4)}
                    </span>
                    <span className="text-[10px] font-mono text-white/45 mt-2 tracking-widest select-none">LITE GAME</span>
                    <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white text-sm z-20"><Upload size={16} className="mr-1" /> 上传封面</div>
                  </div>
                ) : (
                  <><Upload size={24} className="text-gray-400 mb-1" /><span className="text-xs font-bold text-gray-500">上传封面 (可选)</span></>
                )}
                <input type="file" ref={coverInputRef} hidden accept="image/*" onChange={handleCoverUpload} />
              </div>

              <input type="text" placeholder="游戏名称" required value={formData.name} onChange={e => setFormData({ ...formData, name: e.target.value })} className="w-full bg-gray-100 dark:bg-white/5 rounded-2xl px-4 py-3 text-sm font-bold outline-none" />

              <div className="space-y-1">
                <span className="text-[10px] text-gray-500 font-bold px-1">游戏类型</span>
                {(() => {
                  const currentNormType = normalizeGameType(formData.game_type);
                  const isH5Family = currentNormType === 'H5' || currentNormType === 'H5_WEB';
                  const availableOptions = isEditing
                    ? (isH5Family ? H5_GAME_TYPE_OPTIONS : ALL_GAME_TYPE_OPTIONS.filter(opt => opt.value === currentNormType))
                    : ALL_GAME_TYPE_OPTIONS;

                  return (
                    <CustomSelect
                      isDark={isDark}
                      disabled={!!formData.restoreId || (isEditing && !isH5Family)}
                      value={currentNormType}
                      onChange={val => setFormData({ ...formData, game_type: val })}
                      placeholder="选择游戏类型..."
                      options={availableOptions}
                    />
                  );
                })()}
              </div>

              <div className="relative">
                <input
                  type="text"
                  placeholder="挂载目录 (Mount Path)"
                  required
                  value={formData.mount_path}
                  onChange={e => setFormData({ ...formData, mount_path: e.target.value })}
                  className={`w-full rounded-2xl px-4 py-3 pr-20 text-sm font-bold outline-none transition-all ${isEditing
                    ? 'bg-gray-100 dark:bg-white/5 opacity-50 cursor-not-allowed'
                    : 'bg-gray-100 dark:bg-white/5'
                    }`}
                  disabled={isEditing}
                />
                {!isEditing && (
                  <button
                    type="button"
                    onClick={() => setShowPathPicker(true)}
                    className="absolute right-2 top-1.5 px-3 py-1.5 rounded-xl bg-blue-500 text-white text-[10px] font-black uppercase tracking-tighter shadow-md active:scale-90 transition-transform"
                  >
                    选择
                  </button>
                )}
              </div>

              <CustomSelect
                isDark={isDark}
                value={formData.category_id}
                onChange={val => setFormData({ ...formData, category_id: val })}
                placeholder="选择游戏分类..."
                options={categories.map(c => ({ label: c.name, value: c.id }))}
              />

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <span className="text-[10px] text-gray-500 font-bold px-1">排序权重</span>
                  <input type="number" value={formData.sort_order} onChange={e => setFormData({ ...formData, sort_order: parseInt(e.target.value) || 0 })} className="w-full bg-gray-100 dark:bg-white/5 rounded-2xl px-4 py-3 text-sm font-bold outline-none" />
                </div>
                <div className="space-y-1">
                  <span className="text-[10px] text-gray-500 font-bold px-1">游戏角标</span>
                  <CustomSelect
                    isDark={isDark}
                    value={formData.tag}
                    onChange={val => setFormData({ ...formData, tag: val })}
                    options={[{ label: '无角标', value: 'default' }, { label: 'HOT (热门)', value: 'hot' }, { label: 'NEW (新品)', value: 'new' }]}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 px-2 pt-2 pb-2">
                {normalizeGameType(formData.game_type) !== 'H5_WEB' ? (
                  <label className="flex items-center gap-2 text-sm font-bold cursor-pointer select-none">
                    <input type="checkbox" checked={formData.is_landscape === 1} onChange={e => setFormData({ ...formData, is_landscape: e.target.checked ? 1 : 0 })} className="w-4 h-4 rounded text-blue-600" /> 横屏适配
                  </label>
                ) : (
                  <span className="text-xs font-bold text-gray-400 flex items-center gap-1.5 py-0.5 select-none">
                    🌐 全屏网页类型自动铺满全屏自适应，无需横竖屏设置
                  </span>
                )}
                <label className="flex items-center gap-2 text-sm font-bold cursor-pointer select-none">
                  <input type="checkbox" checked={formData.is_hidden === 1} onChange={e => setFormData({ ...formData, is_hidden: e.target.checked ? 1 : 0 })} className="w-4 h-4 rounded text-red-500" /> 隐藏下架
                </label>
              </div>

              <button type="submit" className="w-full py-3.5 rounded-2xl bg-blue-600 text-white font-bold text-sm shadow-lg mt-4 active:scale-95">
                {isEditing ? '保存修改' : '确认添加'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* 授权目录选择器 */}
      <PathPicker
        isOpen={showPathPicker}
        onClose={() => setShowPathPicker(false)}
        onConfirm={(path) => {
          const segments = path.split(/[/\\]/);
          const folderName = segments[segments.length - 1] || path;
          setFormData(prev => ({ ...prev, mount_path: path, name: folderName }));
          setShowPathPicker(false);
        }}
        fetchWithAuth={fetchWithAuth}
        isDark={isDark}
      />

      {/* 不可关闭的批量导出进度弹窗 */}
      {batchExportModal.isOpen && (
        <div className="fixed inset-0 z-[300] bg-black/75 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200 select-none">
          <div className={`w-full max-w-sm rounded-3xl p-6 shadow-2xl border flex flex-col items-center text-center space-y-5 animate-in zoom-in-95 duration-200 ${isDark ? 'bg-[#1C1C1E] border-white/10 text-white' : 'bg-white border-gray-100 text-gray-900'}`}>
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-400 flex items-center justify-center text-white shadow-lg shadow-emerald-500/30 relative">
              <FolderDown size={32} className="animate-bounce" />
              <span className="absolute -top-1 -right-1 flex h-4 w-4">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-4 w-4 bg-emerald-500"></span>
              </span>
            </div>

            <div className="space-y-1">
              <h3 className="font-black text-lg tracking-tight">正在批量导出游戏包</h3>
              <p className="text-xs font-bold text-gray-400">
                {batchExportModal.phase === 'packing' && `正在压缩归档 ${batchExportModal.count} 款游戏，请稍候...`}
                {batchExportModal.phase === 'downloading' && `正在传输数据包 (${batchExportModal.count} 款游戏)...`}
                {batchExportModal.phase === 'saving' && '即将完成，正在触发浏览器文件保存...'}
              </p>
            </div>

            <div className="w-full space-y-2">
              <div className="flex justify-between items-center text-xs font-black px-1">
                <span className="text-emerald-500">
                  {batchExportModal.phase === 'packing' ? '后端处理中' : `${batchExportModal.progress}%`}
                </span>
                <span className="text-gray-400 font-mono text-[11px]">
                  {batchExportModal.totalMB > 0
                    ? `${batchExportModal.loadedMB} MB / ${batchExportModal.totalMB} MB`
                    : (batchExportModal.loadedMB > 0 ? `${batchExportModal.loadedMB} MB` : '准备中...')}
                </span>
              </div>

              <div className="w-full h-3 bg-gray-200 dark:bg-white/10 rounded-full overflow-hidden p-0.5">
                {batchExportModal.phase === 'packing' ? (
                  <div className="h-full bg-gradient-to-r from-emerald-500 to-teal-400 rounded-full w-full animate-pulse" />
                ) : (
                  <div
                    className="h-full bg-gradient-to-r from-emerald-500 to-teal-400 rounded-full transition-all duration-300 ease-out shadow-sm"
                    style={{ width: `${Math.max(batchExportModal.progress, 5)}%` }}
                  />
                )}
              </div>
            </div>

            <div className="w-full bg-amber-500/10 border border-amber-500/20 rounded-2xl p-3 text-left flex items-start gap-2.5">
              <AlertCircle size={16} className="text-amber-500 shrink-0 mt-0.5" />
              <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400 leading-relaxed">
                导出的数据包可能较大，在传输完成前请勿关闭或刷新浏览器窗口。
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default GamesManager;
