import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Volume2, VolumeX, RefreshCw, Gamepad2, AlertCircle } from 'lucide-react';
import { isCapacitor, getBaseOrigin } from '../utils/serverConfig';


const KEY_TO_RETROPAD = {
  ArrowUp: 4,
  KeyW: 4,
  ArrowDown: 5,
  KeyS: 5,
  ArrowLeft: 6,
  KeyA: 6,
  ArrowRight: 7,
  KeyD: 7,
  KeyJ: 0,
  KeyZ: 0,
  KeyK: 8,
  KeyX: 8,
  KeyU: 1,
  KeyC: 1,
  KeyI: 9,
  KeyV: 9,
  KeyQ: 10,
  KeyE: 11,
  ShiftLeft: 2,
  ShiftRight: 2,
  Backspace: 2,
  Enter: 3,
  Space: 3
};

export default function RemotePlayGuest({
  roomConfig,
  user,
  isMobile,
  onPlayersChange,
  onStatusChange,
  onRoomClosed,
  syncSignalRef
}) {
  const callbacks = useRef({});
  callbacks.current = { onPlayersChange, onStatusChange, onRoomClosed };
  const [attempt, setAttempt] = useState(0);
  const retryRef = useRef(null);
  const videoRef = useRef(null);
  const wsRef = useRef(null);
  const pcRef = useRef(null);
  const dcRef = useRef(null);

  const [connecting, setConnecting] = useState(true);
  const [statusText, setStatusText] = useState('正在连接联机房间并等待 1P 画面推流...');
  const [errorMsg, setErrorMsg] = useState('');
  const [mutedNotice, setMutedNotice] = useState(false);

  const sendInput = useCallback((index, value) => {
    const payload = { index, value: value ? 1 : 0 };
    if (dcRef.current && dcRef.current.readyState === 'open') {
      try {
        dcRef.current.send(JSON.stringify(payload));
        return;
      } catch (e) {}
    }
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify({
          type: 'emit',
          id: 0,
          event: 'data-message',
          data: { remote_input: payload }
        }));
      } catch (e) {}
    }
  }, []);

  const requestStream = useCallback(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({
        type: 'emit',
        id: 0,
        event: 'data-message',
        data: { request_stream: true }
      }));
      setStatusText('已重新向 1P 请求画面流...');
    }
  }, []);

  useEffect(() => {
    if (syncSignalRef) {
      syncSignalRef.current = () => retryRef.current?.();
      return () => { syncSignalRef.current = null; };
    }
  }, [requestStream, syncSignalRef]);

  useEffect(() => {
    const token = localStorage.getItem('litegame_token') || '';
    const baseOrigin = (isCapacitor() ? getBaseOrigin() : window.location.origin) || window.location.origin;
    const wsOrigin = baseOrigin.replace(/\/+$/, '').replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    const wsUrl = `${wsOrigin}/ws/netplay${token ? `?token=${encodeURIComponent(token)}` : ''}`;

    const guid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    const playerID = `2_${guid()}`;
    const playerName = user?.nickname || user?.username || 'Player 2';

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;
    let nextAckId = 1;
    const pendingAcks = new Map();

    const emitWs = (event, data, ack) => {
      let id = 0;
      if (typeof ack === 'function') {
        id = nextAckId++;
        pendingAcks.set(id, ack);
      }
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'emit', id, event, data }));
      }
    };

    // Parent player/status updates must never recreate the room socket.
    let joined = false;
    let disposed = false;
    let session = null;
    let retryTimer;
    let retries = 0;
    const pendingIce = new Map();
    const video = videoRef.current;

    const retryVideo = () => {
      if (disposed || !joined) return;
      if (++retries <= 2) {
        requestStream();
        waitForVideo();
      } else {
        clearTimeout(retryTimer);
        setErrorMsg('未收到可播放的游戏画面，请检查双方网络后重新同步');
        callbacks.current.onStatusChange?.('disconnected');
      }
    };
    const waitForVideo = () => {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(retryVideo, 12000);
    };

    const ensurePeerConnection = (id) => {
      session = id;
      const previous = pcRef.current;
      pcRef.current = null;
      dcRef.current = null;
      previous?.close();
      setErrorMsg('');
      setConnecting(true);
      waitForVideo();
      const pc = new RTCPeerConnection({
        iceServers: [
          { urls: 'stun:stun.miwifi.com:3478' },
          { urls: 'stun:stun.qq.com:3478' },
          { urls: 'stun:stun.chat.bilibili.com:3478' },
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' }
        ],
        iceCandidatePoolSize: 2
      });
      pcRef.current = pc;
      const active = () => !disposed && pcRef.current === pc;
      // Some hosts signal audio and video with different stream IDs.
      const media = new MediaStream();
      video.srcObject = null;
      video.onplaying = () => {
        if (!active() || video.srcObject !== media || !video.videoWidth) return;
        clearTimeout(retryTimer);
        retries = 0;
        setConnecting(false);
        setErrorMsg('');
        callbacks.current.onStatusChange?.('connected');
      };
      pc.ontrack = ({ track }) => {
        if (!active()) return;
        media.addTrack(track);
        if (track.kind === 'audio') {
          setMutedNotice(video.muted);
          return;
        }
        if (track.kind !== 'video') return;
        track.onmute = () => { if (active()) waitForVideo(); };
        track.onunmute = () => {
          if (active() && !video.paused && video.videoWidth) clearTimeout(retryTimer);
        };
        video.srcObject = media;
        video.play().catch(() => {
          if (!active()) return;
          video.muted = true;
          setMutedNotice(true);
          video.play().catch(() => {
            if (active()) setErrorMsg('浏览器阻止了视频播放，请点击继续');
          });
        });
      };
      pc.onconnectionstatechange = () => {
        if (!active()) return;
        console.log('[RemotePlayGuest] connectionState:', pc.connectionState, 'ice:', pc.iceConnectionState);
        if (pc.connectionState === 'failed') {
          retryVideo();
        } else if (pc.connectionState === 'disconnected') {
          waitForVideo();
        } else if (pc.connectionState === 'connected' && !video.paused && video.videoWidth) {
          clearTimeout(retryTimer);
        }
      };
      pc.ondatachannel = ({ channel }) => {
        if (active() && channel.label === 'input') dcRef.current = channel;
      };
      pc.onicecandidate = ({ candidate }) => {
        if (active() && candidate) {
          emitWs('data-message', { rtc: { type: 'candidate', session: id, candidate } });
        }
      };
      return pc;
    };

    const syncPlayers = (usersMap) => {
      if (!usersMap || typeof usersMap !== 'object') return;
      const list = [];
      let slot = 1;
      for (const k of Object.keys(usersMap)) {
        list.push({
          slot: slot++,
          userid: k,
          name: usersMap[k]?.player_name || `P${slot - 1}`,
          isMe: k === playerID
        });
      }
      callbacks.current.onPlayersChange?.(list);
    };

    retryRef.current = () => {
      setErrorMsg('');
      setConnecting(true);
      retries = 0;
      if (!joined || ws.readyState !== WebSocket.OPEN) {
        setAttempt(n => n + 1);
      } else {
        requestStream();
        waitForVideo();
      }
    };

    ws.onmessage = async (evt) => {
      if (disposed) return;
      let msg;
      try { msg = JSON.parse(evt.data); } catch (e) { return; }

      if (msg.type === 'ack' && msg.id && pendingAcks.has(msg.id)) {
        const fn = pendingAcks.get(msg.id);
        pendingAcks.delete(msg.id);
        fn(...(msg.args || []));
        return;
      }

      if (msg.type !== 'event') return;

      if (msg.event === 'connect') {
        emitWs('join-room', {
          extra: {
            domain: window.location.host,
            game_id: Number(roomConfig.gameId),
            rom_name: roomConfig.romName || '',
            room_name: roomConfig.roomName,
            player_name: playerName,
            userid: playerID,
            sessionid: roomConfig.roomId
          },
          password: roomConfig.password || ''
        }, (err, users) => {
          if (err) {
            setErrorMsg(String(err));
            setConnecting(false);
            return;
          }
          syncPlayers(users);
          joined = true;
          waitForVideo();
          callbacks.current.onStatusChange?.('connecting');
          setStatusText('已加入房间，正在接收 1P 实时画面...');
        });
      } else if (msg.event === 'users-updated') {
        syncPlayers(msg.data);
      } else if (msg.event === 'disconnect') {
        joined = false;
        clearTimeout(retryTimer);
        callbacks.current.onStatusChange?.('disconnected');
        callbacks.current.onRoomClosed?.();
      } else if (msg.event === 'data-message' && msg.data && msg.data.rtc) {
        const rtc = msg.data.rtc;
        const id = rtc.session || 'legacy';
        if (rtc.type === 'offer' && rtc.sdp) {
          try {
            const pc = ensurePeerConnection(id);
            const queued = pendingIce.get(id) || [];
            pendingIce.clear();
            pendingIce.set(id, queued);
            await pc.setRemoteDescription(rtc.sdp);
            if (disposed || pcRef.current !== pc) return;
            pendingIce.delete(id);
            for (const candidate of queued) {
              await pc.addIceCandidate(candidate).catch(err => console.warn('[RemotePlayGuest] ICE:', err));
            }
            const answer = await pc.createAnswer();
            if (disposed || pcRef.current !== pc) return;
            await pc.setLocalDescription(answer);
            if (disposed || pcRef.current !== pc) return;
            emitWs('data-message', { rtc: { type: 'answer', session: rtc.session, sdp: pc.localDescription } });
          } catch (err) {
            if (!disposed && id === session) setErrorMsg('画面协商失败，请重新同步');
          }
        } else if (rtc.type === 'candidate' && rtc.candidate) {
          const pc = pcRef.current;
          if (session === id && pc?.remoteDescription) {
            await pc.addIceCandidate(rtc.candidate).catch(err => console.warn('[RemotePlayGuest] ICE:', err));
          } else {
            if (!pendingIce.has(id) && pendingIce.size < 4) pendingIce.set(id, []);
            const queue = pendingIce.get(id);
            if (queue && queue.length < 64) queue.push(rtc.candidate);
          }
        }
      }
    };

    ws.onclose = ws.onerror = () => {
      if (disposed) return;
      joined = false;
      clearTimeout(retryTimer);
      const peer = pcRef.current;
      pcRef.current = null;
      peer?.close();
      video.srcObject = null;
      callbacks.current.onStatusChange?.('disconnected');
      setErrorMsg('房间连接已断开，请重新加入');
    };

    const pressedKeys = new Set();
    const onKeyDown = (e) => {
      if (e.repeat) return;
      const idx = KEY_TO_RETROPAD[e.code];
      if (idx === undefined) return;
      e.preventDefault();
      pressedKeys.add(e.code);
      sendInput(idx, 1);
    };
    const onKeyUp = (e) => {
      const idx = KEY_TO_RETROPAD[e.code];
      if (idx === undefined) return;
      e.preventDefault();
      pressedKeys.delete(e.code);
      sendInput(idx, 0);
    };
    const onBlur = () => {
      pressedKeys.forEach((code) => {
        const idx = KEY_TO_RETROPAD[code];
        if (idx !== undefined) sendInput(idx, 0);
      });
      pressedKeys.clear();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      retryRef.current = null;
      ws.onclose = ws.onerror = ws.onmessage = null;
      video.onplaying = null;
      video.srcObject = null;
      onBlur();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      if (dcRef.current) {
        try { dcRef.current.close(); } catch (e) {}
      }
      if (pcRef.current) {
        try { pcRef.current.close(); } catch (e) {}
      }
      if (wsRef.current) {
        try { wsRef.current.close(); } catch (e) {}
      }
    };
  }, [roomConfig.roomId, roomConfig.gameId, roomConfig.romName, roomConfig.roomName, roomConfig.password, user?.nickname, user?.username, sendInput, requestStream, attempt]);

  const unmuteVideo = () => {
    if (videoRef.current) {
      videoRef.current.muted = false;
      videoRef.current.play().catch(() => {});
      setMutedNotice(false);
    }
  };

  const TouchBtn = React.useMemo(() => function TouchBtn({ index, label, className = '' }) { return (
    <button
      type="button"
      onTouchStart={(e) => { e.preventDefault(); sendInput(index, 1); }}
      onTouchEnd={(e) => { e.preventDefault(); sendInput(index, 0); }}
      onTouchCancel={(e) => { e.preventDefault(); sendInput(index, 0); }}
      onMouseDown={() => sendInput(index, 1)}
      onMouseUp={() => sendInput(index, 0)}
      onMouseLeave={() => sendInput(index, 0)}
      className={`select-none touch-none active:scale-90 transition-transform flex items-center justify-center font-black text-white/90 bg-white/15 border border-white/25 backdrop-blur-sm ${className}`}
    >
      {label}
    </button>
  ); }, [sendInput]);

  return (
    <div className="relative w-full h-full bg-black flex items-center justify-center overflow-hidden select-none">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        className="w-full h-full object-contain bg-black"
      />

      {(connecting || errorMsg) && (
        <div className="absolute inset-0 z-20 bg-[#0b0b0f] flex flex-col items-center justify-center text-white p-6 text-center">
          {errorMsg ? (
            <>
              <AlertCircle className="w-12 h-12 text-red-500 mb-3" />
              <div className="text-sm font-black mb-1">联机提示</div>
              <div className="text-xs text-gray-400 max-w-xs">{errorMsg}</div>
              <button className="mt-4 rounded-full bg-amber-300 text-black font-bold px-5 py-2" onClick={() => {
                if (videoRef.current?.paused && videoRef.current?.videoWidth) {
                  videoRef.current.play().catch(() => retryRef.current?.());
                } else retryRef.current?.();
              }}>重试</button>
            </>
          ) : (
            <>
              <div className="relative mb-5">
                <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-indigo-600 to-purple-600 flex items-center justify-center text-white shadow-xl animate-pulse">
                  <Gamepad2 size={32} />
                </div>
                <div className="absolute -inset-2 rounded-3xl border-2 border-indigo-500/40 animate-spin border-t-transparent border-r-transparent" />
              </div>
              <p className="text-base font-black mb-1">{roomConfig.gameName}</p>
              <span className="text-[10px] font-black uppercase tracking-widest text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-0.5 rounded-full mb-4">
                远程同乐 · 无需下载 ROM
              </span>
              <p className="text-xs font-bold text-indigo-300">{statusText}</p>
            </>
          )}
        </div>
      )}

      {!connecting && !errorMsg && mutedNotice && (
        <button
          onClick={unmuteVideo}
          className="absolute top-4 left-1/2 -translate-x-1/2 z-20 px-3.5 py-1.5 rounded-full bg-amber-500 text-black text-xs font-black flex items-center gap-1.5 shadow-lg animate-bounce"
        >
          <VolumeX size={14} /> 点击开启游戏声音
        </button>
      )}

      {/* PC 端键盘操作提示 & 重连按钮 */}
      {!isMobile && !connecting && !errorMsg && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1 rounded-full bg-black/65 border border-white/15 text-[10px] text-gray-300 backdrop-blur-md">
          <span>2P 键位: 方向/WASD · B:J/Z · A:K/X · Y:U/C · X:I/V · Start:Enter · Select:Shift</span>
          <button
            onClick={() => retryRef.current?.()}
            className="text-emerald-400 hover:text-emerald-300 font-bold flex items-center gap-0.5 ml-1"
            title="重新请求 1P 画面"
          >
            <RefreshCw size={10} /> 刷新画面
          </button>
          <button
            onClick={unmuteVideo}
            className="text-indigo-300 hover:text-indigo-200 font-bold flex items-center gap-0.5"
            title="开启声音"
          >
            <Volume2 size={10} />
          </button>
        </div>
      )}

      {/* 移动端虚拟手柄叠加层 */}
      {isMobile && !connecting && !errorMsg && (
        <div className="absolute inset-x-0 bottom-4 px-5 flex items-end justify-between z-20 pointer-events-none">
          {/* 左侧十字方向键 */}
          <div className="grid grid-cols-3 gap-1.5 w-32 h-32 pointer-events-auto">
            <div />
            <TouchBtn index={4} label="▲" className="rounded-xl text-sm" />
            <div />
            <TouchBtn index={6} label="◀" className="rounded-xl text-sm" />
            <div className="rounded-xl bg-white/5" />
            <TouchBtn index={7} label="▶" className="rounded-xl text-sm" />
            <div />
            <TouchBtn index={5} label="▼" className="rounded-xl text-sm" />
            <div />
          </div>

          {/* 中间 Select / Start */}
          <div className="flex gap-2 pb-1 pointer-events-auto">
            <TouchBtn index={2} label="SELECT" className="px-2.5 py-1.5 rounded-full text-[9px]" />
            <TouchBtn index={3} label="START" className="px-2.5 py-1.5 rounded-full text-[9px]" />
          </div>

          {/* 右侧 A / B / X / Y */}
          <div className="grid grid-cols-2 gap-2.5 w-28 h-28 pointer-events-auto">
            <TouchBtn index={1} label="Y" className="rounded-full text-sm" />
            <TouchBtn index={9} label="X" className="rounded-full text-sm" />
            <TouchBtn index={0} label="B" className="rounded-full text-sm" />
            <TouchBtn index={8} label="A" className="rounded-full text-sm" />
          </div>
        </div>
      )}
    </div>
  );
}

