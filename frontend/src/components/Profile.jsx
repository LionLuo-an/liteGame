import { getUserCacheKeys } from '../utils/listCache';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  User, Settings, LogOut, ChevronRight,
  Gamepad2, Shield, Info, ArrowLeft, Users, LayoutTemplate, Save, Server, Trash2,
  CheckSquare, Square, FileText, Image, Cpu, Disc, Sparkles, RefreshCw, Loader2, Check
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { showToast } from './Toast';
import ServerConfigModal from './ServerConfigModal';
import { isCapacitor, getServerUrl } from '../utils/serverConfig';
import {
  CACHE_CATEGORIES,
  formatBytes,
  scanAllCaches,
  cleanSelectedCaches
} from '../utils/cacheManager';

// 导入拆分后的子页面组件与通用弹窗
import CustomModal from './profile/CustomModal';
import SubPageWrapper from './profile/SubPageWrapper';
const AISettings = React.lazy(() => import('./profile/AISettings'));
const GamesManager = React.lazy(() => import('./profile/GamesManager'));
const CategoryManager = React.lazy(() => import('./profile/CategoryManager'));
const UsersManager = React.lazy(() => import('./profile/UsersManager'));
const SettingsManager = React.lazy(() => import('./profile/SettingsManager'));
const SaveManager = React.lazy(() => import('./profile/SaveManager'));
import AboutView from './profile/AboutView';

export default function Profile() {
  const navigate = useNavigate();
  const { user, logout, fetchWithAuth } = useAuth();
  const [theme, setTheme] = useState(localStorage.getItem('litegame_app_theme') || 'light');
  const isDark = theme !== 'light';
  const [appVersion, setAppVersion] = useState('v1.0.0');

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
    fetch('/api/public/version')
      .then(res => res.json())
      .then(data => {
        if (data && data.version) {
          setAppVersion(`v${data.version}`);
        }
      })
      .catch(() => { });
  }, []);

  const handleBackButtonClick = () => {
    if (window.__confirmGamesManagerClose) {
      const allowed = window.__confirmGamesManagerClose(() => window.history.back());
      if (!allowed) return;
    }
    window.history.back();
  };

  useEffect(() => {
    const handlePopState = (e) => {
      if (window.__confirmGamesManagerClose) {
        const allowed = window.__confirmGamesManagerClose(() => window.history.back());
        if (!allowed) {
          window.history.pushState({ viewMode: 'games' }, '', '');
          setViewMode('games');
          return;
        }
      }

      if (e.state && e.state.viewMode) {
        setViewMode(e.state.viewMode);
      } else {
        setViewMode('main');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const openSubPage = (mode) => {
    window.history.pushState({ viewMode: mode }, '', '');
    React.startTransition(() => setViewMode(mode));
  };

  const [viewMode, setViewMode] = useState('main');
  const [showEditProfile, setShowEditProfile] = useState(false);
  const [showServerModal, setShowServerModal] = useState(false);
  const [nickname, setNickname] = useState(user?.nickname || '');
  const [password, setPassword] = useState('');

  const [avatarBase64, setAvatarBase64] = useState(user?.avatar || null);
  const fileInputRef = useRef(null);

  // 细粒度缓存管理状态
  const [cacheScanData, setCacheScanData] = useState(null);
  const [isScanningCache, setIsScanningCache] = useState(false);
  const [isClearingCache, setIsClearingCache] = useState(false);
  const [showClearCacheModal, setShowClearCacheModal] = useState(false);
  const [selectedCategories, setSelectedCategories] = useState(() => {
    const initial = {};
    CACHE_CATEGORIES.forEach(c => {
      initial[c.id] = c.defaultChecked;
    });
    return initial;
  });
  const [activeGamesList, setActiveGamesList] = useState([]);

  // 刷新全量缓存扫描
  const refreshCacheScan = useCallback(async () => {
    setIsScanningCache(true);
    let games = [];
    try {
      const cached = localStorage.getItem(getUserCacheKeys(user?.id).gamesList);
      if (cached) games = JSON.parse(cached);
    } catch (e) { }

    if (!games || games.length === 0) {
      try {
        const res = await fetchWithAuth('/api/games');
        if (res && res.ok) {
          games = await res.json();
        }
      } catch (e) { }
    }
    const safeGames = Array.isArray(games) ? games : [];
    setActiveGamesList(safeGames);

    try {
      const data = await scanAllCaches(safeGames);
      setCacheScanData(data);
    } catch (e) {
      console.warn('[Cache] 扫描失败:', e);
    } finally {
      setIsScanningCache(false);
    }
  }, [fetchWithAuth, user?.id]);

  useEffect(() => {
    refreshCacheScan();
  }, [refreshCacheScan]);

  // 计算当前已勾选项的预计释放体积
  const checkedBytes = useMemo(() => {
    if (!cacheScanData) return 0;
    let sum = 0;
    Object.keys(selectedCategories).forEach(catId => {
      if (selectedCategories[catId] && cacheScanData[catId]) {
        sum += cacheScanData[catId].size || 0;
      }
    });
    return sum;
  }, [cacheScanData, selectedCategories]);

  // 已勾选数量
  const checkedCount = useMemo(() => {
    return Object.values(selectedCategories).filter(Boolean).length;
  }, [selectedCategories]);

  // 所有检测到的可清理缓存总量（用于菜单栏副标题）
  const totalCleanableBytes = useMemo(() => {
    if (!cacheScanData) return 0;
    return Object.values(cacheScanData).reduce((sum, item) => sum + (item.size || 0), 0);
  }, [cacheScanData]);

  const cacheSizeText = useMemo(() => {
    if (isScanningCache && !cacheScanData) return '计算中...';
    if (!cacheScanData || totalCleanableBytes <= 0) return '0.0 MB';
    return formatBytes(totalCleanableBytes);
  }, [isScanningCache, cacheScanData, totalCleanableBytes]);

  const toggleCategory = (id) => {
    setSelectedCategories(prev => ({
      ...prev,
      [id]: !prev[id]
    }));
  };

  const handleSelectAll = () => {
    const next = {};
    CACHE_CATEGORIES.forEach(c => {
      next[c.id] = true;
    });
    setSelectedCategories(next);
  };

  const handleSelectNone = () => {
    const next = {};
    CACHE_CATEGORIES.forEach(c => {
      next[c.id] = false;
    });
    setSelectedCategories(next);
  };

  const handleSelectRecommend = () => {
    const next = {};
    CACHE_CATEGORIES.forEach(c => {
      next[c.id] = c.defaultChecked;
    });
    setSelectedCategories(next);
  };

  const executeClearCache = async () => {
    const selectedIds = Object.keys(selectedCategories).filter(k => selectedCategories[k]);
    if (selectedIds.length === 0) {
      showToast.error('请至少勾选一项要清理的缓存内容');
      return;
    }

    try {
      setIsClearingCache(true);
      await cleanSelectedCaches({
        selectedCategoryIds: selectedIds,
        activeGames: activeGamesList,
        isCapacitor: isCapacitor()
      });

      // 清理完毕后重新扫描更新
      const updated = await scanAllCaches(activeGamesList);
      setCacheScanData(updated);

      setShowClearCacheModal(false);
      showToast.success(`已成功清理 ${selectedIds.length} 项缓存，释放空间 ${formatBytes(checkedBytes)}`);
    } catch (e) {
      console.error('[Cache] 清理缓存失败:', e);
      showToast.error('清理缓存发生异常');
    } finally {
      setIsClearingCache(false);
    }
  };

  const getCategoryIcon = (id) => {
    switch (id) {
      case 'basic': return <FileText size={18} className="text-emerald-500" />;
      case 'orphanRoms': return <Trash2 size={18} className="text-blue-500" />;
      case 'covers': return <Image size={18} className="text-indigo-500" />;
      case 'cores': return <Cpu size={18} className="text-amber-500" />;
      case 'activeRoms': return <Disc size={18} className="text-orange-500" />;
      case 'h5Data': return <Gamepad2 size={18} className="text-purple-500" />;
      default: return <Sparkles size={18} className="text-gray-500" />;
    }
  };

  useEffect(() => {
    if (user) {
      setNickname(user.nickname);
      setAvatarBase64(user.avatar);
    }
  }, [user]);



  const handleLogoutAction = () => {
    const theme = localStorage.getItem('litegame_app_theme');
    const savedUser = localStorage.getItem('litegame_saved_username');

    const initialKeys = window.__initialLocalStorageKeys || [];
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key) {
        if (key.startsWith('litegame_') || (!initialKeys.includes(key) && !key.startsWith('litegallery_'))) {
          keysToRemove.push(key);
        }
      }
    }
    keysToRemove.forEach(k => localStorage.removeItem(k));

    if (theme) localStorage.setItem('litegame_app_theme', theme);
    if (savedUser) localStorage.setItem('litegame_saved_username', savedUser);

    logout(() => navigate('/login'));
  };

  const handleUpdateProfile = async () => {
    try {
      const nicknameVal = document.getElementById("profile-nickname-input")?.value || "";
      const passwordVal = document.getElementById("profile-password-input")?.value || "";
      const res = await fetchWithAuth('/api/user/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: nicknameVal, password: passwordVal })
      });
      if (res.ok) {
        showToast.success("资料已同步");
        setShowEditProfile(false);

        const localUser = JSON.parse(localStorage.getItem('litegame_user') || '{}');
        if (nicknameVal) localUser.nickname = nicknameVal;
        localStorage.setItem('litegame_user', JSON.stringify(localUser));

        setTimeout(() => window.location.reload(), 500);
      }
    } catch (err) { }
  };

  const handleAvatarChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      if (file.size > 2 * 1024 * 1024) return showToast.error("原图勿超 2MB，请重新选择");

      const reader = new FileReader();
      reader.onload = (event) => {
        const img = new Image();
        img.onload = async () => {
          const MAX_WIDTH = 256;
          const MAX_HEIGHT = 256;
          let width = img.width;
          let height = img.height;

          if (width > height) {
            if (width > MAX_WIDTH) {
              height = Math.round((height *= MAX_WIDTH / width));
              width = MAX_WIDTH;
            }
          } else {
            if (height > MAX_HEIGHT) {
              width = Math.round((width *= MAX_HEIGHT / height));
              height = MAX_HEIGHT;
            }
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');

          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, width, height);

          const compressedBase64 = canvas.toDataURL('image/jpeg', 0.7);

          setAvatarBase64(compressedBase64);
          showToast.info("正在将头像同步至云端...");

          try {
            const res = await fetchWithAuth('/api/user/profile', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ avatar: compressedBase64 })
            });
            if (res.ok) {
              showToast.success("头像同步成功！");
              const localUser = JSON.parse(localStorage.getItem('litegame_user') || '{}');
              localUser.avatar = compressedBase64;
              localStorage.setItem('litegame_user', JSON.stringify(localUser));
            } else {
              showToast.error("头像上传失败");
            }
          } catch (err) {
            showToast.error("网络异常，上传失败");
          }
        };
        img.src = event.target.result;
      };
      reader.readAsDataURL(file);
    }
  };

  const MenuItem = ({ icon, label, sublabel, onClick, danger }) => (
    <button onClick={onClick} className="w-full flex items-center justify-between p-4 active:bg-gray-100 dark:active:bg-white/5 transition-all group">
      <div className="flex items-center gap-3">
        <div className={`p-2 rounded-xl ${danger ? 'bg-red-500/10 text-red-500' : (isDark ? 'bg-white/5 text-gray-400' : 'bg-gray-100 text-gray-500')}`}>{React.cloneElement(icon, { size: 20, strokeWidth: 2 })}</div>
        <div className="text-left"><div className={`text-[15px] font-bold ${danger ? 'text-red-500' : (isDark ? 'text-white' : 'text-[#1A1A1A]')}`}>{label}</div>{sublabel && <div className="text-[11px] text-gray-400 font-medium">{sublabel}</div>}</div>
      </div>
      <ChevronRight size={18} className="text-gray-300" />
    </button>
  );

  const renderSubHeader = (title) => (
    <div className="page-bar px-5 pt-safe-top pb-4 flex items-center gap-3 sticky top-0 z-50">
      <button onClick={handleBackButtonClick} className="w-10 h-10 rounded-full flex items-center justify-center active:bg-gray-100 dark:active:bg-white/5 -ml-2"><ArrowLeft size={24} /></button>
      <h2 className="text-xl font-black tracking-tight">{title}</h2>
    </div>
  );

  return (
    <div className="min-h-full flex flex-col pb-6">
      {viewMode === 'main' && (
        <div className="profile-main">
          <div className="px-5 pt-safe-top mt-4 mb-6">
            <div className={`p-6 rounded-[32px] flex items-center gap-5 border shadow-sm ${isDark ? 'bg-[#1C1C1E] border-white/5' : 'bg-white border-black/5'}`}>

              <div className="relative cursor-pointer shrink-0" onClick={() => fileInputRef.current?.click()}>
                {avatarBase64 ? (
                  <img src={avatarBase64} className="w-14 h-14 rounded-full object-cover shadow-md" />
                ) : (
                  <div className={`w-14 h-14 rounded-full flex items-center justify-center text-xl font-black shadow-md ${isDark ? 'bg-gradient-to-br from-blue-600 to-indigo-700' : 'bg-blue-600 text-white'}`}>
                    {(user?.nickname || user?.username || 'U').charAt(0).toUpperCase()}
                  </div>
                )}
                <input type="file" ref={fileInputRef} hidden accept="image/*" onChange={handleAvatarChange} />
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1">
                  <h2 className="text-xl font-black tracking-tight truncate max-w-[140px]">{user?.nickname || user?.username}</h2>
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-black shrink-0 ${user?.role === 'admin' ? 'bg-amber-500 text-white' : 'bg-blue-500/10 text-blue-500'}`}>
                    {user?.role === 'admin' ? '管理员' : '普通用户'}
                  </span>
                </div>
                <div className="flex items-center">
                  <span className="text-[12px] text-gray-400 font-medium tracking-tight">@{user?.username}</span>
                </div>
              </div>

            </div>
          </div>

          <div className="px-5 space-y-6">
            <section className={`rounded-[24px] overflow-hidden border border-black/5 dark:border-white/5 shadow-sm ${isDark ? 'bg-[#1C1C1E]' : 'bg-white'}`}>
              <MenuItem icon={<User />} label="资料设置" sublabel="修改昵称或密码" onClick={() => setShowEditProfile(true)} />
              <MenuItem icon={<Save />} label="存档管理" sublabel="备份与还原云端进度" onClick={() => openSubPage('saves')} />
              <MenuItem icon={<Settings />} label="系统设置" sublabel="同类模拟器合并与偏好" onClick={() => openSubPage('settings')} />
              {isCapacitor() && (
                <MenuItem
                  icon={<Server />}
                  label="服务器配置"
                  sublabel={getServerUrl() || '点击配置服务地址与端口'}
                  onClick={() => setShowServerModal(true)}
                />
              )}
            </section>
            {user?.role === 'admin' && (
              <section className={`rounded-[24px] overflow-hidden border border-black/5 dark:border-white/5 shadow-sm ${isDark ? 'bg-[#1C1C1E]' : 'bg-white'}`}>
                <div className="p-3.5 border-b border-black/5 dark:border-white/5 flex items-center gap-2 opacity-70"><Shield size={16} className="ml-1" /><span className="text-xs font-black uppercase tracking-widest">管理面板</span></div>
                <MenuItem icon={<LayoutTemplate />} label="分类配置" sublabel="管理游戏标签库" onClick={() => openSubPage('categories')} />
                <MenuItem icon={<Gamepad2 />} label="游戏管理" sublabel="添加或下架在线配置" onClick={() => openSubPage('games')} />
                <MenuItem icon={<Settings />} label="AI 配置" sublabel="管理渠道、模型与 API Key" onClick={() => openSubPage('library')} />
                <MenuItem icon={<Users />} label="用户管理" sublabel="配置全站账号及权限" onClick={() => openSubPage('users')} />
              </section>
            )}
            <section className={`rounded-[24px] overflow-hidden border border-black/5 dark:border-white/5 shadow-sm ${isDark ? 'bg-[#1C1C1E]' : 'bg-white'}`}>
              <MenuItem icon={<Trash2 />} label="清理缓存" sublabel={cacheSizeText} onClick={() => setShowClearCacheModal(true)} />
              <MenuItem icon={<Info />} label="关于应用" sublabel={appVersion} onClick={() => openSubPage('about')} />
              <MenuItem icon={<LogOut />} label="退出登录" onClick={handleLogoutAction} danger />
            </section>
          </div>
        </div>
      )}

      {user?.role === 'admin' && viewMode === 'library' && <SubPageWrapper isDark={isDark}>{renderSubHeader('AI 配置')}<AISettings {...{isDark,fetchWithAuth}} /></SubPageWrapper>}
      {viewMode === 'games' && <SubPageWrapper isDark={isDark}><GamesManager isDark={isDark} fetchWithAuth={fetchWithAuth} onBack={handleBackButtonClick} /></SubPageWrapper>}
      {viewMode === 'categories' && <SubPageWrapper isDark={isDark}>{renderSubHeader('分类配置')}<CategoryManager isDark={isDark} fetchWithAuth={fetchWithAuth} /></SubPageWrapper>}
      {viewMode === 'users' && <SubPageWrapper isDark={isDark}>{renderSubHeader('用户管理')}<UsersManager isDark={isDark} fetchWithAuth={fetchWithAuth} /></SubPageWrapper>}
      {viewMode === 'settings' && <SubPageWrapper isDark={isDark}>{renderSubHeader('系统设置')}<SettingsManager isDark={isDark} fetchWithAuth={fetchWithAuth} /></SubPageWrapper>}
      {viewMode === 'about' && <SubPageWrapper isDark={isDark}>{renderSubHeader('关于应用')}<AboutView isDark={isDark} /></SubPageWrapper>}
      {viewMode === 'saves' && <SubPageWrapper isDark={isDark}>{renderSubHeader('存档管理')}<SaveManager isDark={isDark} fetchWithAuth={fetchWithAuth} /></SubPageWrapper>}

      <CustomModal isOpen={showEditProfile} title="编辑个人资料" onClose={() => setShowEditProfile(false)} onConfirm={handleUpdateProfile}>
        <div className="space-y-4">
          <input id="profile-nickname-input" type="text" defaultValue={user?.nickname || ""} placeholder="新昵称" className="w-full bg-gray-100 dark:bg-white/5 rounded-2xl px-4 py-3 outline-none font-bold text-sm" />
          <input id="profile-password-input" type="password" placeholder="修改密码 (留空不改)" className="w-full bg-gray-100 dark:bg-white/5 rounded-2xl px-4 py-3 outline-none font-bold text-sm" />
        </div>
      </CustomModal>

      {isCapacitor() && (
        <ServerConfigModal
          isOpen={showServerModal}
          onClose={() => setShowServerModal(false)}
          onSuccess={() => {
            setShowServerModal(false);
            showToast.success('服务器配置已更新');
          }}
        />
      )}

      <CustomModal
        isOpen={showClearCacheModal}
        title="清理本地缓存"
        confirmText={isClearingCache ? "正在清理..." : `立即清理 (${checkedCount}项)`}
        confirmColor="bg-red-500 hover:bg-red-600 shadow-red-500/25"
        maxWidth="max-w-lg"
        confirmDisabled={checkedCount === 0 || isClearingCache}
        onClose={() => !isClearingCache && setShowClearCacheModal(false)}
        onConfirm={executeClearCache}
      >
        <div className="space-y-4 text-sm text-gray-600 dark:text-gray-300">
          {/* 顶部容量与快捷操作栏 */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/5 dark:border-white/5">
            <div>
              <div className="text-xs text-gray-400">预计释放空间</div>
              <div className="text-lg font-black text-blue-500 flex items-center gap-1.5 mt-0.5">
                {formatBytes(checkedBytes)}
                <span className="text-xs font-semibold text-gray-400">({checkedCount} / {CACHE_CATEGORIES.length} 项)</span>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleSelectRecommend}
                className="px-2.5 py-1 rounded-xl text-xs font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 active:scale-95 transition-all"
              >
                推荐选择
              </button>
              <button
                type="button"
                onClick={checkedCount === CACHE_CATEGORIES.length ? handleSelectNone : handleSelectAll}
                className="px-2.5 py-1 rounded-xl text-xs font-bold bg-gray-200 dark:bg-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-300 dark:hover:bg-white/15 active:scale-95 transition-all"
              >
                {checkedCount === CACHE_CATEGORIES.length ? '取消全选' : '全选'}
              </button>
              <button
                type="button"
                title="重新扫描"
                onClick={refreshCacheScan}
                disabled={isScanningCache}
                className="p-1.5 rounded-xl text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 active:scale-90 transition-all disabled:opacity-50"
              >
                <RefreshCw size={14} className={isScanningCache ? 'animate-spin text-blue-500' : ''} />
              </button>
            </div>
          </div>

          {/* 分类勾选列表 */}
          <div className="space-y-2 max-h-[46vh] overflow-y-auto pr-1">
            {CACHE_CATEGORIES.map(cat => {
              const isChecked = !!selectedCategories[cat.id];
              const sizeVal = cacheScanData ? (cacheScanData[cat.id]?.size || 0) : 0;
              const countVal = cacheScanData ? (cacheScanData[cat.id]?.count || 0) : 0;

              return (
                <div
                  key={cat.id}
                  onClick={() => toggleCategory(cat.id)}
                  className={`p-3 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-3 select-none ${
                    isChecked
                      ? 'bg-blue-500/5 border-blue-500/30 dark:bg-blue-500/10 shadow-sm'
                      : 'bg-black/[0.02] dark:bg-white/[0.02] border-black/5 dark:border-white/5 opacity-70 hover:opacity-100'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <div className="mt-0.5 shrink-0 text-blue-500">
                      {isChecked ? <CheckSquare size={18} /> : <Square size={18} className="text-gray-400" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="shrink-0">{getCategoryIcon(cat.id)}</span>
                        <span className="font-bold text-gray-900 dark:text-white text-xs sm:text-sm">
                          {cat.name}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold border ${cat.tagColor}`}>
                          {cat.tag}
                        </span>
                      </div>
                      <div className="text-xs text-gray-400 mt-0.5 line-clamp-1">
                        {cat.desc}
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="font-black text-xs sm:text-sm text-gray-900 dark:text-white">
                      {isScanningCache ? (
                        <Loader2 size={13} className="animate-spin text-gray-400 inline" />
                      ) : (
                        formatBytes(sizeVal)
                      )}
                    </div>
                    {countVal > 0 && (
                      <div className="text-[10px] text-gray-400 mt-0.5">
                        {countVal} 项
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* 绝对安全保证卡片 */}
          <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-start gap-2.5 text-xs text-emerald-600 dark:text-emerald-400 font-medium leading-relaxed">
            <Shield size={16} className="shrink-0 mt-0.5 text-emerald-500" />
            <div>
              <span className="font-bold">重要保障：</span>
              您的所有游戏存档（本地/云端即时存档、按键映射）、登录态与服务器配置受到独立隔离保护，绝不在此清理范围内。
            </div>
          </div>
        </div>
      </CustomModal>
    </div>
  );
}
