import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Search, Flame, Sparkles, Play, Gamepad2, ChevronRight, ChevronLeft, Loader2, AlertCircle, Maximize, Clock, X, RotateCw, Palette, Check, FolderArchive, ArrowLeft } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { CACHE_KEYS, getUserCacheKeys, loadVersionedGameList, loadVersionedList, readCachedJson } from '../utils/listCache';
import { getMediaUrl } from '../utils/api';
import { buildFullUrl, isCapacitor, getBaseOrigin } from '../utils/serverConfig';
import { App } from '@capacitor/app';
import { StatusBar } from '@capacitor/status-bar';
import { registerPlugin } from '@capacitor/core';
import MobileFloatingGameMenu from './MobileFloatingGameMenu';
import { SaveDB } from './profile/SaveDB';

const FullScreen = registerPlugin('FullScreen');

// 👈 核心防御：游戏播放器专用错误边界，防止子组件或通信异常导致整个大厅 React 树卸载白屏
class GameErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("❌ [GameErrorBoundary] 捕获到游戏渲染异常:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 99999,
          backgroundColor: '#0b0b0f', color: '#fff',
          padding: '24px', display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center', textAlign: 'center'
        }}>
          <div style={{
            width: '56px', height: '56px', borderRadius: '16px',
            backgroundColor: 'rgba(239, 68, 68, 0.15)', display: 'flex',
            alignItems: 'center', justifyContent: 'center', marginBottom: '16px'
          }}>
            <span style={{ fontSize: '28px' }}>⚠️</span>
          </div>
          <h2 style={{ fontSize: '18px', fontWeight: 'bold', color: '#f87171', marginBottom: '8px' }}>
            游戏启动组件发生异常
          </h2>
          <p style={{ fontSize: '12px', color: '#94a3b8', maxWidth: '300px', lineHeight: '1.6', marginBottom: '16px' }}>
            检测到界面渲染错误，错误详情如下：
          </p>
          <div style={{
            fontSize: '11px', color: '#fca5a5', backgroundColor: 'rgba(0,0,0,0.5)',
            border: '1px solid rgba(239, 68, 68, 0.3)', padding: '12px', borderRadius: '12px',
            maxWidth: '92%', maxHeight: '160px', overflow: 'auto', textAlign: 'left',
            fontFamily: 'monospace', marginBottom: '20px', wordBreak: 'break-all'
          }}>
            {this.state.error?.toString() || '未知渲染错误'}
          </div>
          <button
            onClick={() => {
              this.setState({ hasError: false, error: null });
              if (this.props.onClose) this.props.onClose();
            }}
            style={{
              padding: '12px 28px', backgroundColor: '#3b82f6', color: '#fff',
              borderRadius: '16px', border: 'none', fontWeight: 'bold', fontSize: '13px',
              cursor: 'pointer', boxShadow: '0 4px 14px rgba(59, 130, 246, 0.4)'
            }}
          >
            返回游戏大厅
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// 👈 新增：优雅的图片加载子组件
const GameCoverImage = ({ src, alt }) => {
  const [isLoaded, setIsLoaded] = useState(false);
  const [isError, setIsError] = useState(false);

  // 如果加载失败或没有路径，直接不渲染，透出最底层的手柄图标
  if (isError || !src) return null;

  return (
    <>
      {/* 未加载完成前：显示半透明毛玻璃遮罩 + 转圈动画 */}
      {!isLoaded && (
        <div className="absolute inset-0 z-[15] flex items-center justify-center bg-white/10 dark:bg-black/10 backdrop-blur-sm transition-opacity duration-300">
          <Loader2 className="w-6 h-6 text-indigo-500/60 animate-spin" />
        </div>
      )}

      {/* 核心：利用 opacity 隐藏未完全加载的图片，等 onLoad 触发后配合 transition 顺滑浮现 */}
      <img
        src={src}
        alt={alt}
        className={`absolute inset-0 w-full h-full object-cover transition-all duration-700 group-hover:scale-110 z-10 ${isLoaded ? 'opacity-100 scale-100' : 'opacity-0 scale-105'
          }`}
        loading="lazy"
        decoding="async"
        onLoad={() => setIsLoaded(true)}
        onError={() => setIsError(true)}
      />
    </>
  );
};

const getAuthenticatedUrl = getMediaUrl;

// 获取标准模拟器类型标识
const getGameRawType = (game) => {
  const t = String(game?.game_type || '').trim().toUpperCase();
  if (t === 'NES') return 'FC';
  if (t === 'SFC') return 'SNES';
  if (t === 'SWF') return 'FLASH';
  if (t === 'PS1') return 'PSX';
  return t || 'EMULATOR';
};

// 格式化模拟器合集文件夹标题（例如：“FC合集”、“GBA合集”）
const getEmulatorFolderTitle = (type) => {
  const t = String(type || '').toUpperCase();
  const titleMap = {
    'FC': 'FC合集',
    'NES': 'FC合集',
    'GBA': 'GBA合集',
    'GBC': 'GBC合集',
    'GB': 'GB合集',
    'NDS': 'NDS合集',
    'SNES': 'SNES合集',
    'SFC': 'SNES合集',
    'MD': 'MD合集',
    'FLASH': 'FLASH合集',
    'SWF': 'FLASH合集',
    'ARCADE': '街机合集',
    'MAME': 'MAME合集',
    'PSX': 'PS1合集',
    'PS1': 'PS1合集',
    'N64': 'N64合集',
    'PCE': 'PCE合集',
    'WS': 'WS合集',
    'NGP': 'NGP合集',
    'VB': 'VB合集',
    'SEGACD': 'Sega CD合集',
    'SEGA32X': 'Sega 32X合集',
    'GG': 'Game Gear合集',
    'SMS': 'Master System合集',
    'SATURN': '土星合集',
    'A2600': 'Atari 2600合集',
  };
  return titleMap[t] || `${t}合集`;
};

// 游戏卡片子组件（复用于大厅列表与合集二级页面）
const GameCardItem = ({
  game,
  categories,
  isLaunchLocked,
  launchingGameId,
  isRestoringSave,
  onOpenGame,
  renderBadge,
  getAuthenticatedUrl,
}) => (
  <div
    key={game.id}
    tabIndex={0}
    role="button"
    onClick={() => {
      if (!isLaunchLocked) {
        onOpenGame(game);
      }
    }}
    onKeyDown={(e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!isLaunchLocked) {
          onOpenGame(game);
        }
      }
    }}
    onFocus={(e) => {
      e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }}
    className={`group relative flex flex-col bg-white dark:bg-[#1C1C1E] rounded-lg overflow-hidden game-card-shadow border border-black/5 dark:border-white/5 transition-all md:hover:-translate-y-1 md:hover:shadow-xl outline-none focus-visible:ring-4 focus-visible:ring-blue-500 focus-visible:scale-105 focus-visible:shadow-2xl focus-visible:z-20 ${isLaunchLocked ? 'cursor-wait' : 'active-scale cursor-pointer'
      } ${launchingGameId === game.id ? 'ring-2 ring-blue-500/30 shadow-lg shadow-blue-500/10' : ''
      } ${isLaunchLocked && launchingGameId !== game.id ? 'pointer-events-none opacity-70' : ''
      }`}
    aria-disabled={isLaunchLocked}
  >
    {renderBadge(game.tag)}
    <div className="aspect-video relative overflow-hidden rounded-t-lg bg-gradient-to-br from-indigo-500/10 to-purple-500/10 dark:from-indigo-500/20 dark:to-purple-500/20 flex items-center justify-center transform-gpu">
      <Gamepad2 className="absolute w-12 h-12 text-indigo-500/30 dark:text-indigo-400/20" />
      {game.cover_path && (
        <GameCoverImage src={getAuthenticatedUrl(game.cover_path)} alt={game.name} />
      )}
      <div className={`absolute inset-0 bg-black/20 transition-opacity flex items-center justify-center z-20 ${launchingGameId === game.id ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
        }`}>
        <div className="w-12 h-12 rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center text-white border border-white/30 shadow-lg">
          {launchingGameId === game.id ? (
            <Loader2 size={22} className="animate-spin" />
          ) : (
            <Play fill="white" size={24} className="ml-1" />
          )}
        </div>
      </div>
    </div>
    <div className="p-3">
      <h3 className="font-bold text-[14px] text-gray-900 dark:text-white truncate">{game.name}</h3>
      <div className="flex items-center justify-between mt-1">
        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
          {categories.find(c => c.id === game.category_id)?.name || "默认分类"}
        </span>
        {launchingGameId === game.id && (
          <span className="text-[10px] font-bold text-blue-500 uppercase tracking-widest">
            {isRestoringSave ? '同步存档中' : '启动中'}
          </span>
        )}
      </div>
    </div>
  </div>
);

// 模拟器同类型合并文件夹卡片组件
const FolderCardItem = ({
  folder,
  onOpenFolder,
  getAuthenticatedUrl,
}) => {
  const previewGames = folder.games.slice(0, 4);
  return (
    <div
      tabIndex={0}
      role="button"
      onClick={() => onOpenFolder(folder)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpenFolder(folder);
        }
      }}
      onFocus={(e) => {
        e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      }}
      className="group relative flex flex-col bg-white dark:bg-[#1C1C1E] rounded-lg overflow-hidden game-card-shadow border border-indigo-500/20 dark:border-indigo-500/30 transition-all md:hover:-translate-y-1 md:hover:shadow-xl outline-none focus-visible:ring-4 focus-visible:ring-indigo-500 focus-visible:scale-105 focus-visible:shadow-2xl focus-visible:z-20 active-scale cursor-pointer"
    >
      {/* 顶部左侧合集徽标 */}
      <div className="absolute top-2.5 left-2.5 bg-indigo-600/90 text-white text-[9px] font-black px-2 py-0.5 rounded-full flex items-center gap-1 shadow-lg z-30 uppercase tracking-tighter backdrop-blur-md">
        <FolderArchive size={10} />
        合集
      </div>

      {/* 顶部右侧游戏数量标签 */}
      <div className="absolute top-2.5 right-2.5 bg-black/60 text-indigo-300 text-[10px] font-black px-1.5 py-0.5 rounded-md border border-white/10 shadow-md z-30 tracking-tight">
        {folder.games.length} 款
      </div>

      {/* 封面区域：四宫格微缩预览 */}
      <div className="aspect-video relative overflow-hidden rounded-t-lg bg-gradient-to-br from-indigo-950/30 via-purple-950/20 to-black/40 p-1">
        <div className="w-full h-full grid grid-cols-2 grid-rows-2 gap-1 rounded overflow-hidden">
          {previewGames.map((subGame, idx) => (
            <div key={subGame.id || idx} className="relative w-full h-full bg-black/40 overflow-hidden">
              {subGame.cover_path ? (
                <GameCoverImage src={getAuthenticatedUrl(subGame.cover_path)} alt={subGame.name} />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-indigo-500/10 text-indigo-400">
                  <Gamepad2 size={14} className="opacity-40" />
                </div>
              )}
            </div>
          ))}
          {Array.from({ length: Math.max(0, 4 - previewGames.length) }).map((_, idx) => (
            <div key={`empty-${idx}`} className="w-full h-full flex items-center justify-center bg-black/20 text-gray-600">
              <Gamepad2 size={12} className="opacity-20" />
            </div>
          ))}
        </div>
        {/* 悬浮微光指示器 */}
        <div className="absolute inset-0 bg-indigo-900/10 group-hover:bg-indigo-600/20 transition-colors flex items-center justify-center z-20">
          <div className="w-10 h-10 rounded-full bg-black/50 backdrop-blur-md flex items-center justify-center text-white border border-white/20 shadow-lg opacity-0 group-hover:opacity-100 transition-opacity">
            <FolderArchive size={18} className="text-indigo-300" />
          </div>
        </div>
      </div>

      {/* 下方标题 */}
      <div className="p-3 flex items-center justify-between">
        <div className="min-w-0 flex-1">
          <h3 className="font-black text-[14px] text-gray-900 dark:text-white truncate">
            {folder.title}
          </h3>
          <div className="flex items-center gap-1.5 mt-1">
            <span className="text-[10px] font-bold text-indigo-500 dark:text-indigo-400 uppercase tracking-wider">
              {folder.folderType} 模拟器
            </span>
            <span className="text-[10px] text-gray-400">· {folder.games.length} 款</span>
          </div>
        </div>
        <ChevronRight size={16} className="text-gray-400 group-hover:text-indigo-500 group-hover:translate-x-0.5 transition-all shrink-0 ml-1" />
      </div>
    </div>
  );
};

// 👈 新增：H5 网页游戏右上角专属“高通透半透明 + 自动贴边收缩隐藏”悬浮控制组件
const H5FloatingCloseButton = ({ onClose, onRefresh, isMobile }) => {
  const [isDocked, setIsDocked] = useState(false);
  const timerRef = useRef(null);
  const containerRef = useRef(null);

  // 设定在指定延迟后收缩贴边
  const scheduleCollapse = useCallback((delay = 3200) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setIsDocked(true);
    }, delay);
  }, []);

  // 展开并自动开启收缩倒计时
  const expand = useCallback((delay = 3200) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setIsDocked(false);
    scheduleCollapse(delay);
  }, [scheduleCollapse]);

  useEffect(() => {
    // 首次进入游戏时展示 3 秒，让用户确认控制栏位置，随后平滑贴边收缩隐藏
    expand(3000);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [expand]);

  // 当处于展开状态时，若用户点击或触摸控制栏外部区域，立即自动收缩
  useEffect(() => {
    if (isDocked) return;
    const handleOutsideInteraction = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsDocked(true);
      }
    };
    window.addEventListener('touchstart', handleOutsideInteraction, { passive: true });
    window.addEventListener('mousedown', handleOutsideInteraction);
    return () => {
      window.removeEventListener('touchstart', handleOutsideInteraction);
      window.removeEventListener('mousedown', handleOutsideInteraction);
    };
  }, [isDocked]);

  const handleMouseEnter = () => {
    if (!isMobile) {
      expand(4000);
    }
  };

  const handleMouseLeave = () => {
    if (!isMobile) {
      scheduleCollapse(1500);
    }
  };

  const handleContainerClick = (e) => {
    if (isDocked) {
      // 移动端/触摸屏：处于贴边折叠态时，点击露出区域仅展开控制栏，防止误触直接退出
      e.stopPropagation();
      expand(3500);
    } else {
      // 展开态下若点击了控制栏空白处，重置折叠倒计时
      scheduleCollapse(3500);
    }
  };

  const isCollapsed = isDocked;

  return (
    <div
      ref={containerRef}
      className="fixed z-[10000] select-none transition-all duration-300 ease-out group cursor-pointer"
      style={{
        top: isMobile ? 'max(14px, env(safe-area-inset-top))' : '16px',
        right: isMobile ? 'max(0px, env(safe-area-inset-right))' : '0px',
        transform: isCollapsed
          ? (isMobile ? 'translateX(calc(100% - 30px))' : 'translateX(calc(100% - 24px))')
          : (isMobile ? 'translateX(-12px)' : 'translateX(-16px)'),
        opacity: isCollapsed ? 0.5 : 1,
      }}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onClick={handleContainerClick}
    >
      {/* 移动端触屏热区隐形扩展层 (提供四周额外 8px 感应范围，确保触屏单手大拇指 100% 盲按命中) */}
      <div className="absolute -inset-2 z-0 pointer-events-auto" />

      <div
        className={`relative z-10 flex items-center gap-1.5 p-1 rounded-full border transition-all duration-300 shadow-2xl active:scale-95 ${isCollapsed
            ? 'bg-black/40 hover:bg-black/60 backdrop-blur-md border-white/20 pl-2 pr-1.5 py-1.5'
            : 'bg-black/70 hover:bg-black/80 backdrop-blur-xl border-white/25 px-2.5 py-1.5'
          }`}
        title={isCollapsed ? "点击展开控制栏" : undefined}
      >
        {/* 贴边折叠时露出的向左指示箭头 */}
        <div
          className={`flex items-center justify-center transition-all duration-300 ${isCollapsed
              ? 'w-4 opacity-95 text-white'
              : 'w-0 opacity-0 overflow-hidden pointer-events-none'
            }`}
        >
          <ChevronLeft size={16} className="shrink-0" />
        </div>

        {/* 刷新按钮 (若有传入 onRefresh) */}
        {onRefresh && (
          <button
            onClick={(e) => {
              if (isCollapsed) return;
              e.stopPropagation();
              onRefresh();
              scheduleCollapse(3000);
            }}
            title="刷新游戏页面"
            className={`w-8 h-8 rounded-full flex items-center justify-center text-white/80 hover:text-white bg-white/10 hover:bg-white/20 active:scale-90 transition-all ${isCollapsed ? 'pointer-events-none opacity-40' : 'opacity-100'
              }`}
          >
            <RotateCw size={15} />
          </button>
        )}

        {/* 分割线 */}
        {onRefresh && !isCollapsed && (
          <div className="w-[1px] h-4 bg-white/20 mx-0.5" />
        )}

        {/* 关闭/退出大厅按钮 */}
        <button
          onClick={(e) => {
            if (isCollapsed) return;
            e.stopPropagation();
            onClose();
          }}
          title="退出并返回大厅"
          className={`w-8 h-8 rounded-full flex items-center justify-center text-white hover:text-white bg-red-500/25 hover:bg-red-500/90 active:scale-90 border border-red-500/30 hover:border-red-500/60 transition-all group ${isCollapsed ? 'pointer-events-none opacity-40' : 'opacity-100'
            }`}
        >
          <X size={16} className="group-hover:rotate-90 transition-transform duration-200" />
        </button>
      </div>
    </div>
  );
};

// 游戏厅主题与外观预设
const THEME_OPTIONS = [
  {
    id: 'light',
    name: '极简明朗',
    tag: '默认浅色',
    desc: '经典湛蓝高光与清爽白底，简约护眼',
    bg: '#F5F6F8',
    cardBg: '#FFFFFF',
    accent: '#2563EB',
    accentGradient: 'linear-gradient(135deg, #2563EB 0%, #3B82F6 100%)',
    accentGlow: 'rgba(37, 99, 235, 0.35)',
    borderColor: '#E5E7EB',
    isDark: false,
  },
  {
    id: 'dark',
    name: '暗夜深邃',
    tag: '经典深色',
    desc: '黑曜石纯黑与极客电蓝，深邃沉浸且省电',
    bg: '#000000',
    cardBg: '#1C1C1E',
    accent: '#3B82F6',
    accentGradient: 'linear-gradient(135deg, #2563EB 0%, #3B82F6 100%)',
    accentGlow: 'rgba(59, 130, 246, 0.35)',
    borderColor: 'rgba(255, 255, 255, 0.1)',
    isDark: true,
  },
  {
    id: 'cyberpunk',
    name: '赛博霓虹',
    tag: '游戏厅限定',
    desc: '街机电玩城洋红与青色霓虹流光，临场感拉满',
    bg: '#0A0718',
    cardBg: '#140F2A',
    accent: '#FF007F',
    accentGradient: 'linear-gradient(135deg, #FF007F 0%, #7928CA 55%, #00F0FF 100%)',
    accentGlow: 'rgba(255, 0, 127, 0.5)',
    borderColor: 'rgba(255, 0, 127, 0.3)',
    isDark: true,
  },
  {
    id: 'arcade',
    name: '复古街机',
    tag: '经典投币机',
    desc: '80/90年代CRT显像管炭黑与暖金琥珀微光',
    bg: '#11141A',
    cardBg: '#1A1F28',
    accent: '#FFB800',
    accentGradient: 'linear-gradient(135deg, #FFB800 0%, #FF8A00 100%)',
    accentGlow: 'rgba(255, 184, 0, 0.45)',
    borderColor: 'rgba(255, 184, 0, 0.3)',
    isDark: true,
  },
  {
    id: 'aurora',
    name: '暮色极光',
    tag: '梦幻星河',
    desc: '深空星系黑与翡翠青、星云紫双色幻彩流光',
    bg: '#070C15',
    cardBg: '#0E1726',
    accent: '#10B981',
    accentGradient: 'linear-gradient(135deg, #10B981 0%, #6366F1 100%)',
    accentGlow: 'rgba(16, 185, 129, 0.45)',
    borderColor: 'rgba(16, 185, 129, 0.3)',
    isDark: true,
  },
];

export default function Home() {
  const { user, fetchWithAuth } = useAuth();
  const [games, setGames] = useState([]);
  const [categories, setCategories] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);

  // 模拟器同类型合并展示状态 (默认关闭 false)
  const [groupEmulators, setGroupEmulators] = useState(() => {
    return localStorage.getItem('litegame_group_emulators') === 'true';
  });

  const [activeFolder, setActiveFolder] = useState(null); // 当前展开的合集 { type, title, games }
  const [folderSearchQuery, setFolderSearchQuery] = useState('');
  const folderScrollRef = useRef(null);
  const folderScrollPosRef = useRef(0);
  const folderScrollMapRef = useRef({});
  const homeScrollRef = useRef(0);
  const homeContainerRef = useRef(null);

  useEffect(() => {
    const handleGroupChange = () => {
      setGroupEmulators(localStorage.getItem('litegame_group_emulators') === 'true');
    };
    window.addEventListener('group-emulators-change', handleGroupChange);
    window.addEventListener('storage', handleGroupChange);
    return () => {
      window.removeEventListener('group-emulators-change', handleGroupChange);
      window.removeEventListener('storage', handleGroupChange);
    };
  }, []);

  const openFolder = (folderItem) => {
    const scrollEl = homeContainerRef.current?.closest('.overflow-y-auto');
    if (scrollEl) {
      homeScrollRef.current = scrollEl.scrollTop;
    }
    setActiveFolder(folderItem);
    setFolderSearchQuery('');
  };

  const closeFolder = () => {
    setActiveFolder(null);
    setFolderSearchQuery('');
    setTimeout(() => {
      const scrollEl = homeContainerRef.current?.closest('.overflow-y-auto');
      if (scrollEl && homeScrollRef.current > 0) {
        scrollEl.scrollTop = homeScrollRef.current;
      }
    }, 50);
  };

  useEffect(() => {
    if (activeFolder && folderScrollRef.current) {
      const saved = folderScrollMapRef.current[activeFolder.folderType] || 0;
      folderScrollRef.current.scrollTop = saved;
      folderScrollPosRef.current = saved;
    }
  }, [activeFolder]);

  const folderFilteredGames = useMemo(() => {
    if (!activeFolder) return [];
    const query = folderSearchQuery.trim().toLowerCase();
    if (!query) return activeFolder.games;
    return activeFolder.games.filter(g => g.name.toLowerCase().includes(query));
  }, [activeFolder, folderSearchQuery]);

  // 主题与外观弹窗状态
  const [theme, setTheme] = useState(localStorage.getItem('litegame_app_theme') || 'light');
  const [isThemeModalOpen, setIsThemeModalOpen] = useState(false);

  useEffect(() => {
    const handleTheme = () => setTheme(localStorage.getItem('litegame_app_theme') || 'light');
    window.addEventListener('theme-change', handleTheme);
    window.addEventListener('storage', handleTheme);
    return () => {
      window.removeEventListener('theme-change', handleTheme);
      window.removeEventListener('storage', handleTheme);
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('openTheme') === '1') {
      setIsThemeModalOpen(true);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  const handleSelectTheme = (themeId) => {
    setTheme(themeId);
    localStorage.setItem('litegame_app_theme', themeId);
    document.documentElement.setAttribute('data-theme', themeId);
    if (themeId !== 'light') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    window.dispatchEvent(new Event('theme-change'));
  };

  // 👈 新增：最近游玩状态
  const [recentGames, setRecentGames] = useState([]);
  const [isRecentModalOpen, setIsRecentModalOpen] = useState(false);

  // 分页加载状态
  const [visibleCount, setVisibleCount] = useState(20);
  const observer = useRef(null);

  // 核心修复：完善 IntersectionObserver 连续加载机制
  const loadMoreRef = useCallback(node => {
    if (loading) return;

    // 1. 清理旧的监听
    if (observer.current) observer.current.disconnect();

    // 2. 只有当 DOM 节点真实存在时，才创建并绑定新的监听器
    if (node) {
      observer.current = new IntersectionObserver(entries => {
        if (entries[0].isIntersecting) {
          setVisibleCount(prev => prev + 20);
        }
      }, { rootMargin: '100px' });

      observer.current.observe(node);
    }
  }, [loading, visibleCount]); // 👈 关键修复：加入 visibleCount 依赖！

  // 游戏运行状态
  const [gameLoading, setGameLoading] = useState(false);
  const [playingGame, setPlayingGame] = useState(null);
  const [gameLoadError, setGameLoadError] = useState(false);
  const [loadProgress, setLoadProgress] = useState(0);
  const [loadStatusText, setLoadStatusText] = useState("");
  const [isMaximized, setIsMaximized] = useState(false); // 👈 新增：记录PC端模拟器是否处于内部放大状态
  const [gameErrorMessage, setGameErrorMessage] = useState("");
  const [launchingGameId, setLaunchingGameId] = useState(null);
  const [isRestoringSave, setIsRestoringSave] = useState(false);



  // 云存档 Hash 与时间戳记录
  const lastSyncHash = useRef("");
  const lastServerUpdatedAt = useRef(0);
  const cloudSyncReadyRef = useRef(false);
  const cloudSyncPromiseRef = useRef(Promise.resolve());
  const triggerCloudSyncRef = useRef(null); // 👈 核心优化：供 openGame 提前唤醒延后云同步的调度句柄
  const isOpeningGameRef = useRef(false);
  const isSaveDirtyRef = useRef(true); // 👈 脏标志防抖：只有本地/IndexedDB 有真正写变动时才触发序列化推送
  const cloudSaveCacheRef = useRef({}); // 👈 核心优化：内存增量存档键值对缓存，避免每次同步全盘扫描 IndexedDB 并重复做巨量 Base64 编解码
  const cloudPushTimerRef = useRef(null); // 👈 核心优化：游玩期间云推送防抖定时器

  // 👈 新增：模拟器 iframe Ref 及其控制方法
  const gameIframeRef = useRef(null);
  // 👈 核心修复：锁定进入游戏时的设备类型，防止游戏运行期间 resize/旋转导致 isMobile 翻转引发 iframe 销毁重建
  const gameIsMobileRef = useRef(false);



  // 👈 新增：记录开始游玩的时间戳与具体的子 ROM 名称
  const playStartTime = useRef(null);
  const [playSessionId, setPlaySessionId] = useState(0);
  const currentRomName = useRef('');

  // 1. 新增：精准跟踪屏幕物理像素尺寸，防止顶部导航栏隐藏导致游戏引擎变形
  const [windowDim, setWindowDim] = useState({
    w: typeof window !== 'undefined' ? window.innerWidth : 375,
    h: typeof window !== 'undefined' ? window.innerHeight : 812
  });

  useEffect(() => {
    const init = async () => {
      setLoading(true);

      // 1. 优先回填对应当前用户的本地缓存，保证首屏列表秒开且用户间绝对隔离
      const cacheKeys = getUserCacheKeys(user?.id);
      const cachedGames = readCachedJson(cacheKeys.gamesList, null);
      const cachedCats = readCachedJson(cacheKeys.categoriesList, null);
      if (Array.isArray(cachedGames)) {
        setGames(cachedGames);
      }
      if (Array.isArray(cachedCats)) {
        setCategories(cachedCats);
      }

      const storedRecent = localStorage.getItem('litegame_recent_games_list');
      if (storedRecent) {
        try { setRecentGames(JSON.parse(storedRecent)); } catch (e) { }
      }

      const hasWarmCache = Array.isArray(cachedGames) || Array.isArray(cachedCats);
      if (hasWarmCache) {
        setLoading(false);
      }

      // 2. 先比对轻量 stats，再决定是否拉取完整列表
      const fetchListPromise = (async () => {
        try {
          const [catsResult, gamesResult] = await Promise.all([
            loadVersionedList({
              fetchWithAuth,
              listUrl: '/api/categories',
              statsUrl: '/api/categories/stats',
              listCacheKey: cacheKeys.categoriesList,
              statsCacheKey: cacheKeys.categoriesStats,
              fallback: []
            }),
            loadVersionedGameList({
              fetchWithAuth,
              listUrl: '/api/games',
              statsUrl: '/api/games/stats',
              changesUrl: '/api/games/changes',
              listCacheKey: cacheKeys.gamesList,
              statsCacheKey: cacheKeys.gamesStats,
              fallback: []
            })
          ]);

          setCategories(Array.isArray(catsResult.data) ? catsResult.data : []);
          setGames(Array.isArray(gamesResult.data) ? gamesResult.data : []);
        } catch (error) {
          console.error("Fetch latest list error:", error);
        }
      })();

      // 3. 云存档改为后台低优先级空闲调度：让出宝贵的前排网络通道给分类、列表与封面图片
      // 👈 核心体验优化：如果本地之前已经完成过同步，直接标记为就绪，点击游戏零延迟秒开！
      const hasLocalSyncedBefore = !!localStorage.getItem('litegame_cloud_save_server_time');
      cloudSyncReadyRef.current = hasLocalSyncedBefore;
      let syncStarted = false;
      const startSync = () => {
        if (syncStarted) return cloudSyncPromiseRef.current;
        syncStarted = true;
        const promise = syncCloudToLocal()
          .catch((error) => {
            console.error("Background cloud sync failed", error);
          })
          .finally(() => {
            cloudSyncReadyRef.current = true;
          });
        cloudSyncPromiseRef.current = promise;
        return promise;
      };

      // 延迟 1.5 秒启动云存档同步，避免与首屏接口和首屏前排封面图片争抢网络连接
      const syncTimer = setTimeout(() => {
        startSync();
      }, 1500);

      // 注册即时唤醒函数：如果用户在延迟期内立即点击了游戏，立即触发并等待
      triggerCloudSyncRef.current = () => {
        clearTimeout(syncTimer);
        return startSync();
      };

      // 4. 等待列表网络刷新完成；无缓存时才继续维持骨架屏
      await fetchListPromise.catch(() => { });
      if (!hasWarmCache) {
        setLoading(false);
      }
    };

    init();

    let resizeTimer;
    const handleResize = () => {
      clearTimeout(resizeTimer);
      // 防抖设计：等待浏览器导航栏完全收起后，再下发精准像素尺寸
      resizeTimer = setTimeout(() => {
        setWindowDim({ w: window.innerWidth, h: window.innerHeight });
      }, 150);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // 核心：设备类型探测
  const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || window.innerWidth <= 768;

  // --- 云存档核心逻辑 开始 ---
  // 清洗并迁移云存档数据，过滤掉所有旧版和新版的系统配置键名，防止数据踩踏和死循环同步
  const cleanAndMigrateCloudSave = (rawData) => {
    if (!rawData || typeof rawData !== 'object') return {};

    const cleanedData = { ...rawData };

    // 1. 如果云存档中原本含有旧版的 recent_games_list，而本地还没有新版的 litegame_recent_games_list，则进行回填迁移
    if (cleanedData['recent_games_list'] && !cleanedData['litegame_recent_games_list']) {
      try {
        const localRecent = localStorage.getItem('litegame_recent_games_list');
        if (!localRecent) {
          localStorage.setItem('litegame_recent_games_list', cleanedData['recent_games_list']);
        }
      } catch (e) {
        console.error("Failed to recover recent_games_list during sync", e);
      }
    }

    // 2. 定义大厅系统配置黑名单（新版和旧版的系统字段都不应该同步到本地的普通游戏存档中）
    const systemKeysBlacklist = [
      'user', 'token', 'app_theme', 'saved_username', 'recent_games_list', 'cache_games_list', 'cache_categories_list', 'cache_games_stats', 'cache_categories_stats',
      'litegame_user', 'litegame_token', 'litegame_app_theme', 'litegame_saved_username', 'litegame_recent_games_list', 'litegame_cache_games_list', 'litegame_cache_categories_list', 'litegame_cache_games_stats', 'litegame_cache_categories_stats',
      'litegame_server_config', 'server_config', 'litegame_last_server_url', 'litegame_cloud_save_server_time', 'litegame_h5_key_map'
    ];

    // 移除系统配置键，确保只有真实游戏存档被还原
    systemKeysBlacklist.forEach(key => {
      delete cleanedData[key];
    });

    // 移除任何以 litegallery_ 开头的其它应用键
    for (const key in cleanedData) {
      if (key.startsWith('litegallery_')) {
        delete cleanedData[key];
      }
    }

    return cleanedData;
  };

  const base64ToUint8 = (base64) => {
    try {
      const binStr = atob(base64);
      const len = binStr.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binStr.charCodeAt(i);
      }
      return bytes;
    } catch (e) { return null; }
  };

  const uint8ToBase64 = (bytes) => {
    try {
      let binary = "";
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
    if (typeof value === 'string') {
      return base64ToUint8(value);
    }
    return null;
  };

  const collectCloudSavePayload = useCallback(async () => {
    // 👈 核心性能优化：优先使用增量内存缓存，避免游玩期间每次都全盘拉取并 Base64 编码几十个游戏的大存档
    const data = { ...(cloudSaveCacheRef.current || {}) };
    const ignoreKeys = [
      'litegame_app_theme',
      'litegame_saved_username',
      'litegame_user',
      'litegame_token',
      'litegame_cache_games_list',
      'litegame_cache_categories_list',
      'litegame_cache_games_stats',
      'litegame_cache_categories_stats',
      'litegame_recent_games_list',
      'litegame_server_config',
      'server_config',
      'litegame_last_server_url',
      'litegame_cloud_save_server_time',
      'litegame_h5_key_map',
      'user',
      'token',
      'app_theme',
      'saved_username',
      'cache_games_list',
      'cache_categories_list',
      'cache_games_stats',
      'cache_categories_stats',
      'recent_games_list'
    ];

    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && !key.startsWith('litegallery_') && !ignoreKeys.includes(key)) {
        data[key] = localStorage.getItem(key);
      }
    }

    // 仅在内存缓存完全为空的极端冷启动情况下才全盘读取 IndexedDB 进行首轮填充
    if (Object.keys(cloudSaveCacheRef.current || {}).length === 0) {
      const dbEntries = await SaveDB.getAllEntries();
      for (const [key, dbValue] of dbEntries) {
        if (!(typeof key === 'string') || key.startsWith('litegallery_') || ignoreKeys.includes(key)) continue;

        if (key.startsWith('litegame_save_')) {
          const bytes = normalizeSaveBytes(dbValue);
          if (bytes && bytes.length > 0) {
            const encoded = uint8ToBase64(bytes);
            if (encoded) {
              data[key] = encoded;
              cloudSaveCacheRef.current[key] = encoded;
            }
          }
        } else if (!(key in data) && typeof dbValue === 'string') {
          data[key] = dbValue;
        }
      }
    }

    return data;
  }, []);

  const syncCloudToLocal = async (forcePull = false) => {
    try {
      // 👈 核心自愈：若本地 SaveDB 为空，即使已有时间戳也强制全量拉取，确保存档真正落地到本地数据库！
      let shouldForce = forcePull;
      if (!shouldForce) {
        try {
          const keys = await SaveDB.getAllKeys();
          if (!keys || keys.length === 0) {
            shouldForce = true;
          }
        } catch (e) {
          shouldForce = true;
        }
      }

      // 若需要全量拉取，时间戳传 '0' 强制服务端返回全部云端数据
      const localServerTS = (!shouldForce && (localStorage.getItem('litegame_cloud_save_server_time') || lastServerUpdatedAt.current)) || '0';
      const res = await fetchWithAuth(`/api/user/save?client_updated_at=${encodeURIComponent(localServerTS)}&_t=${Date.now()}`);
      if (res.ok) {
        const rawData = await res.json();

        // 只有在非强制拉取且服务端确实返回 _not_modified 时才跳过
        if (!shouldForce && rawData && rawData._not_modified) {
          if (rawData._server_updated_at) {
            lastServerUpdatedAt.current = rawData._server_updated_at;
            localStorage.setItem('litegame_cloud_save_server_time', String(rawData._server_updated_at));
          }
          console.log("⚡ [云存档] 对比检查通过：云端无新存档变动，直接使用本地最新存档！");
          return;
        }

        if (rawData && Object.keys(rawData).length > 0) {
          if (rawData._server_updated_at) {
            lastServerUpdatedAt.current = rawData._server_updated_at;
            localStorage.setItem('litegame_cloud_save_server_time', String(rawData._server_updated_at));
            delete rawData._server_updated_at;
          }
          delete rawData._not_modified;

          const data = cleanAndMigrateCloudSave(rawData);
          cloudSaveCacheRef.current = { ...data };
          const saveEntries = [];
          for (const key in data) {
            try {
              localStorage.setItem(key, data[key]);
            } catch (e) { }
            if (key.startsWith('litegame_save_')) {
              try {
                const bytes = base64ToUint8(data[key]);
                if (bytes) {
                  saveEntries.push([key, bytes]);
                }
              } catch (e) { }
            }
          }
          if (saveEntries.length > 0) {
            await SaveDB.batchSet(saveEntries);
          }
          lastSyncHash.current = JSON.stringify(data);
          console.log(`✅ 云端存档已成功增量同步至本地 (${saveEntries.length} 个模拟器存档 + ${Object.keys(data).length} 个存储键)`);
        }
      }
    } catch (e) {
      console.error("Cloud sync failed", e);
    }
  };

  const pushLocalToCloud = useCallback(async (force = false) => {
    if (!force && !isSaveDirtyRef.current) return;
    const data = await collectCloudSavePayload();
    const currentHash = JSON.stringify(data);
    if (currentHash === lastSyncHash.current) {
      isSaveDirtyRef.current = false;
      return;
    }

    // 附带客户端已知的最新服务端时间戳以供防冲突比对
    const payloadWithTimestamp = {
      ...data,
      _client_updated_at: lastServerUpdatedAt.current || 0
    };

    try {
      const res = await fetchWithAuth('/api/user/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payloadWithTimestamp)
      });
      if (res.ok) {
        const resData = await res.json();
        if (resData && resData.updated_at) {
          lastServerUpdatedAt.current = resData.updated_at;
          localStorage.setItem('litegame_cloud_save_server_time', String(resData.updated_at));
        }
        lastSyncHash.current = currentHash;
        isSaveDirtyRef.current = false;
        console.log("⬆️ 本地存档已自动备份至云端");
      } else if (res.status === 409) {
        console.warn("⚠️ 检测到云端存在更新的存档，放弃当前旧覆盖，自动从云端拉取更新...");
        await syncCloudToLocal(true);
      }
    } catch (e) {
      console.warn("⚠️ 存档推送到云端网络异常，将在下个周期自动重试");
    }
  }, [collectCloudSavePayload, fetchWithAuth]);
  // --- 云存档核心逻辑 结束 ---

  // 智能跟踪 H5 游戏游玩期间产生的 localStorage 存档键名与游戏 ID 映射
  useEffect(() => {
    let interval;
    // 👈 核心修复：仅在游玩 H5 网页游戏时才需要跟踪 localStorage 动态键名！
    // 模拟器类游戏 (GBA/NDS/NES/PS1 等) 存档统一由专门 saveKey 接管，严禁在此处进行 5 秒高频轮询！
    if (playingGame && isH5GameType(playingGame)) {
      const gameId = playingGame.id.toString();
      const trackH5Keys = () => {
        try {
          const ignoreKeys = [
            'litegame_app_theme', 'litegame_saved_username', 'litegame_user', 'litegame_token',
            'litegame_cache_games_list', 'litegame_cache_categories_list', 'litegame_cache_games_stats', 'litegame_cache_categories_stats',
            'litegame_recent_games_list', 'litegame_h5_key_map', 'litegame_server_config', 'server_config', 'litegame_last_server_url', 'litegame_cloud_save_server_time',
            'user', 'token', 'app_theme', 'saved_username', 'cache_games_list', 'cache_categories_list', 'cache_games_stats', 'cache_categories_stats', 'recent_games_list'
          ];
          const keyMapStr = localStorage.getItem('litegame_h5_key_map');
          const keyMap = keyMapStr ? JSON.parse(keyMapStr) : {};
          let changed = false;

          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && !k.startsWith('litegallery_') && !k.startsWith('litegame_save_') && !ignoreKeys.includes(k)) {
              const prefixMatch = k.match(/^__lg_g(\d+)_/);
              const ownerId = prefixMatch ? prefixMatch[1] : gameId;
              if (keyMap[k] !== ownerId) {
                keyMap[k] = ownerId;
                changed = true;
              }
            }
          }
          if (changed) {
            localStorage.setItem('litegame_h5_key_map', JSON.stringify(keyMap));
            isSaveDirtyRef.current = true;
          }
        } catch (e) { }
      };

      trackH5Keys();
      interval = setInterval(() => {
        pushLocalToCloud();
        trackH5Keys();
      }, 30000); // 👈 从 5 秒放宽至 30 秒，极大减轻主线程压力
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [playingGame, pushLocalToCloud]);

  useEffect(() => {
    const handleStorage = () => {
      isSaveDirtyRef.current = true;
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden' && playingGame) {
        if (cloudPushTimerRef.current) {
          clearTimeout(cloudPushTimerRef.current);
          cloudPushTimerRef.current = null;
        }
        pushLocalToCloud(true);
      }
    };
    window.addEventListener('storage', handleStorage);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handleVisibility);
    return () => {
      window.removeEventListener('storage', handleStorage);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handleVisibility);
    };
  }, [playingGame, pushLocalToCloud]);

  const isDeprecatedType = (type) => {
    const t = String(type || '').toUpperCase();
    return t === 'J2ME' || t === 'JAR' || t === 'JAVA' || t === 'J2ME_GAME';
  };

  const isH5WebType = (game) => {
    const rawType = (game?.game_type || '').toUpperCase();
    return rawType === 'H5_WEB' || rawType === 'WEB_PAGE' || rawType === 'H5_PAGE';
  };

  const isH5GameType = (game) => {
    const rawType = (game?.game_type || '').toUpperCase();
    return !rawType || rawType === 'H5' || rawType === 'WEB' || rawType === 'HTML5' || rawType === 'WEB_GAME' || isH5WebType(game);
  };

  const getLoadTimeoutMs = (game) => {
    return isH5GameType(game) ? 180000 : 120000;
  };

  const filteredGames = useMemo(() => {
    return games.filter(game => {
      if (isDeprecatedType(game.game_type)) return false;
      const matchCategory = selectedCategory === 'all' || game.category_id.toString() === selectedCategory;
      const matchSearch = game.name.toLowerCase().includes((searchQuery || '').toLowerCase());
      return matchCategory && matchSearch;
    });
  }, [games, selectedCategory, searchQuery]);

  // 模拟器同类型合并展示为文件夹 (仅针对模拟器游戏，包括FLASH；H5游戏保持独立展示)
  const groupedDisplayItems = useMemo(() => {
    if (!groupEmulators) return filteredGames;
    const items = [];
    const seenTypes = new Set();
    const typeGamesMap = new Map();

    // 先收集所有同类型模拟器游戏
    filteredGames.forEach(g => {
      if (!isH5GameType(g)) {
        const typeKey = getGameRawType(g);
        if (!typeGamesMap.has(typeKey)) {
          typeGamesMap.set(typeKey, []);
        }
        typeGamesMap.get(typeKey).push(g);
      }
    });

    // 顺序构建展示列表：遇到首个同类型模拟器时转为合集文件夹，后续同类型跳过；H5游戏保持独立展示
    filteredGames.forEach(g => {
      if (!isH5GameType(g)) {
        const typeKey = getGameRawType(g);
        if (!seenTypes.has(typeKey)) {
          seenTypes.add(typeKey);
          const typeGames = typeGamesMap.get(typeKey) || [];
          items.push({
            isFolder: true,
            id: `folder-${typeKey}`,
            folderType: typeKey,
            title: getEmulatorFolderTitle(typeKey),
            games: typeGames,
            firstGame: g,
          });
        }
      } else {
        items.push(g);
      }
    });

    return items;
  }, [groupEmulators, filteredGames]);

  // 截取当前需要展示的项目数量
  const displayedGames = groupedDisplayItems.slice(0, visibleCount);
  const isLaunchLocked = gameLoading || launchingGameId !== null;

  // 当搜索、切换分类或合集开关变动时，重置分页到第一页
  useEffect(() => {
    setVisibleCount(20);
  }, [searchQuery, selectedCategory, groupEmulators]);

  const renderBadge = (tag) => {
    // 👈 核心修复：把角标的层级从 z-10 提升到 z-30，确保它永远压在封面 (z-10) 和 悬浮播放按钮 (z-20) 的上面
    if (tag === 'hot') return <div className="absolute top-3 left-3 bg-red-500 text-white text-[10px] font-black px-2 py-0.5 rounded-full flex items-center shadow-lg z-30 uppercase tracking-tighter"><Flame size={10} className="mr-0.5" /> HOT</div>;
    if (tag === 'new') return <div className="absolute top-3 left-3 bg-blue-500 text-white text-[10px] font-black px-2 py-0.5 rounded-full flex items-center shadow-lg z-30 uppercase tracking-tighter"><Sparkles size={10} className="mr-0.5" /> NEW</div>;
    return null;
  };

  const startGameLoadTimers = (game) => {
    let progress = 5;
    const timer = setInterval(() => {
      setLoadProgress(prev => {
        if (prev >= 75) return prev;
        const next = prev + Math.random() * 3 + 1;
        return Math.min(Math.round(next), 75);
      });
    }, 400);

    const errorTimer = setTimeout(() => {
      setGameLoading(prev => { if (prev) setGameLoadError(true); return prev; });
    }, getLoadTimeoutMs(game));

    window.__gameLoadTimers = { timer, errorTimer };
  };

  const finishGameLoading = useCallback((targetProgress = 100) => {
    if (window.__gameLoadTimers) {
      clearInterval(window.__gameLoadTimers.timer);
      clearTimeout(window.__gameLoadTimers.errorTimer);
      window.__gameLoadTimers = null;
    }

    setLoadProgress(prev => Math.max(prev, targetProgress));
    setTimeout(() => {
      setGameLoading(false);
      setGameLoadError(false);
    }, 300);
  }, []);

  const openGame = useCallback(async (game) => {
    if (!game) return;
    if (isOpeningGameRef.current || gameLoading || playingGame || launchingGameId !== null) {
      return;
    }

    // 记录进入游戏前的滚动位置
    const scrollEl = homeContainerRef.current?.closest('.overflow-y-auto');
    if (scrollEl) {
      homeScrollRef.current = scrollEl.scrollTop;
    }
    if (folderScrollRef.current) {
      folderScrollPosRef.current = folderScrollRef.current.scrollTop;
    }

    isOpeningGameRef.current = true;
    setLaunchingGameId(game.id);

    try {
      if (!cloudSyncReadyRef.current) {
        // 👈 核心优化：冷启动首次云存档拉取等待保护 (最多等待 2500ms，完成即开)
        // 确保存档真正落地到 IndexedDB 再加载游戏内核，杜绝抢跑进游戏导致读档为空！
        setIsRestoringSave(true);
        try {
          const syncTask = triggerCloudSyncRef.current
            ? triggerCloudSyncRef.current()
            : cloudSyncPromiseRef.current;
          await Promise.race([
            syncTask,
            new Promise(resolve => setTimeout(resolve, 2500))
          ]);
        } finally {
          setIsRestoringSave(false);
        }
      }

      setGameLoading(true);
      setGameLoadError(false);
      setLoadProgress(0);
      setLoadStatusText("正在准备游戏资源...");
      setGameErrorMessage("");

      const isLandscape = game.is_landscape === 1;
      const targetOrientation = isLandscape ? 'landscape' : 'portrait';

      // 移动端浏览器（非原生 Capacitor）：调用浏览器全屏 API 并尝试根据配置锁定系统方向
      if (isMobile && !isCapacitor()) {
        const docEl = document.documentElement;
        const requestFS = docEl.requestFullscreen || docEl.webkitRequestFullscreen || docEl.msRequestFullscreen;
        if (requestFS) {
          try {
            requestFS.call(docEl).then(() => {
              if (screen.orientation && screen.orientation.lock) {
                screen.orientation.lock(targetOrientation).catch(() => { });
              }
            }).catch(() => { });
          } catch (e) { }
        }
      }

      // 👈 原生 Android / Capacitor 环境：进入游戏先进入原生沉浸式全屏，并根据游戏配置自动物理旋转横竖屏！
      if (isCapacitor()) {
        try {
          StatusBar.hide().catch(() => { });
          FullScreen.enterImmersive().catch(() => { });
          // 自动旋转屏幕：横屏游戏自动转横屏，竖屏游戏保持竖屏
          FullScreen.setOrientation({ orientation: targetOrientation }).catch(() => { });
          await FullScreen.clearCache().catch(() => { });
        } catch (e) { }
        // 留出 80ms 缓冲让 Android 视口完全稳定至目标方向与沉浸全屏尺寸，彻底杜绝 0x0 视口导致 WebGL/Canvas 初始化黑屏
        await new Promise(resolve => setTimeout(resolve, 80));
      }

      // 视口稳定后再挂载游戏（确保 sessionTs 在 setPlayingGame 之前初始化，保证首次渲染即可拿到最新的绝对唯一 Key 与时间戳）
      const sessionTs = Date.now();
      playStartTime.current = sessionTs;
      setPlaySessionId(sessionTs);
      setPlayingGame(game);
      gameIsMobileRef.current = isMobile; // 👈 锁定进入游戏瞬间的设备类型，防止 resize/旋转期间 isMobile 翻转摧毁 iframe

      // 👈 新增：更新最近游玩记录 (只保留核心字段，最多存 10 个，防止爆缓存)
      setRecentGames(prev => {
        const slimGame = { id: game.id, name: game.name, is_landscape: game.is_landscape };
        const newList = [slimGame, ...prev.filter(g => g.id !== game.id)].slice(0, 10);
        try {
          localStorage.setItem('litegame_recent_games_list', JSON.stringify(newList));
        } catch (storageErr) {
          console.warn("Storage quota exceeded, trying to free cache space:", storageErr);
          try {
            localStorage.removeItem('litegame_cache_games_list');
            localStorage.removeItem('litegame_cache_categories_list');
            localStorage.setItem('litegame_recent_games_list', JSON.stringify(newList));
          } catch (e) {}
        }
        return newList;
      });

      startGameLoadTimers(game);
    } finally {
      isOpeningGameRef.current = false;
      setIsRestoringSave(false);
      setLaunchingGameId(null);
    }
  }, [gameLoading, isMobile, launchingGameId, playingGame]);

  const closeGame = async () => {
    // 0. 清理所有的加载定时器，防止定时器内存泄漏和跨游戏状态污染
    if (window.__gameLoadTimers) {
      clearInterval(window.__gameLoadTimers.timer);
      clearTimeout(window.__gameLoadTimers.errorTimer);
      window.__gameLoadTimers = null;
    }

    // 1. 缓存当前游戏数据，防止组件瞬间卸载后拿不到数据
    const currentGame = playingGame;
    const startTime = playStartTime.current;
    const shouldFlushEmulatorSave = currentGame && !isH5GameType(currentGame);

    if (shouldFlushEmulatorSave) {
      try {
        const iframeWindow = gameIframeRef.current?.contentWindow;
        if (iframeWindow) {
          try {
            iframeWindow.postMessage({ type: 'FLUSH_SAVE_NOW' }, '*');
          } catch (err) {}
          if (typeof iframeWindow.EJS_flushLatestSaveToStorage === 'function') {
            await Promise.race([
              Promise.resolve(iframeWindow.EJS_flushLatestSaveToStorage()),
              new Promise(resolve => setTimeout(resolve, 800))
            ]);
          } else {
            await new Promise(resolve => setTimeout(resolve, 200));
          }
        }
      } catch (e) {
        console.warn("Flush emulator save before close failed:", e);
      }
    }

    // 👈 核心修复：彻底安全地停机并释放旧 iframe 的 WebGL 渲染管线、AudioContext、Compositor 显存与网络连接！
    // 跨域 iframe 严禁访问 contentWindow 属性（如 stop），直接重定向至 about:blank 让 Chromium 彻底卸载旧页面文档，释放 GPU Surface！
    if (gameIframeRef.current) {
      try {
        gameIframeRef.current.src = 'about:blank';
      } catch (e) { }
    }

    // 👈 原生 Android / Capacitor 环境：退出游戏恢复顶部状态栏和底部触控条，并自动恢复竖屏大厅！
    if (isCapacitor()) {
      try {
        StatusBar.show().catch(() => { });
        FullScreen.exitImmersive().catch(() => { });
        FullScreen.setOrientation({ orientation: 'portrait' }).catch(() => { });
        await FullScreen.clearCache().catch(() => { });
      } catch (e) { }
    } else if (gameIsMobileRef.current) {
      const exitFS = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
      if (exitFS && (document.fullscreenElement || document.webkitFullscreenElement)) {
        try { exitFS.call(document).catch(() => { }); } catch (e) { }
      }
      if (screen.orientation && screen.orientation.unlock) {
        try { screen.orientation.unlock(); } catch (e) { }
      }
    }

    // 👈 给 Chromium 60ms 缓冲帧让 Compositor 和 GPU 线程彻底解绑旧 Surface 并恢复窗口尺寸，再销毁 Portal DOM
    await new Promise(resolve => setTimeout(resolve, 60));

    // 2. 清空状态，关闭游戏 UI，恢复大厅界面
    setPlayingGame(null);
    setGameLoading(false);
    setGameErrorMessage("");
    setLaunchingGameId(null);
    setIsRestoringSave(false);
    isOpeningGameRef.current = false;
    setIsMaximized(false); // 👈 关闭游戏时重置放大状态，保证下次打开依然官方默认大小
    playStartTime.current = null; // 清零计时器
    setPlaySessionId(0);
    currentRomName.current = '';
    if (window.__iframeLoadFallbackTimer) {
      clearTimeout(window.__iframeLoadFallbackTimer);
      window.__iframeLoadFallbackTimer = null;
    }
    if (cloudPushTimerRef.current) {
      clearTimeout(cloudPushTimerRef.current);
      cloudPushTimerRef.current = null;
    }

    // 恢复滚动位置（无论是二级页面合集内进入游戏还是大厅直接进入）
    setTimeout(() => {
      if (activeFolder && folderScrollRef.current && folderScrollPosRef.current > 0) {
        folderScrollRef.current.scrollTop = folderScrollPosRef.current;
      } else {
        const scrollEl = homeContainerRef.current?.closest('.overflow-y-auto');
        if (scrollEl && homeScrollRef.current > 0) {
          scrollEl.scrollTop = homeScrollRef.current;
        }
      }
    }, 50);

    // 3. 在后台静默执行云同步（去掉了 await，不再阻塞 UI，force=true 确保关闭时必上云）
    pushLocalToCloud(true);

    // 4. 在后台静默计算并上报游玩时间
    if (startTime && currentGame) {
      const durationMinutes = (Date.now() - startTime) / 1000 / 60;
      if (durationMinutes > 0.1) {
        fetchWithAuth('/api/user/playtime', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            game_id: currentGame.id,
            rom_name: currentRomName.current || '',
            duration: durationMinutes
          })
        }).catch(e => console.error("Failed to record playtime", e));
      }
    }
  };

  // 👈 新增：专门用于控制游戏窗口重载的 Key 和刷新函数
  const [refreshKey, setRefreshKey] = useState(0);

  const refreshGame = () => {
    setGameLoading(true);
    setGameLoadError(false);
    setGameErrorMessage("");
    setLoadProgress(0);
    setRefreshKey(prev => prev + 1); // 触发 iframe 重新挂载

    if (window.__gameLoadTimers) {
      clearInterval(window.__gameLoadTimers.timer);
      clearTimeout(window.__gameLoadTimers.errorTimer);
    }

    startGameLoadTimers(playingGame);
  };

  // 👈 TV 遥控器返回键与 Android 原生物理返回键适配：游玩时按返回退出游戏，在大厅二级页面时返回上一层
  useEffect(() => {
    let backListener = null;

    if (isCapacitor()) {
      App.addListener('backButton', ({ canGoBack }) => {
        if (playingGame) {
          // 如果当前正在游戏界面，遥控器/设备返回键优雅退出当前游戏
          closeGame();
        } else if (activeFolder) {
          // 如果当前在合集二级页面，返回键关闭合集返回大厅
          closeFolder();
        } else if (canGoBack) {
          window.history.back();
        } else {
          App.exitApp();
        }
      }).then(l => {
        backListener = l;
      }).catch(() => { });
    }

    // 键盘/TV 遥控器映射事件 (Escape / GoBack)
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' || e.keyCode === 27 || e.key === 'GoBack') {
        if (playingGame) {
          e.preventDefault();
          closeGame();
        } else if (activeFolder) {
          e.preventDefault();
          closeFolder();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      if (backListener) {
        backListener.remove();
      }
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [playingGame, activeFolder, closeGame, closeFolder]);

  // 👈 新增：切换模拟器内部 ROM 选择弹窗的显隐
  const handleOpenRomSelector = () => {
    try {
      if (gameIframeRef.current && gameIframeRef.current.contentWindow) {
        if (typeof gameIframeRef.current.contentWindow.toggleRomSelector === 'function') {
          gameIframeRef.current.contentWindow.toggleRomSelector();
        } else if (typeof gameIframeRef.current.contentWindow.openRomSelector === 'function') {
          gameIframeRef.current.contentWindow.openRomSelector();
        }
      }
    } catch (e) {
      console.error("Failed to toggle ROM selector inside iframe", e);
    }
  };

  // 👈 新增：切换模拟器按键与手柄自定义设置弹窗
  const handleToggleControlSettings = () => {
    try {
      if (gameIframeRef.current && gameIframeRef.current.contentWindow) {
        if (typeof gameIframeRef.current.contentWindow.toggleControlSettings === 'function') {
          gameIframeRef.current.contentWindow.toggleControlSettings();
        } else if (typeof gameIframeRef.current.contentWindow.openControlSettings === 'function') {
          gameIframeRef.current.contentWindow.openControlSettings();
        } else {
          gameIframeRef.current.contentWindow.postMessage({ type: 'TOGGLE_CONTROL_SETTINGS' }, '*');
        }
      }
    } catch (e) {
      console.error("Failed to toggle control settings inside iframe", e);
    }
  };

  const handleIframeLoad = (e) => {
    // 忽略 about:blank 卸载阶段触发的无用事件
    if (e.target && e.target.src && e.target.src.includes('about:blank')) return;

    try {
      const iframe = e.target;
      const iframeDoc = iframe.contentDocument || iframe.contentWindow.document;
      const bodyText = iframeDoc.body ? iframeDoc.body.innerText.trim() : "";

      // 检查 body 是否是后端的 JSON 报错信息
      if (bodyText.startsWith("{") && bodyText.endsWith("}")) {
        const errObj = JSON.parse(bodyText);
        if (errObj.error) {
          setGameLoadError(true);
          setGameErrorMessage(errObj.message || "游戏文件加载失败");
          return; // 保持 gameLoading 为 true，在遮罩中展示错误指引
        }
      }
    } catch (err) {
      console.log("Iframe同源安全检查跳过 (或者发生未知异常):", err);
    }

    if (!playingGame) return;
    if (isH5GameType(playingGame)) {
      setTimeout(() => {
        finishGameLoading(100);
      }, 500);
    } else {
      // 👈 核心修复：模拟器与 Flash 游戏内部会在引擎真正就绪并开始渲染时通过 postMessage 发送 GAME_STARTED / GAME_UI_READY 精准关闭遮罩；
      // 此处仅设置 10 秒保底防死锁定时器，防止极端异常情况下遮罩永久不关闭；绝不在 600ms 过早提前关闭遮罩导致露底黑屏
      if (window.__iframeLoadFallbackTimer) clearTimeout(window.__iframeLoadFallbackTimer);
      window.__iframeLoadFallbackTimer = setTimeout(() => {
        finishGameLoading(100);
      }, 10000);
    }
  };

  // 👈 新增：监听模拟器内部发出的游戏切换及 ROM 变化事件
  useEffect(() => {
    const handleMessage = (e) => {
      if (!e.data) return;
      // 👈 核心修复：放行同源消息、当前游戏 iframe 直接发出的消息以及配置的远程服务端消息
      const isOurIframe = gameIframeRef.current && e.source === gameIframeRef.current.contentWindow;
      const baseOrigin = getBaseOrigin();
      const isAllowedOrigin = !e.origin || e.origin === 'null' || e.origin === window.location.origin || (baseOrigin && e.origin === baseOrigin);
      if (!isOurIframe && !isAllowedOrigin) return;
      if (e.data.type === 'SWITCH_GAME') {
        const targetGame = games.find(g => g.id === e.data.gameId);
        if (targetGame) {
          closeGame();
          setTimeout(() => {
            openGame(targetGame);
          }, 80);
        }
      } else if (e.data.type === 'GAME_ROM_CHANGED') {
        currentRomName.current = e.data.romName || e.data.cleanRomName || '';
      } else if (e.data.type === 'GAME_SAVE_UPDATED') {
        const { saveKey, base64 } = e.data;
        if (saveKey && base64) {
          cloudSaveCacheRef.current[saveKey] = base64;
          try { localStorage.setItem(saveKey, base64); } catch (err) {}
          try {
            const bytes = base64ToUint8(base64);
            if (bytes) SaveDB.set(saveKey, bytes);
          } catch (err) {}
        }
        isSaveDirtyRef.current = true;
        // 👈 核心修复：游玩期间严禁立即发起全库同步与网络请求，避免阻断 WASM 音画 60 帧！
        // 采用 60 秒防抖延迟同步；当用户关闭游戏或切换后台时会立即保底同步
        if (cloudPushTimerRef.current) {
          clearTimeout(cloudPushTimerRef.current);
        }
        cloudPushTimerRef.current = setTimeout(() => {
          pushLocalToCloud();
        }, 60000);
      } else if (e.data.type === 'FLASH_PAD_CONFIG_UPDATED') {
        const { storageKey, configStr } = e.data;
        if (storageKey && configStr) {
          cloudSaveCacheRef.current[storageKey] = configStr;
        }
        isSaveDirtyRef.current = true;
        if (cloudPushTimerRef.current) {
          clearTimeout(cloudPushTimerRef.current);
        }
        cloudPushTimerRef.current = setTimeout(() => {
          pushLocalToCloud();
        }, 15000);
      } else if (e.data.type === 'GAME_LOADING_PROGRESS') {
        if (window.__gameLoadTimers && window.__gameLoadTimers.timer) {
          clearInterval(window.__gameLoadTimers.timer);
          window.__gameLoadTimers.timer = null;
        }
        if (e.data.text) setLoadStatusText(e.data.text);
        if (typeof e.data.percent === 'number') {
          setLoadProgress(prev => Math.max(prev, e.data.percent));
        }
      } else if (e.data.type === 'GAME_UI_READY') {
        finishGameLoading(92);
      } else if (e.data.type === 'GAME_STARTED' || e.data.type === 'GAME_LOADED') {
        finishGameLoading(100);
      } else if (e.data.type === 'GAME_LOAD_FAILED') {
        if (window.__gameLoadTimers) {
          clearInterval(window.__gameLoadTimers.timer);
          clearTimeout(window.__gameLoadTimers.errorTimer);
          window.__gameLoadTimers = null;
        }
        setGameLoadError(true);
        setGameErrorMessage(e.data.message || "游戏加载失败");
      }
      // ========== 👈 核心修复：Capacitor 安卓端跨域存档桥接 ==========
      // 在 Capacitor 环境下，主应用运行在 http://localhost，而游戏 iframe 加载自远程服务器
      // 两者 origin 不同，导致 iframe 无法访问主应用的 IndexedDB/localStorage 存档数据
      // 以下三个消息处理器构成完整的跨域存档桥接通道

      // 1. 模拟器/Flash 游戏：iframe 请求读取指定 saveKey 的存档
      else if (e.data.type === 'SAVE_LOAD_REQUEST') {
        const { saveKey, requestId } = e.data;
        if (saveKey && requestId && e.source) {
          (async () => {
            let base64Data = null;
            let source = 'none';
            try {
              const idbBytes = await SaveDB.get(saveKey);
              if (idbBytes) {
                const bytes = normalizeSaveBytes(idbBytes);
                if (bytes && bytes.length > 0) {
                  base64Data = uint8ToBase64(bytes);
                  source = 'indexeddb';
                }
              }
            } catch (err) {}
            if (!base64Data) {
              try {
                const lsData = localStorage.getItem(saveKey);
                if (lsData) { base64Data = lsData; source = 'localstorage'; }
              } catch (err) {}
            }
            try {
              e.source.postMessage({ type: 'SAVE_LOAD_RESPONSE', requestId, saveKey, base64: base64Data, source }, '*');
              if (base64Data) console.log(`📤 [存档桥接] 已发送存档 ${saveKey} → iframe (${source})`);
            } catch (err) {}
          })();
        }
      }
      // 2. H5 游戏桥接页就绪：注入该游戏关联的云存档键值对
      else if (e.data.type === 'H5_BRIDGE_READY') {
        const { gameId } = e.data;
        if (gameId && e.source) {
          try {
            const saves = {};
            const keyMapStr = localStorage.getItem('litegame_h5_key_map');
            const keyMap = keyMapStr ? JSON.parse(keyMapStr) : {};
            // 收集属于该游戏的所有 localStorage 键
            for (const [key, gid] of Object.entries(keyMap)) {
              if (String(gid) === String(gameId)) {
                const val = localStorage.getItem(key);
                if (val !== null) saves[key] = val;
              }
            }
            // 同时注入 h5_key_map 本身，以便桥接页维护映射
            saves['litegame_h5_key_map'] = JSON.stringify(keyMap);
            e.source.postMessage({ type: 'H5_SAVE_INJECT', saves }, '*');
            console.log(`📤 [H5桥接] 已向游戏 ${gameId} 注入 ${Object.keys(saves).length} 个云存档键`);
          } catch (err) {}
        }
      }
      // 3. H5 桥接页上报存档变更：同步到主应用的 localStorage 和云缓存
      else if (e.data.type === 'H5_SAVE_UPDATED') {
        const { gameId: gid, changes } = e.data;
        if (changes && typeof changes === 'object') {
          const keyMapStr = localStorage.getItem('litegame_h5_key_map');
          const keyMap = keyMapStr ? JSON.parse(keyMapStr) : {};
          let mapChanged = false;
          for (const [key, value] of Object.entries(changes)) {
            try { localStorage.setItem(key, value); } catch (err) {}
            cloudSaveCacheRef.current[key] = value;
            if (gid && keyMap[key] !== String(gid)) {
              keyMap[key] = String(gid);
              mapChanged = true;
            }
          }
          if (mapChanged) {
            localStorage.setItem('litegame_h5_key_map', JSON.stringify(keyMap));
          }
          isSaveDirtyRef.current = true;
          if (cloudPushTimerRef.current) clearTimeout(cloudPushTimerRef.current);
          cloudPushTimerRef.current = setTimeout(() => { pushLocalToCloud(); }, 30000);
        }
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [closeGame, finishGameLoading, games, openGame, pushLocalToCloud]);


  const renderGamePlayer = () => {
    if (!playingGame) return null;
    const rawType = (playingGame.game_type || '').toUpperCase();
    const isLandscapeGame = playingGame.is_landscape === 1;
    const isH5Web = isH5WebType(playingGame);
    const isH5Game = isH5GameType(playingGame);
    const isEmulator = !isH5Game;

    const token = localStorage.getItem('litegame_token');
    const tokenQuery = token ? `?token=${encodeURIComponent(token)}` : '';
    const separator = tokenQuery ? '&' : '?';
    const activeSessionId = playSessionId || playStartTime.current || Date.now();
    const cacheBuster = `_t=${activeSessionId}`;
    // 👈 核心修复：使用锁定的 gameIsMobileRef.current 代替实时 isMobile
    // 防止浏览器窗口变换大小、切换标签或手机旋转屏幕时 isMobile 翻转引发 mobile/PC 分支切换、iframe 被销毁重建而导致游戏退出
    const gameMobile = gameIsMobileRef.current;
    const serverOrigin = isCapacitor() ? (getBaseOrigin() || '') : '';
    const serverParam = serverOrigin ? `&server=${encodeURIComponent(serverOrigin)}` : '';

    const rawGameSrc = rawType === 'FLASH'
      ? `/emulator/ruffle.html${tokenQuery}${separator}id=${playingGame.id}&type=FLASH&isMobile=${gameMobile}&isLandscape=${isLandscapeGame}${serverParam}&${cacheBuster}`
      : isEmulator
        ? `/emulator/emulatorjs.html${tokenQuery}${separator}id=${playingGame.id}&type=${rawType}&isMobile=${gameMobile}&isLandscape=${isLandscapeGame}${serverParam}&${cacheBuster}`
        : `/play/${playingGame.id}/index.html${tokenQuery}${separator}${cacheBuster}`;

    // 👈 核心架构修复：
    // 模拟器/Flash 引擎与 WASM 核心已完整打包内置在安卓 APK (assets/public/emulator) 中，
    // 在安卓端必须始终以相对路径加载(http://localhost/emulator/...)，从而实现 0ms 本地秒开、免网络下载 10MB+ 的 WASM 核心包；
    // 同时与主应用保持 100% 同源(同为 http://localhost)，天然直接共享本地 SaveDB(IndexedDB) 和 localStorage，
    // 云存档秒读秒存，彻底免去脆弱的跨域 postMessage 桥接与 5 秒死等超时！
    // 仅远端服务端托管的 H5 网页游戏需要通过 buildFullUrl 补全远端地址。
    const gameSrc = isEmulator ? rawGameSrc : buildFullUrl(rawGameSrc);

    if (gameMobile) {
      const isPortraitScreen = windowDim.w < windowDim.h;
      // 仅纯模拟器（isEmulator，如FC/GBA/街机）在竖屏时才使用外层 CSS rotate(90deg) 代劳模拟横屏；
      // H5 小游戏及 H5 全屏网页严禁套用 CSS 旋转，避免与 H5 游戏引擎自带旋转叠加导致 180 度上下倒转
      const needRotate = isEmulator && isLandscapeGame && isPortraitScreen;
      const screenW = windowDim.w || (typeof window !== 'undefined' ? window.innerWidth : 375);
      const screenH = windowDim.h || (typeof window !== 'undefined' ? window.innerHeight : 812);

      // 👈 核心修复：使用确切像素值替代 100dvh，彻底兼容老版 Android WebView 并防止瓦片显存崩溃
      const containerStyle = needRotate ? {
        position: 'fixed', top: 0, left: 0,
        width: `${screenH}px`,
        height: `${screenW}px`,
        transform: 'rotate(90deg)',
        transformOrigin: 'top left',
        marginLeft: `${screenW}px`,
        zIndex: 9999,
      } : {
        position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
        width: '100%',
        height: '100%',
        zIndex: 9999,
      };

      return (
        <div className="bg-black relative overflow-hidden" style={containerStyle}>
          {isH5Game ? (
            <H5FloatingCloseButton
              onClose={closeGame}
              onRefresh={refreshGame}
              isMobile={true}
            />
          ) : (
            <MobileFloatingGameMenu
              game={playingGame}
              isEmulator={isEmulator}
              rawType={rawType}
              needRotate={needRotate}
              containerDim={windowDim}
              onToggleControls={handleToggleControlSettings}
              onOpenRomSelector={handleOpenRomSelector}
              onCloseGame={closeGame}
            />
          )}

          <div className={`w-full h-full relative bg-black ${isH5Web ? 'overflow-auto' : 'overflow-hidden'}`}>
            {gameLoading && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0b0b0f] z-10 p-6 text-center animate-in fade-in duration-200">
                {gameLoadError ? (
                  <>
                    <AlertCircle className="w-12 h-12 text-red-500 mb-4 opacity-75 animate-bounce" />
                    <p className="text-sm font-black text-white mb-2">启动游戏失败</p>
                    <p className="text-xs font-bold text-gray-400 max-w-[280px] leading-relaxed mb-4">
                      {gameErrorMessage || "游戏文件加载缓慢，或启动路径已失效。"}
                    </p>
                    <button
                      onClick={closeGame}
                      className="px-6 py-2.5 bg-red-500 text-white rounded-2xl text-xs font-bold active:scale-95 shadow-lg shadow-red-500/20 transition-all"
                    >
                      返回游戏大厅
                    </button>
                  </>
                ) : (
                  <>
                    <div className="relative mb-6">
                      <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-indigo-600 to-purple-600 flex items-center justify-center text-white shadow-xl shadow-indigo-500/30 animate-pulse">
                        <Gamepad2 size={32} />
                      </div>
                      <div className="absolute -inset-2 rounded-3xl border-2 border-indigo-500/40 animate-spin border-t-transparent border-r-transparent" />
                    </div>
                    <p className="text-base font-black text-white mb-1 tracking-tight truncate max-w-[260px]">{playingGame.name}</p>
                    <span className="text-[10px] font-black uppercase tracking-widest text-indigo-400 bg-indigo-500/10 border border-indigo-500/20 px-2.5 py-0.5 rounded-full mb-6">
                      {isEmulator ? `${rawType} 模拟器` : (isH5Web ? 'H5 全屏网页' : 'H5 网页游戏')}
                    </span>

                    <div className="text-4xl font-black tracking-tighter text-transparent bg-clip-text bg-gradient-to-b from-white to-gray-400 mb-2 drop-shadow-xl" style={{ WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
                      {loadProgress}%
                    </div>
                    <div className="text-[10px] font-bold text-indigo-300 max-w-[80%] text-center leading-relaxed">
                      {loadStatusText || "⚡ 正在准备游戏资源..."}
                    </div>
                  </>
                )}
              </div>
            )}
            <iframe
              ref={gameIframeRef}
              key={`mobile-game-${playingGame.id}-${activeSessionId}-${refreshKey}`}
              src={gameSrc}
              className="w-full h-full border-none bg-black block"
              allow="autoplay; fullscreen; gamepad; camera; microphone; xr-spatial-tracking; midi; display-capture"
              title={playingGame.name}
              onLoad={handleIframeLoad}
              scrolling={isH5Web ? "auto" : "no"}
            />
          </div>
        </div>
      );
    }

    // ----- PC 端渲染逻辑 -----
    else {
      // 👈 新增：针对 H5 全屏独立网页/应用，不包裹手机外壳，直接铺满窗口
      if (isH5Web) {
        return (
          <div className="fixed inset-0 z-[100] bg-black animate-in fade-in duration-300 flex flex-col w-full h-full overflow-hidden">
            {/* 右上角悬浮自动贴边透明控制条 */}
            <H5FloatingCloseButton
              onClose={closeGame}
              onRefresh={refreshGame}
              isMobile={false}
            />

            <div className="flex-1 relative bg-black w-full h-full overflow-auto">
              {gameLoading && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0b0b0f] z-10 p-6 text-center animate-in fade-in duration-200">
                  {gameLoadError ? (
                    <>
                      <AlertCircle className="w-12 h-12 text-red-500 mb-4 opacity-75 animate-bounce" />
                      <p className="text-sm font-black text-white mb-2">启动游戏失败</p>
                      <p className="text-xs font-bold text-gray-400 max-w-[280px] leading-relaxed mb-4">
                        {gameErrorMessage || "游戏文件加载缓慢，或启动路径已失效。"}
                      </p>
                      <button
                        onClick={closeGame}
                        className="px-6 py-2.5 bg-red-500 text-white rounded-2xl text-xs font-bold active:scale-95 shadow-lg shadow-red-500/20 transition-all"
                      >
                        返回游戏大厅
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="relative mb-6">
                        <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-indigo-600 to-purple-600 flex items-center justify-center text-white shadow-xl shadow-indigo-500/30 animate-pulse">
                          <Gamepad2 size={32} />
                        </div>
                        <div className="absolute -inset-2 rounded-3xl border-2 border-indigo-500/40 animate-spin border-t-transparent border-r-transparent" />
                      </div>
                      <p className="text-base font-black text-white mb-1 tracking-tight truncate max-w-[260px]">{playingGame.name}</p>
                      <span className="text-[10px] font-black uppercase tracking-widest text-indigo-400 bg-indigo-500/10 border border-indigo-500/20 px-2.5 py-0.5 rounded-full mb-6">
                        H5 全屏网页
                      </span>

                      <div className="text-4xl font-black tracking-tighter text-transparent bg-clip-text bg-gradient-to-b from-white to-gray-400 mb-2 drop-shadow-xl" style={{ WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
                        {loadProgress}%
                      </div>
                      <div className="text-[10px] font-bold text-indigo-300 max-w-[80%] text-center leading-relaxed">
                        {loadStatusText || "⚡ 正在准备游戏资源..."}
                      </div>
                    </>
                  )}
                </div>
              )}
              <iframe
                ref={gameIframeRef}
                key={`pc-h5web-${playingGame.id}-${activeSessionId}-${refreshKey}`}
                src={gameSrc}
                className="w-full h-full border-none block bg-black"
                allow="autoplay; fullscreen; gamepad; camera; microphone; xr-spatial-tracking; midi; display-capture"
                onLoad={handleIframeLoad}
                title={playingGame.name}
                scrolling="auto"
              />
            </div>
          </div>
        );
      }

      const showMaximizeBtn = true;

      const getPcWindowDimensions = () => {
        if (isMaximized) return { width: '100%', height: '100%' };
        if (isEmulator) {
          switch (rawType) {
            case 'NDS':
              return { width: '560px', height: '720px' };
            case 'GBA':
              return { width: '800px', height: '533px' };
            case 'J2ME':
            case 'JAR':
              return isLandscapeGame === 1
                ? { width: '750px', height: '480px' }
                : { width: '480px', height: '750px' };
            case 'FLASH':
            case 'SWF':
              return isLandscapeGame === 0
                ? { width: '520px', height: '750px' }
                : { width: '854px', height: '600px' };
            default:
              return isLandscapeGame === 0
                ? { width: '500px', height: '750px' }
                : { width: '800px', height: '600px' };
          }
        }
        return {
          width: isLandscapeGame ? '854px' : '375px',
          height: isLandscapeGame ? '480px' : '812px'
        };
      };

      const pcDim = getPcWindowDimensions();

      return (
        <div className={`fixed inset-0 z-[100] bg-black/60 backdrop-blur-md flex flex-row items-center justify-center gap-6 animate-in fade-in duration-300 ${isMaximized ? 'p-0' : 'p-6'}`}>
          <div
            className={`relative bg-black shadow-2xl flex flex-col overflow-hidden ring-1 ring-white/10 transition-all duration-300 ease-in-out ${isMaximized ? 'rounded-none border-none' : 'rounded-[36px] border-[8px] border-[#2C2C2E]'
              }`}
            style={{
              width: pcDim.width,
              height: pcDim.height,
              maxWidth: '100%', maxHeight: '100%'
            }}
          >
            <div className="flex justify-between items-center px-4 py-2 bg-[#1C1C1E] z-20 shrink-0 select-none border-b border-black">
              <div className="flex items-center gap-2">
                <div className="flex gap-1.5">
                  <div className="w-3 h-3 rounded-full bg-red-500 cursor-pointer hover:bg-red-400 transition-colors" onClick={closeGame} title="关闭游戏"></div>
                  <div className="w-3 h-3 rounded-full bg-green-500 cursor-pointer hover:bg-green-400 transition-colors" onClick={refreshGame} title="刷新游戏"></div>
                  {showMaximizeBtn && (
                    <div
                      className="w-3 h-3 rounded-full bg-blue-500 cursor-pointer hover:bg-blue-400 transition-colors"
                      onClick={() => setIsMaximized(!isMaximized)}
                      title={isMaximized ? "还原窗口" : "最大化窗口"}
                    ></div>
                  )}
                </div>
                <div className="ml-2 font-bold text-xs text-gray-400 flex items-center gap-1.5 select-none max-w-[80px] xs:max-w-[120px] sm:max-w-[180px]">
                  <Gamepad2 size={12} className="shrink-0" />
                  <span className="truncate">{playingGame.name}</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <div className="text-[10px] font-bold text-gray-500 uppercase tracking-widest bg-black/50 px-2 py-1 rounded-md max-w-[100px] sm:max-w-[120px] truncate">
                  {user?.nickname || user?.username || 'PLAYER'}
                </div>
                {isEmulator && (
                  <div className="flex items-center gap-1.5 ml-1">
                    {rawType !== 'J2ME' && rawType !== 'JAR' && (
                      <button
                        onClick={handleToggleControlSettings}
                        className="text-[9px] font-extrabold text-amber-400 hover:text-amber-300 hover:bg-amber-500/20 bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.5 rounded transition-all active:scale-95"
                      >
                        按键设置
                      </button>
                    )}
                    <button
                      onClick={handleOpenRomSelector}
                      className="text-[9px] font-extrabold text-indigo-400 hover:text-indigo-300 hover:bg-indigo-500/20 bg-indigo-500/10 border border-indigo-500/20 px-1.5 py-0.5 rounded transition-all active:scale-95"
                    >
                      游戏列表
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="flex-1 relative bg-[#0a0a0a]">
              {gameLoading && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0b0b0f] z-10 p-6 text-center animate-in fade-in duration-200">
                  {gameLoadError ? (
                    <>
                      <AlertCircle className="w-12 h-12 text-red-500 mb-4 opacity-75 animate-bounce" />
                      <p className="text-sm font-black text-white mb-2">启动游戏失败</p>
                      <p className="text-xs font-bold text-gray-400 max-w-[280px] leading-relaxed mb-4">
                        {gameErrorMessage || "游戏文件加载缓慢，或启动路径已失效。"}
                      </p>
                      <button
                        onClick={closeGame}
                        className="px-6 py-2.5 bg-red-500 text-white rounded-2xl text-xs font-bold active:scale-95 shadow-lg shadow-red-500/20 transition-all"
                      >
                        返回游戏大厅
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="relative mb-6">
                        <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-indigo-600 to-purple-600 flex items-center justify-center text-white shadow-xl shadow-indigo-500/30 animate-pulse">
                          <Gamepad2 size={32} />
                        </div>
                        <div className="absolute -inset-2 rounded-3xl border-2 border-indigo-500/40 animate-spin border-t-transparent border-r-transparent" />
                      </div>
                      <p className="text-base font-black text-white mb-1 tracking-tight truncate max-w-[260px]">{playingGame.name}</p>
                      <span className="text-[10px] font-black uppercase tracking-widest text-indigo-400 bg-indigo-500/10 border border-indigo-500/20 px-2.5 py-0.5 rounded-full mb-6">
                        {isEmulator ? `${rawType} 模拟器` : 'H5 网页游戏'}
                      </span>

                      <div className="text-4xl font-black tracking-tighter text-transparent bg-clip-text bg-gradient-to-b from-white to-gray-400 mb-2 drop-shadow-xl" style={{ WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
                        {loadProgress}%
                      </div>
                      <div className="text-[10px] font-bold text-indigo-300 max-w-[80%] text-center leading-relaxed">
                        {loadStatusText || "⚡ 正在准备游戏资源..."}
                      </div>
                    </>
                  )}
                </div>
              )}
              <iframe
                ref={gameIframeRef}
                key={`pc-game-${playingGame.id}-${activeSessionId}-${refreshKey}`}
                src={gameSrc}
                className="w-full h-full border-none block"
                allow="autoplay; fullscreen; gamepad; camera; microphone; xr-spatial-tracking; midi; display-capture"
                onLoad={handleIframeLoad}
                title={playingGame.name}
                scrolling="no"
              />
            </div>
          </div>

          {/* PC 键盘操作提示卡片 */}
          {!isMaximized && isEmulator && rawType !== 'J2ME' && rawType !== 'JAR' && rawType !== 'FLASH' && rawType !== 'SWF' && (
            <div className="w-[240px] shrink-0 bg-[#1C1C1E]/95 border border-white/10 rounded-[28px] p-5 shadow-2xl backdrop-blur-md animate-in slide-in-from-right-8 fade-in duration-300 flex flex-col gap-4 text-white select-none">
              <div className="text-center font-bold text-sm tracking-widest text-indigo-400 border-b border-white/10 pb-3">
                模拟器操作提示
              </div>
              <div className="text-xs text-gray-400 leading-relaxed font-medium space-y-3">
                <p className="font-bold text-indigo-300">🎮 默认键盘按键：</p>
                <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-300 font-mono">
                  <li>方向键：键盘方向键</li>
                  <li>A / B 键：键盘 Z / X</li>
                  <li>选择 / 开始：Shift / Enter</li>
                  <li>L / R 肩键：键盘 A / S</li>
                </ul>
                <p className="pt-2 border-t border-white/5 text-[11px] text-gray-400">⚙️ 您可以点击模拟器下方的<b>齿轮图标</b>，在设置菜单中自定义键盘按键与手柄映射。</p>
              </div>
            </div>
          )}
        </div>
      );
    }
    return null;
  };

  // --- 游戏大厅主体渲染 ---
  return (
    <div ref={homeContainerRef} className="flex flex-col min-h-full pb-10 relative overflow-x-hidden">
      {/* 顶部右上角梦幻高斯模糊渐变环境动效（随外观自适应，轻柔往右下角延伸） */}
      <div
        className="absolute -top-12 -right-12 w-80 h-96 sm:w-[460px] sm:h-[500px] pointer-events-none overflow-hidden z-0 select-none"
        aria-hidden="true"
      >
        {/* 主渐变浮动气泡 */}
        <div
          className="absolute -top-6 -right-6 w-60 h-60 sm:w-80 sm:h-80 rounded-full blur-[72px] sm:blur-[92px] ambient-orb-1"
          style={{ background: 'var(--theme-glow-orb-1)' }}
        />
        {/* 往右下方延伸的次级轻柔气泡 */}
        <div
          className="absolute top-24 right-4 w-44 h-44 sm:w-64 sm:h-64 rounded-full blur-[55px] sm:blur-[75px] ambient-orb-2"
          style={{ background: 'var(--theme-glow-orb-2)' }}
        />
      </div>

      <header className="px-5 pt-safe-top pb-4 glass-header border-none relative z-20">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-baseline gap-2">
            <h1 className="text-2xl font-black tracking-tighter text-gray-900 dark:text-white">轻游戏</h1>
            {loading && games.length > 0 && (
              <span className="text-[10px] font-black text-indigo-500 bg-indigo-500/10 px-2.5 py-1 rounded-full flex items-center gap-1 animate-pulse select-none">
                <Loader2 size={10} className="animate-spin" /> 同步中
              </span>
            )}
            {/* 在手机上隐藏游戏总数，给最近游玩按钮腾出空间 */}
            {!loading && <span className="text-[11px] font-bold text-gray-400 tracking-widest uppercase hidden sm:inline">共 {filteredGames.length} 款游戏</span>}
          </div>
          {/* 👈 顶部操作按钮区：外观（调色板）与最近游玩 */}
          <div className="flex items-center gap-2">
            <button
              onClick={() => setIsThemeModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-purple-500/10 text-purple-600 dark:text-purple-400 text-xs font-bold active:scale-95 transition-all hover:bg-purple-500/20"
              title="切换视觉外观与游戏厅风格"
            >
              <Palette size={14} /> 外观
            </button>
            <button
              onClick={() => setIsRecentModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-xs font-bold active:scale-95 transition-all hover:bg-indigo-500/20"
            >
              <Clock size={14} /> 最近游玩
            </button>
          </div>
        </div>
        <div className="relative">
          <input
            type="text"
            placeholder="寻找有趣的灵魂..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-gray-100 dark:bg-white/5 dark:text-white border-none rounded-2xl py-3 pl-11 pr-4 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--theme-accent)] transition-all font-medium"
          />
          <Search className="absolute left-4 top-3.5 text-gray-400" size={18} />
        </div>
      </header>

      <div className="px-5 py-4 overflow-x-auto no-scrollbar flex gap-2 sticky top-[calc(60px+env(safe-area-inset-top))] z-20 bg-transparent">
        <button
          onClick={() => setSelectedCategory('all')}
          onFocus={(e) => e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })}
          className={`px-4 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all duration-300 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:scale-105 ${selectedCategory === 'all'
              ? 'theme-btn-active scale-[1.03]'
              : 'bg-white dark:bg-white/5 text-gray-500 dark:text-gray-400 border border-black/5 dark:border-white/5'
            }`}
        >
          全部
        </button>
        {categories.map(cat => (
          <button
            key={cat.id}
            onClick={() => setSelectedCategory(cat.id.toString())}
            onFocus={(e) => e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })}
            className={`px-4 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all duration-300 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:scale-105 ${selectedCategory === cat.id.toString()
                ? 'theme-btn-active scale-[1.03]'
                : 'bg-white dark:bg-white/5 text-gray-500 dark:text-gray-400 border border-black/5 dark:border-white/5'
              }`}
          >
            {cat.name}
          </button>
        ))}
      </div>

      <main className="px-5 mt-4">
        {loading && games.length === 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 2xl:grid-cols-10 gap-3 sm:gap-4 animate-in fade-in duration-300">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(i => (
              <div key={i} className="flex flex-col bg-white dark:bg-[#1C1C1E] rounded-lg overflow-hidden border border-black/5 dark:border-white/5 game-card-shadow animate-pulse">
                {/* 封面占位骨架 */}
                <div className="aspect-video bg-gray-200 dark:bg-white/5 flex items-center justify-center">
                  <Gamepad2 className="w-8 h-8 text-gray-300 dark:text-white/10" />
                </div>
                {/* 文字占位骨架 */}
                <div className="p-3 space-y-2">
                  <div className="h-4 bg-gray-200 dark:bg-white/5 rounded-full w-3/4"></div>
                  <div className="h-3 bg-gray-200 dark:bg-white/5 rounded-full w-1/2"></div>
                </div>
              </div>
            ))}
          </div>
        ) : displayedGames.length > 0 ? (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 2xl:grid-cols-10 gap-3 sm:gap-4">
              {displayedGames.map((item) => {
                if (item.isFolder) {
                  return (
                    <FolderCardItem
                      key={item.id}
                      folder={item}
                      onOpenFolder={openFolder}
                      getAuthenticatedUrl={getAuthenticatedUrl}
                    />
                  );
                }
                return (
                  <GameCardItem
                    key={item.id}
                    game={item}
                    categories={categories}
                    isLaunchLocked={isLaunchLocked}
                    launchingGameId={launchingGameId}
                    isRestoringSave={isRestoringSave}
                    onOpenGame={openGame}
                    renderBadge={renderBadge}
                    getAuthenticatedUrl={getAuthenticatedUrl}
                  />
                );
              })}
            </div>

            {/* 滑动到底部时的触底加载拦截器 */}
            {visibleCount < groupedDisplayItems.length && (
              <div ref={loadMoreRef} className="w-full py-10 flex justify-center items-center text-gray-400">
                <Loader2 className="w-6 h-6 animate-spin opacity-50" />
              </div>
            )}
          </>
        ) : (
          <div className="py-20 flex flex-col items-center justify-center text-gray-400">
            <Gamepad2 size={48} className="mb-4 opacity-10" />
            <p className="text-sm font-bold">没有找到相关游戏</p>
          </div>
        )}
      </main>
      {/* 👈 新增：最近游玩弹窗 (适配了移动端底部弹出和 PC 端居中) */}
      {isRecentModalOpen && (
        <div
          className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-5 animate-in fade-in duration-200 cursor-pointer"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsRecentModalOpen(false);
            }
          }}
        >
          <div
            className="w-full sm:max-w-sm bg-white dark:bg-[#1C1C1E] rounded-t-[32px] sm:rounded-[32px] shadow-2xl animate-in slide-in-from-bottom-full sm:zoom-in-95 duration-300 relative border border-black/5 dark:border-white/5 overflow-hidden flex flex-col max-h-[80vh] cursor-default"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 border-b border-black/5 dark:border-white/5 flex justify-between items-center shrink-0">
              {/* 👈 核心修复：用 div 包裹标题和清除按钮，方便横向排列 */}
              <div className="flex items-center gap-3">
                <h3 className="font-black text-lg flex items-center gap-2"><Clock size={20} className="text-indigo-500" /> 最近游玩</h3>

                {/* 只有当存在游玩记录时，才显示清除按钮 */}
                {recentGames.length > 0 && (
                  <button
                    onClick={() => {
                      setRecentGames([]); // 1. 清空前端状态
                      localStorage.removeItem('litegame_recent_games_list'); // 2. 清除本地缓存
                    }}
                    className="text-[10px] font-bold text-gray-400 hover:text-red-500 bg-gray-100 dark:bg-white/5 px-2 py-1 rounded-full active:scale-95 transition-all"
                  >
                    清除记录
                  </button>
                )}
              </div>

              <button onClick={() => setIsRecentModalOpen(false)} className="text-gray-400 hover:text-gray-600 active:scale-90 transition-all"><X size={24} /></button>
            </div>
            <div className="p-3 overflow-y-auto no-scrollbar flex-1">
              {recentGames.length === 0 ? (
                <div className="py-10 text-center text-xs font-bold text-gray-400">暂无游玩记录</div>
              ) : (
                recentGames.map((game) => (
                  <div
                    key={game.id}
                    onClick={() => {
                      if (isLaunchLocked) return;
                      setIsRecentModalOpen(false);
                      // 尝试从当前完整列表里找游戏数据，防止用阉割版数据启动时报错
                      const fullGame = games.find(g => g.id === game.id);
                      openGame(fullGame || game);
                    }}
                    className={`flex items-center gap-3 p-3 rounded-2xl transition-all mb-1 ${isLaunchLocked && launchingGameId !== game.id
                        ? 'opacity-60 pointer-events-none'
                        : 'hover:bg-gray-100 dark:hover:bg-white/5 cursor-pointer active:scale-[0.98]'
                      } ${launchingGameId === game.id ? 'bg-blue-50 dark:bg-blue-500/10' : ''
                      }`}
                  >
                    <div className="w-10 h-10 rounded-xl bg-indigo-500/10 text-indigo-500 flex items-center justify-center shrink-0">
                      {launchingGameId === game.id ? <Loader2 size={18} className="animate-spin" /> : <Gamepad2 size={20} />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-bold text-gray-900 dark:text-white truncate">{game.name}</div>
                      <div className="text-[10px] text-gray-400 mt-0.5">
                        {launchingGameId === game.id
                          ? (isRestoringSave ? '正在从云端同步存档...' : '正在准备启动...')
                          : '点击快速启动'}
                      </div>
                    </div>
                    {launchingGameId === game.id ? <Loader2 size={18} className="text-blue-500 animate-spin" /> : <ChevronRight size={18} className="text-gray-300" />}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* 👈 新增：外观主题风格切换弹窗 (4:3 比例实景微缩预览框) */}
      {isThemeModalOpen && (
        <div
          className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-5 animate-in fade-in duration-200 cursor-pointer"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsThemeModalOpen(false);
            }
          }}
        >
          <div
            className="w-full sm:max-w-xl bg-white dark:bg-[#1C1C1E] rounded-t-[32px] sm:rounded-[32px] shadow-2xl animate-in slide-in-from-bottom-full sm:zoom-in-95 duration-300 relative border border-black/5 dark:border-white/5 overflow-hidden flex flex-col max-h-[85vh] cursor-default"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 border-b border-black/5 dark:border-white/5 flex justify-between items-center shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center">
                  <Palette size={18} />
                </div>
                <div>
                  <h3 className="font-black text-lg text-gray-900 dark:text-white flex items-center gap-2">
                    外观风格与主题
                  </h3>
                  <p className="text-[11px] font-medium text-gray-400">选择您喜爱的电玩厅风格与视觉主题</p>
                </div>
              </div>

              <button
                onClick={() => setIsThemeModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 active:scale-90 transition-all p-1"
              >
                <X size={22} />
              </button>
            </div>

            <div className="p-4 overflow-y-auto no-scrollbar flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {THEME_OPTIONS.map((t) => {
                  const isSelected = theme === t.id;
                  return (
                    <div
                      key={t.id}
                      onClick={() => handleSelectTheme(t.id)}
                      className={`group relative rounded-2xl p-3 border-2 transition-all cursor-pointer flex flex-col justify-between ${isSelected
                          ? 'border-[var(--theme-accent)] bg-blue-50/40 dark:bg-white/[0.04] shadow-md'
                          : 'border-black/5 dark:border-white/5 hover:border-black/15 dark:hover:border-white/15 bg-gray-50/50 dark:bg-white/[0.02]'
                        } active:scale-[0.98]`}
                    >
                      {/* 4:3 比例实景微缩预览框 */}
                      <div
                        className="w-full aspect-[4/3] rounded-xl overflow-hidden relative p-2.5 flex flex-col justify-between select-none shadow-sm transition-all mb-2.5"
                        style={{
                          background: t.bg,
                          border: `1px solid ${t.borderColor}`,
                        }}
                      >
                        {/* 微型顶栏 */}
                        <div
                          className="flex items-center justify-between pb-1.5 border-b"
                          style={{ borderColor: t.borderColor }}
                        >
                          <div className="flex items-center gap-1.5">
                            <div className="w-2 h-2 rounded-full" style={{ background: t.accent }}></div>
                            <div
                              className="w-8 h-1.5 rounded-full opacity-60"
                              style={{ background: t.isDark ? '#fff' : '#000' }}
                            ></div>
                          </div>
                          <div className="flex items-center gap-1">
                            <div
                              className="w-5 h-2 rounded-full"
                              style={{
                                background: t.accentGradient,
                                boxShadow: `0 0 6px ${t.accentGlow}`,
                              }}
                            ></div>
                            <div
                              className="w-6 h-2 rounded-full opacity-20"
                              style={{ background: t.isDark ? '#fff' : '#000' }}
                            ></div>
                          </div>
                        </div>

                        {/* 微型分类胶囊按钮 */}
                        <div className="py-1 flex items-center gap-1.5">
                          <div
                            className="px-2 py-0.5 rounded-full text-[8px] font-black text-white shrink-0 flex items-center gap-0.5 shadow-sm"
                            style={{
                              background: t.accentGradient,
                              boxShadow: `0 0 8px ${t.accentGlow}`,
                            }}
                          >
                            <Sparkles size={7} /> 全部
                          </div>
                          <div
                            className="w-7 h-2 rounded-full opacity-20"
                            style={{ background: t.isDark ? '#fff' : '#000' }}
                          ></div>
                          <div
                            className="w-7 h-2 rounded-full opacity-20"
                            style={{ background: t.isDark ? '#fff' : '#000' }}
                          ></div>
                        </div>

                        {/* 微型游戏卡片 */}
                        <div className="grid grid-cols-2 gap-1.5">
                          <div
                            className="rounded-lg p-1.5 flex flex-col gap-1 border"
                            style={{ background: t.cardBg, borderColor: t.borderColor }}
                          >
                            <div
                              className="w-full h-7 rounded-md relative overflow-hidden flex items-center justify-center"
                              style={{
                                background: `linear-gradient(135deg, ${t.accent}33, ${t.cardBg})`,
                              }}
                            >
                              <Gamepad2 size={12} style={{ color: t.accent }} />
                              <div className="absolute inset-0 bg-black/20 flex items-center justify-center">
                                <div
                                  className="w-3.5 h-3.5 rounded-full flex items-center justify-center shadow"
                                  style={{ background: t.accentGradient }}
                                >
                                  <Play size={7} fill="white" className="text-white ml-0.5" />
                                </div>
                              </div>
                            </div>
                            <div
                              className="w-4/5 h-1.5 rounded-full opacity-70"
                              style={{ background: t.isDark ? '#fff' : '#000' }}
                            ></div>
                          </div>
                          <div
                            className="rounded-lg p-1.5 flex flex-col gap-1 border"
                            style={{ background: t.cardBg, borderColor: t.borderColor }}
                          >
                            <div
                              className="w-full h-7 rounded-md relative overflow-hidden flex items-center justify-center"
                              style={{
                                background: `linear-gradient(135deg, ${t.accent}22, ${t.cardBg})`,
                              }}
                            >
                              <Gamepad2 size={12} style={{ color: t.accent, opacity: 0.6 }} />
                            </div>
                            <div
                              className="w-3/5 h-1.5 rounded-full opacity-40"
                              style={{ background: t.isDark ? '#fff' : '#000' }}
                            ></div>
                          </div>
                        </div>

                        {/* 选中高亮状态角标 */}
                        {isSelected && (
                          <div
                            className="absolute top-2 right-2 w-5 h-5 rounded-full flex items-center justify-center text-white shadow-lg animate-in zoom-in-75 duration-200"
                            style={{
                              background: t.accentGradient,
                              boxShadow: `0 0 10px ${t.accentGlow}`,
                            }}
                          >
                            <Check size={12} strokeWidth={3} />
                          </div>
                        )}
                      </div>

                      {/* 标题与细节信息 */}
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-sm text-gray-900 dark:text-white">
                            {t.name}
                          </span>
                          <span
                            className="text-[9px] font-black px-1.5 py-0.5 rounded-full uppercase tracking-wider"
                            style={{
                              backgroundColor: `${t.accent}18`,
                              color: t.accent,
                            }}
                          >
                            {t.tag}
                          </span>
                        </div>
                        {isSelected && (
                          <span
                            className="text-[10px] font-black tracking-wider uppercase flex items-center gap-1"
                            style={{ color: t.accent }}
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full animate-ping"
                              style={{ background: t.accent }}
                            ></span>
                            使用中
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-gray-400 mt-1 leading-relaxed">
                        {t.desc}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="p-3.5 bg-gray-50/60 dark:bg-white/[0.02] border-t border-black/5 dark:border-white/5 text-center text-[11px] text-gray-400 font-medium">
              ✨ 切换后自动实时生效并持久保存，所有游戏与界面按钮细节同步微调。
            </div>
          </div>
        </div>
      )}

      {/* 模拟器同类型合集二级页面 */}
      {activeFolder && (
        <div className="fixed inset-0 z-40 bg-[var(--app-bg)] flex flex-col animate-in fade-in slide-in-from-right-4 duration-200">
          {/* 顶部右上角梦幻高斯模糊渐变环境动效 */}
          <div
            className="absolute -top-12 -right-12 w-80 h-96 pointer-events-none overflow-hidden z-0 select-none"
            aria-hidden="true"
          >
            <div
              className="absolute -top-6 -right-6 w-60 h-60 rounded-full blur-[72px] ambient-orb-1"
              style={{ background: 'var(--theme-glow-orb-1)' }}
            />
          </div>

          {/* 顶部导航栏 */}
          <header className="px-5 pt-safe-top pb-3 glass-header border-b border-black/5 dark:border-white/5 relative z-20 shrink-0">
            <div className="flex items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  onClick={closeFolder}
                  className="w-9 h-9 rounded-xl flex items-center justify-center bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-white/15 active:scale-95 transition-all shrink-0"
                  title="返回大厅"
                >
                  <ArrowLeft size={20} />
                </button>
                <div className="min-w-0">
                  <h2 className="text-lg font-black tracking-tight text-gray-900 dark:text-white truncate flex items-center gap-2">
                    <FolderArchive size={20} className="text-indigo-500 shrink-0" />
                    <span>{activeFolder.title}</span>
                  </h2>
                  <div className="text-[11px] font-bold text-gray-400 flex items-center gap-1.5 mt-0.5">
                    <span className="text-indigo-500 dark:text-indigo-400 uppercase">{activeFolder.folderType} 模拟器</span>
                    <span>· 共 {activeFolder.games.length} 款游戏</span>
                  </div>
                </div>
              </div>
            </div>

            {/* 搜索框 */}
            <div className="relative">
              <input
                type="text"
                placeholder={`在${activeFolder.title}中搜索...`}
                value={folderSearchQuery}
                onChange={(e) => setFolderSearchQuery(e.target.value)}
                className="w-full bg-gray-100 dark:bg-white/5 dark:text-white border-none rounded-2xl py-2.5 pl-10 pr-9 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--theme-accent)] transition-all font-medium"
              />
              <Search className="absolute left-3.5 top-3 text-gray-400" size={16} />
              {folderSearchQuery && (
                <button
                  onClick={() => setFolderSearchQuery('')}
                  className="absolute right-3 top-2.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-0.5"
                >
                  <X size={16} />
                </button>
              )}
            </div>
          </header>

          {/* 滚动游戏网格 */}
          <div
            ref={folderScrollRef}
            onScroll={(e) => {
              const top = e.currentTarget.scrollTop;
              folderScrollPosRef.current = top;
              if (activeFolder) {
                folderScrollMapRef.current[activeFolder.folderType] = top;
              }
            }}
            className="flex-1 overflow-y-auto px-5 py-4 no-scrollbar relative z-10"
          >
            {folderFilteredGames.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 2xl:grid-cols-10 gap-3 sm:gap-4 pb-16">
                {folderFilteredGames.map((game) => (
                  <GameCardItem
                    key={game.id}
                    game={game}
                    categories={categories}
                    isLaunchLocked={isLaunchLocked}
                    launchingGameId={launchingGameId}
                    isRestoringSave={isRestoringSave}
                    onOpenGame={openGame}
                    renderBadge={renderBadge}
                    getAuthenticatedUrl={getAuthenticatedUrl}
                  />
                ))}
              </div>
            ) : (
              <div className="py-24 flex flex-col items-center justify-center text-gray-400">
                <Gamepad2 size={48} className="mb-4 opacity-20" />
                <p className="text-sm font-bold">未找到相关游戏</p>
                {folderSearchQuery && (
                  <button
                    onClick={() => setFolderSearchQuery('')}
                    className="mt-3 text-xs font-bold text-indigo-500 hover:underline"
                  >
                    清空搜索关键词
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 游戏全屏运行 Portal (通过 GameErrorBoundary 保护，杜绝任何未捕获错误导致白屏) */}
      {playingGame && createPortal(
        <GameErrorBoundary onClose={closeGame}>
          {renderGamePlayer()}
        </GameErrorBoundary>,
        document.body
      )}
    </div>
  );
}
