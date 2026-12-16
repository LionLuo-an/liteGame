import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, Users, Lock, Gamepad2, AlertCircle } from 'lucide-react';
import { StatusBar } from '@capacitor/status-bar';
import { registerPlugin } from '@capacitor/core';
import { isCapacitor, getBaseOrigin } from '../utils/serverConfig';
import { useAuth } from '../hooks/useAuth';
import { showToast } from './Toast';
import MobileFloatingGameMenu from './MobileFloatingGameMenu';
import RemotePlayGuest from './RemotePlayGuest';

const FullScreen = registerPlugin('FullScreen');

export default function NetplayRoomModal({ roomConfig, user, onClose }) {
  const { fetchWithAuth } = useAuth();
  const iframeRef = useRef(null);
  const guestSyncRef = useRef(null);
  const sessionTsRef = useRef(Date.now());
  const playStartTimeRef = useRef(Date.now());

  const [loading, setLoading] = useState(true);
  const [loadProgress, setLoadProgress] = useState(5);
  const [loadStatusText, setLoadStatusText] = useState('⚡ 正在准备联机核心与游戏资源...');
  const [loadError, setLoadError] = useState('');
  const [isMaximized, setIsMaximized] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [players, setPlayers] = useState([
    { slot: 1, name: user?.nickname || user?.username || 'Player', isMe: true }
  ]);
  const [netplayStatus, setNetplayStatus] = useState('connecting');

  // 锁定进入房间瞬间的设备类型与视口尺寸，避免窗口变化/旋转导致 iframe 重建
  const isMobileRef = useRef(typeof window !== 'undefined' && window.innerWidth <= 768);
  const [windowDim, setWindowDim] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 375,
    h: typeof window !== 'undefined' ? window.innerHeight : 812
  }));

  const rawType = String(roomConfig.gameType || 'FC').toUpperCase();
  const isLandscapeGame = roomConfig.isLandscape !== 0;
  const gameMobile = isMobileRef.current;

  const token = useMemo(() => localStorage.getItem('litegame_token') || '', []);
  const serverOrigin = useMemo(() => (isCapacitor() ? (getBaseOrigin() || '') : ''), []);

  const iframeSrc = useMemo(() => {
    const params = new URLSearchParams();
    if (token) params.set('token', token);
    params.set('id', String(roomConfig.gameId));
    params.set('type', rawType);
    if (roomConfig.romName) params.set('rom', roomConfig.romName);
    params.set('isMobile', String(gameMobile));
    params.set('isLandscape', String(isLandscapeGame));
    if (serverOrigin) params.set('server', serverOrigin);
    params.set('netplayMode', roomConfig.mode);
    params.set('roomId', roomConfig.roomId);
    params.set('roomName', roomConfig.roomName);
    if (roomConfig.password) params.set('roomPassword', roomConfig.password);
    params.set('maxPlayers', String(roomConfig.maxPlayers || 2));
    params.set('playerName', user?.nickname || user?.username || 'Player');
    params.set('_t', String(sessionTsRef.current));
    return `/emulator/emulatorjs.html?${params.toString()}`;
  }, [
    token,
    roomConfig.gameId,
    rawType,
    roomConfig.romName,
    gameMobile,
    isLandscapeGame,
    serverOrigin,
    roomConfig.mode,
    roomConfig.roomId,
    roomConfig.roomName,
    roomConfig.password,
    roomConfig.maxPlayers,
    user?.nickname,
    user?.username
  ]);

  // 视口尺寸监听 + 移动端/Capacitor 沉浸式全屏与方向管理（与 Home.jsx 一致）
  useEffect(() => {
    const onResize = () => setWindowDim({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);

    const targetOrientation = isLandscapeGame ? 'landscape' : 'portrait';
    if (isCapacitor()) {
      try {
        StatusBar.hide().catch(() => {});
        FullScreen.enterImmersive().catch(() => {});
        FullScreen.setOrientation({ orientation: targetOrientation }).catch(() => {});
      } catch (e) {}
    } else if (gameMobile) {
      const docEl = document.documentElement;
      const requestFS = docEl.requestFullscreen || docEl.webkitRequestFullscreen || docEl.msRequestFullscreen;
      if (requestFS) {
        try {
          requestFS.call(docEl).then(() => {
            if (window.screen?.orientation?.lock) {
              window.screen.orientation.lock(targetOrientation).catch(() => {});
            }
          }).catch(() => {});
        } catch (e) {}
      }
    }

    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, [gameMobile, isLandscapeGame]);

  const closingRef = useRef(false);
  const handleClose = async () => {
    if (closingRef.current) return;
    closingRef.current = true;
    if (iframeRef.current) {
      try {
        iframeRef.current.src = 'about:blank';
      } catch (e) {}
    }

    if (isCapacitor()) {
      try {
        StatusBar.show().catch(() => {});
        FullScreen.exitImmersive().catch(() => {});
        FullScreen.setOrientation({ orientation: 'portrait' }).catch(() => {});
      } catch (e) {}
    } else if (gameMobile) {
      const exitFS = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
      if (exitFS && (document.fullscreenElement || document.webkitFullscreenElement)) {
        try { exitFS.call(document).catch(() => {}); } catch (e) {}
      }
      if (window.screen?.orientation?.unlock) {
        try { window.screen.orientation.unlock(); } catch (e) {}
      }
    }

    // 上报游玩时长
    if (playStartTimeRef.current && roomConfig.gameId) {
      const durationMinutes = (Date.now() - playStartTimeRef.current) / 1000 / 60;
      if (durationMinutes > 0.1) {
        fetchWithAuth('/api/user/playtime', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            game_id: roomConfig.gameId,
            rom_name: roomConfig.romName || '',
            duration: durationMinutes
          })
        }).catch(() => {});
      }
    }

    setTimeout(() => {
      onClose();
    }, 60);
  };

  const handleRefresh = () => {
    if (roomConfig.mode === 'join') return handleSync();
    setLoading(true);
    setLoadProgress(5);
    setLoadError('');
    setLoadStatusText('⚡ 正在重新加载联机房间...');
    setRefreshKey((k) => k + 1);
  };

  const handleToggleControlSettings = () => {
    try {
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      if (typeof win.toggleControlSettings === 'function') {
        win.toggleControlSettings();
      } else {
        win.postMessage({ type: 'TOGGLE_CONTROL_SETTINGS' }, '*');
      }
    } catch (e) {}
  };

  const handleSync = () => {
    if (roomConfig.mode === 'join') {
      if (guestSyncRef.current) {
        guestSyncRef.current();
        showToast.info('已请求 1P 重新推流');
      }
      return;
    }
    try {
      if (iframeRef.current?.contentWindow) {
        iframeRef.current.contentWindow.postMessage({ type: 'NETPLAY_SYNC' }, '*');
        showToast.info('已触发重新推流同步');
      }
    } catch (e) {}
  };

  useEffect(() => {
    const onMessage = (e) => {
      if (!e.data || e.source !== iframeRef.current?.contentWindow) return;
      if (e.data.type === 'GAME_LOADING_PROGRESS') {
        if (e.data.text) setLoadStatusText(e.data.text);
        if (typeof e.data.percent === 'number') {
          setLoadProgress((prev) => Math.max(prev, Math.min(99, Math.round(e.data.percent))));
        }
      } else if (e.data.type === 'GAME_STARTED' || e.data.type === 'GAME_LOADED') {
        setLoadProgress(100);
        setLoading(false);
      } else if (e.data.type === 'GAME_LOAD_FAILED') {
        setLoadError(e.data.message || '游戏核心或 ROM 加载失败');
      } else if (e.data.type === 'NETPLAY_STATE') {
        if (Array.isArray(e.data.players) && e.data.players.length > 0) {
          setPlayers(e.data.players);
        }
        setNetplayStatus(e.data.status || 'connected');
        if (e.data.status === 'disconnected' && roomConfig.mode === 'join') {
          showToast.info('房主已解散房间');
          handleClose();
        }
      } else if (e.data.type === 'NETPLAY_ERROR') {
        showToast.error(e.data.message || '联机连接异常');
      }
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose();
      }
    };

    window.addEventListener('message', onMessage);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const renderLoadingOverlay = () => (
    <div className="absolute inset-0 z-10 bg-[#0b0b0f] flex flex-col items-center justify-center text-white p-6 text-center">
      {loadError ? (
        <>
          <AlertCircle className="w-12 h-12 text-red-500 mb-4 opacity-80" />
          <div className="text-sm font-black mb-2">联机启动失败</div>
          <div className="text-xs text-gray-400 max-w-xs mb-5">{loadError}</div>
          <button
            onClick={handleClose}
            className="px-5 py-2 rounded-2xl bg-red-500 text-white text-xs font-bold active:scale-95 transition-all"
          >
            退出房间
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
          <p className="text-base font-black text-white mb-1 truncate max-w-[280px]">{roomConfig.gameName}</p>
          <span className="text-[10px] font-black uppercase tracking-widest text-indigo-400 bg-indigo-500/10 border border-indigo-500/20 px-2.5 py-0.5 rounded-full mb-5">
            {rawType} 联机 · {roomConfig.mode === 'host' ? '创建房间中' : '加入房间中'}
          </span>
          <div className="text-4xl font-black tracking-tighter text-transparent bg-clip-text bg-gradient-to-b from-white to-gray-400 mb-3">
            {loadProgress}%
          </div>
          <div className="w-56 h-1.5 bg-white/10 rounded-full overflow-hidden mb-3">
            <div
              className="h-full bg-gradient-to-r from-indigo-500 to-purple-500 transition-all duration-300"
              style={{ width: `${loadProgress}%` }}
            />
          </div>
          <div className="text-xs font-bold text-indigo-300 max-w-sm leading-relaxed">
            {loadStatusText}
          </div>
        </>
      )}
    </div>
  );

  // ----- 移动端布局（与 Home.jsx 完全一致：自动旋转横屏 + 悬浮球菜单） -----
  if (gameMobile) {
    const isPortraitScreen = windowDim.w < windowDim.h;
    const needRotate = isLandscapeGame && isPortraitScreen;
    const screenW = windowDim.w || 375;
    const screenH = windowDim.h || 812;

    const containerStyle = needRotate ? {
      position: 'fixed', top: 0, left: 0,
      width: `${screenH}px`,
      height: `${screenW}px`,
      transform: 'rotate(90deg)',
      transformOrigin: 'top left',
      marginLeft: `${screenW}px`,
      zIndex: 9999
    } : {
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      width: '100%',
      height: '100%',
      zIndex: 9999
    };

    const mobileContent = (
      <div className="bg-black relative overflow-hidden m-0 p-0" style={containerStyle}>
        <MobileFloatingGameMenu
          game={{ id: roomConfig.gameId, name: roomConfig.roomName, game_type: rawType }}
          isEmulator={true}
          rawType={rawType}
          needRotate={needRotate}
          containerDim={windowDim}
          onToggleControls={handleToggleControlSettings}
          onCloseGame={handleClose}
          netplayInfo={{
            roomName: roomConfig.roomName,
            playersCount: players.length,
            maxPlayers: roomConfig.maxPlayers || 2,
            isHost: roomConfig.mode === 'host'
          }}
          onNetplaySync={handleSync}
        />

        <div className="w-full h-full relative bg-black overflow-hidden">
          {roomConfig.mode === 'join' ? (
            <RemotePlayGuest
              key={`netplay-guest-mobile-${roomConfig.roomId}-${refreshKey}`}
              roomConfig={roomConfig}
              user={user}
              isMobile={true}
              onPlayersChange={setPlayers}
              onStatusChange={setNetplayStatus}
              onRoomClosed={() => {
                showToast.info('房主已解散房间');
                handleClose();
              }}
              syncSignalRef={guestSyncRef}
            />
          ) : (
            <>
              {loading && renderLoadingOverlay()}
              <iframe
                ref={iframeRef}
                key={`netplay-mobile-${roomConfig.roomId}-${refreshKey}`}
                src={iframeSrc}
                className="w-full h-full border-none bg-black block"
                allow="autoplay; fullscreen; gamepad"
                title={roomConfig.roomName}
              />
            </>
          )}
        </div>
      </div>
    );

    return typeof document !== 'undefined' ? createPortal(mobileContent, document.body) : mobileContent;
  }

  // ----- PC 端布局（与 Home.jsx 完全一致的模拟机窗口边框 + 联机状态与操作按钮） -----
  const getPcWindowDimensions = () => {
    if (isMaximized) return { width: '100%', height: '100%' };
    switch (rawType) {
      case 'NDS':
        return { width: '560px', height: '720px' };
      case 'GBA':
        return { width: '800px', height: '533px' };
      default:
        return isLandscapeGame
          ? { width: '800px', height: '600px' }
          : { width: '500px', height: '750px' };
    }
  };

  const pcDim = getPcWindowDimensions();

  const pcContent = (
    <div className={`fixed inset-0 m-0 z-[9999] bg-black/60 backdrop-blur-md flex flex-row items-center justify-center gap-6 animate-in fade-in duration-300 ${isMaximized ? 'p-0' : 'p-6'}`}>
      <div
        className={`relative bg-black shadow-2xl flex flex-col overflow-hidden ring-1 ring-white/10 transition-all duration-300 ease-in-out ${
          isMaximized ? 'rounded-none border-none' : 'rounded-[36px] border-[8px] border-[#2C2C2E]'
        }`}
        style={{
          width: pcDim.width,
          height: pcDim.height,
          maxWidth: '100%',
          maxHeight: '100%'
        }}
      >
        <div className="flex justify-between items-center px-4 py-2 bg-[#1C1C1E] z-20 shrink-0 select-none border-b border-black gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex gap-1.5 shrink-0">
              <div className="w-3 h-3 rounded-full bg-red-500 cursor-pointer hover:bg-red-400 transition-colors" onClick={handleClose} title="退出房间" />
              <div className="w-3 h-3 rounded-full bg-green-500 cursor-pointer hover:bg-green-400 transition-colors" onClick={handleRefresh} title="刷新房间" />
              <div
                className="w-3 h-3 rounded-full bg-blue-500 cursor-pointer hover:bg-blue-400 transition-colors"
                onClick={() => setIsMaximized(!isMaximized)}
                title={isMaximized ? '还原窗口' : '最大化窗口'}
              />
            </div>
            <div className="ml-2 font-bold text-xs text-gray-300 flex items-center gap-1.5 truncate">
              <Gamepad2 size={12} className="shrink-0 text-indigo-400" />
              <span className="truncate">{roomConfig.roomName}</span>
              {roomConfig.password && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9px] font-bold shrink-0">
                  <Lock size={9} /> {roomConfig.password}
                </span>
              )}
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${netplayStatus === 'connected' ? 'bg-green-400' : 'bg-amber-400'}`} />
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="hidden sm:flex items-center gap-1 text-[10px] font-bold text-indigo-300 bg-indigo-500/15 border border-indigo-500/25 px-2 py-0.5 rounded">
              <Users size={10} />
              <span>{players.map((p, i) => `P${i + 1}:${p.name}`).join(' · ')}</span>
            </div>
            {roomConfig.mode === 'host' ? (
              <>
                <button
                  onClick={handleSync}
                  className="text-[9px] font-extrabold text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/20 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded transition-all active:scale-95 flex items-center gap-0.5"
                  title="重新向 2P 推流画面"
                >
                  <RefreshCw size={9} /> 重新推流
                </button>
                <button
                  onClick={handleToggleControlSettings}
                  className="text-[9px] font-extrabold text-amber-400 hover:text-amber-300 hover:bg-amber-500/20 bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.5 rounded transition-all active:scale-95"
                >
                  按键设置
                </button>
              </>
            ) : (
              <button
                onClick={handleSync}
                className="text-[9px] font-extrabold text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/20 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded transition-all active:scale-95 flex items-center gap-0.5"
                title="向 1P 重新请求画面"
              >
                <RefreshCw size={9} /> 刷新画面
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 relative bg-[#0a0a0a]">
          {roomConfig.mode === 'join' ? (
            <RemotePlayGuest
              key={`netplay-guest-pc-${roomConfig.roomId}-${refreshKey}`}
              roomConfig={roomConfig}
              user={user}
              isMobile={false}
              onPlayersChange={setPlayers}
              onStatusChange={setNetplayStatus}
              onRoomClosed={() => {
                showToast.info('房主已解散房间');
                handleClose();
              }}
              syncSignalRef={guestSyncRef}
            />
          ) : (
            <>
              {loading && renderLoadingOverlay()}
              <iframe
                ref={iframeRef}
                key={`netplay-pc-${roomConfig.roomId}-${refreshKey}`}
                src={iframeSrc}
                className="w-full h-full border-none block bg-black"
                allow="autoplay; fullscreen; gamepad"
                title={roomConfig.roomName}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(pcContent, document.body) : pcContent;
}
