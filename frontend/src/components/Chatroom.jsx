import React, { useState, useEffect, useRef } from 'react';
import { Send, User, Gamepad2, Sparkles, Trophy, MessageSquare, Clock, Flame, MicOff, X, Smile } from 'lucide-react'; // 👈 新增 Smile
import { showToast } from './Toast'; // 引入 Toast
import { useAuth } from '../hooks/useAuth';
import { getMediaUrl } from '../utils/api';
import { buildWsUrl } from '../utils/serverConfig';
import NetplayLobby from './NetplayLobby';

// 暂时隐藏社区-大厅（联机大厅）入口；恢复时改回 true 即可
const SHOW_COMMUNITY_LOBBY = false;

// --- 排行榜子组件 ---
const RankingView = ({ fetchWithAuth }) => {
  const [subTab, setSubTab] = useState('time'); // 'time' | 'hot'
  const [timeRanks, setTimeRanks] = useState([]);
  const [hotRanks, setHotRanks] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // 尝试拉取真实排行榜数据，如果后端尚未实现该接口则设为空
    const fetchRanks = async () => {
      setLoading(true);
      try {
        const [timeRes, hotRes] = await Promise.all([
          fetchWithAuth('/api/leaderboard/playtime').catch(() => null),
          fetchWithAuth('/api/leaderboard/hotgames').catch(() => null)
        ]);
        if (timeRes && timeRes.ok) setTimeRanks(await timeRes.json());
        if (hotRes && hotRes.ok) setHotRanks(await hotRes.json());
      } catch (err) {
        console.log("Leaderboard APIs not ready yet");
      }
      setLoading(false);
    };
    fetchRanks();
  }, [fetchWithAuth]);

  // 👈 核心修复：加上 || [] 兜底，防止后端传回 null 导致 .length 报错
  const currentData = (subTab === 'time' ? timeRanks : hotRanks) || [];

  return (
    <div className="flex-1 overflow-y-auto px-5 pt-2 pb-5 space-y-4 no-scrollbar animate-in fade-in duration-500">
      
      {/* 榜单切换 Tab */}
      <div className="community-tabs flex p-1 rounded-[10px] mb-6">
        <button 
          onClick={() => setSubTab('time')}
          className={`flex-1 py-2 text-xs font-black uppercase tracking-widest rounded-xl transition-all flex items-center justify-center gap-1.5 ${subTab === 'time' ? 'theme-btn-active shadow-sm' : 'text-gray-500 dark:text-gray-400 hover:text-[var(--theme-accent)]'}`}
        >
          <Clock size={14} /> 游戏总时间
        </button>
        <button 
          onClick={() => setSubTab('hot')}
          className={`flex-1 py-2 text-xs font-black uppercase tracking-widest rounded-xl transition-all flex items-center justify-center gap-1.5 ${subTab === 'hot' ? 'theme-btn-active shadow-sm' : 'text-gray-500 dark:text-gray-400 hover:text-[var(--theme-accent)]'}`}
        >
          <Flame size={14} /> 热门游玩
        </button>
      </div>

      <div className="space-y-3">
        {loading ? (
          <div className="community-card rounded-[12px] px-5 py-10 text-center text-xs text-gray-500 dark:text-gray-400">加载中...</div>
        ) : currentData.length === 0 ? (
          <div className="community-card rounded-[12px] px-5 py-10 text-center text-xs text-gray-500 dark:text-gray-400 flex flex-col items-center">
            <div className="w-14 h-14 rounded-2xl theme-badge flex items-center justify-center mb-3"><Trophy size={26} /></div>
            暂无榜单数据
          </div>
        ) : (
          currentData.map((item, index) => (
            <div 
              key={item.id}
              className="community-card p-4 rounded-[12px] flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center font-black italic text-sm shrink-0 shadow-sm ${
                  index === 0 ? 'bg-gradient-to-br from-amber-300 to-amber-400 text-amber-950' :
                  index === 1 ? 'bg-gradient-to-br from-slate-200 to-slate-300 text-slate-600' :
                  index === 2 ? 'bg-gradient-to-br from-orange-300 to-orange-400 text-orange-950' :
                  'bg-black/[0.04] dark:bg-white/[0.06] text-gray-400 dark:text-gray-500 shadow-none'
                }`}>
                  {index + 1}
                </div>
                <div className="min-w-0">
                  <div className="font-bold text-[15px] flex items-center gap-2 min-w-0">
                    <span className="truncate">{item.nickname || item.name}</span>
                    {subTab === 'hot' && item.collection_name && (
                      <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-[var(--theme-badge-bg)] text-[var(--theme-badge-text)] shrink-0">
                        {item.collection_name}
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-gray-500 dark:text-gray-400 font-bold uppercase tracking-widest mt-0.5">
                    {subTab === 'time' ? `排名: ${index + 1}` : `游玩人次: ${item.players || 0}`}
                  </div>
                </div>
              </div>
              <div className="flex flex-col items-end shrink-0">
                <div className="text-[15px] font-black text-[var(--theme-accent)]">
                  {subTab === 'time' ? (
                    (() => {
                      const totalMins = Math.round(Number(item.playTime) || 0);
                      if (totalMins < 60) return `${totalMins}分`;
                      const h = Math.floor(totalMins / 60);
                      const m = totalMins % 60;
                      return m > 0 ? `${h}时${m}分` : `${h}时`;
                    })()
                  ) : (
                    // 👈 核心修复：保留 1 位小数，如果是整数则去掉 .0
                    Number(item.score || 0).toFixed(1).replace(/\.0$/, '')
                  )}
                </div>
                <div className="text-[9px] text-gray-400 font-bold uppercase">{subTab === 'time' ? '总时长' : '热度'}</div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

// --- 主组件 ---
export default function Chatroom() {
  const { user, fetchWithAuth } = useAuth();
  const [messages, setMessages] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem('cache_chat_history')) || []; }
    catch { return []; }
  });
  const [input, setInput] = useState('');
  const [ws, setWs] = useState(null);
  const [isConnected, setIsConnected] = useState(false);
  const [viewMode, setViewMode] = useState('chat'); // 'chat' | 'rank'
  const scrollRef = useRef(null);

  const [muteModal, setMuteModal] = useState({ isOpen: false, targetUser: null });

  // 👈 新增：Emoji 表情库与弹窗状态
  const EMOJIS = ['😀','😂','🤣','😍','😎','😭','😡','👍','👎','🙏','🎉','🔥','✨','❤️','🎮','🏆'];
  const [showEmoji, setShowEmoji] = useState(false);

  const [theme, setTheme] = useState(localStorage.getItem('litegame_app_theme') || 'light');
  const isDark = theme !== 'light';

  useEffect(() => {
    const handleTheme = () => setTheme(localStorage.getItem('litegame_app_theme') || 'light');
    window.addEventListener('theme-change', handleTheme);
    window.addEventListener('storage', handleTheme);
    return () => {
      window.removeEventListener('theme-change', handleTheme);
      window.removeEventListener('storage', handleTheme);
    };
  }, []);

  // 拉取聊天历史记录
  useEffect(() => {
    const fetchHistory = async () => {
      // 发起静默网络请求，获取最新 50 条（弥补切出页面期间漏掉的消息）
      try {
        const res = await fetchWithAuth('/api/chat/history');
        if (res.ok) {
          const history = await res.json();
          
          // 如果两次数据一样长（简易对比），且最新一条消息的 ID 一致，说明没新消息，可以直接 return 节省渲染
          const parsedCache = messages;
          if (parsedCache.length > 0 && history.length > 0) {
            if (parsedCache[parsedCache.length - 1].id === history[history.length - 1].id) {
              return; // 无新消息，跳过后续状态更新
            }
          }

          // 发现新消息，更新状态并写入缓存
          setMessages(history || []);
          sessionStorage.setItem('cache_chat_history', JSON.stringify(history || []));
        }
      } catch (err) {
        console.log("Chat history not supported yet.");
      }
    };
    fetchHistory();
  }, [fetchWithAuth]);

  useEffect(() => {
    let socket = null;
    let reconnectTimer = null;
    let isMounted = true;

    const connect = () => {
      if (!isMounted) return;
      try {
        const wsUrl = buildWsUrl('/ws/chat');
        socket = new WebSocket(wsUrl);

        socket.onopen = () => {
          if (!isMounted) return;
          console.log("[Chat] WS Connected to:", wsUrl);
          setIsConnected(true);
        };

        socket.onmessage = (event) => {
          if (!isMounted) return;
          try {
            const msg = JSON.parse(event.data);
            setMessages(prev => [...prev, msg]);
          } catch (e) {
            console.error("Parse WS msg error", e);
          }
        };

        socket.onclose = (e) => {
          if (!isMounted) return;
          console.log("[Chat] WS Disconnected, reconnecting in 3s...", e);
          setIsConnected(false);
          reconnectTimer = setTimeout(connect, 3000);
        };

        socket.onerror = (err) => {
          console.warn("[Chat] WS Error:", err);
          try { socket.close(); } catch (_) {}
        };

        setWs(socket);
      } catch (err) {
        console.error("[Chat] WS init error:", err);
        if (isMounted) {
          setIsConnected(false);
          reconnectTimer = setTimeout(connect, 3000);
        }
      }
    };

    connect();

    return () => {
      isMounted = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (socket) {
        socket.onclose = null;
        try { socket.close(); } catch (_) {}
      }
    };
  }, []);

  useEffect(() => {
    if (viewMode === 'chat' && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, viewMode]);

  const sendMessage = (e) => {
    e.preventDefault();
    if (!input.trim()) return;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      showToast.error("聊天连接已断开，正在重连...");
      return;
    }
    try {
      ws.send(JSON.stringify({
        username: user?.username || 'Anonymous',
        nickname: user?.nickname || user?.username || 'Anonymous',
        content: input
      }));
      setInput('');
    } catch (err) {
      console.error("发送消息失败:", err);
      showToast.error("发送失败，请稍后重试");
    }
  };

  // 👈 新增：点击头像的逻辑
  const handleAvatarClick = async (targetUserId) => {
    if (user?.role !== 'admin' || !targetUserId || targetUserId === user.id) return;
    try {
      const res = await fetchWithAuth('/api/admin/users');
      if (res.ok) {
        const usersList = await res.json();
        const tUser = usersList.find(u => u.id === targetUserId);
        if (tUser) setMuteModal({ isOpen: true, targetUser: tUser });
      }
    } catch (e) {}
  };

  const executeMuteToggle = async () => {
    const tUser = muteModal.targetUser;
    if (!tUser) return;
    const newMuteState = tUser.is_muted === 1 ? 0 : 1;
    try {
      const res = await fetchWithAuth(`/api/admin/users/${tUser.id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_muted: newMuteState })
      });
      if (res.ok) {
        showToast.success(newMuteState === 1 ? "已将其禁言" : "已解除禁言");
        setMuteModal({ isOpen: false, targetUser: null });
      }
    } catch (e) {}
  };

  return (
    <div className="community flex flex-col h-full">
      <header className="px-5 pt-safe-top pb-4 glass-header border-none z-30">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-black tracking-tighter text-gray-900 dark:text-white">社区</h1>
            <div className="flex items-center gap-1 mt-1">
              <span className={`w-1.5 h-1.5 rounded-full ${isConnected ? 'bg-green-500 animate-pulse' : 'bg-amber-500'}`} />
              <span className="text-[10px] font-bold text-gray-400 tracking-widest">{isConnected ? '在线' : '连接中...'}</span>
            </div>
          </div>
        </div>

        <div className="community-tabs p-1 rounded-[10px] flex gap-1">
          <button 
            onClick={() => setViewMode('chat')}
            className={`flex-1 py-2 rounded-xl text-xs font-black uppercase tracking-widest transition-all duration-300 flex items-center justify-center gap-2 ${
              viewMode === 'chat' ? 'theme-btn-active shadow-sm' : 'text-gray-500 dark:text-gray-400 hover:text-[var(--theme-accent)]'
            }`}
          >
            <MessageSquare size={14} /> 聊天
          </button>
          {SHOW_COMMUNITY_LOBBY && (
            <button 
              onClick={() => setViewMode('lobby')}
              className={`flex-1 py-2 rounded-xl text-xs font-black uppercase tracking-widest transition-all duration-300 flex items-center justify-center gap-2 ${
                viewMode === 'lobby' ? 'theme-btn-active shadow-sm' : 'text-gray-500 dark:text-gray-400 hover:text-[var(--theme-accent)]'
              }`}
            >
              <Gamepad2 size={14} /> 大厅
            </button>
          )}
          <button 
            onClick={() => setViewMode('rank')}
            className={`flex-1 py-2 rounded-xl text-xs font-black uppercase tracking-widest transition-all duration-300 flex items-center justify-center gap-2 ${
              viewMode === 'rank' ? 'theme-btn-active shadow-sm' : 'text-gray-500 dark:text-gray-400 hover:text-[var(--theme-accent)]'
            }`}
          >
            <Trophy size={14} /> 排行
          </button>
        </div>
      </header>

      {SHOW_COMMUNITY_LOBBY && viewMode === 'lobby' ? (
        <NetplayLobby isDark={isDark} fetchWithAuth={fetchWithAuth} user={user} />
      ) : viewMode === 'chat' ? (
        <>
          <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 pt-2 pb-6 space-y-6 no-scrollbar animate-in fade-in duration-500">
            {messages.length === 0 && (
              <div className="flex flex-col items-center justify-center py-16 text-center space-y-3 text-gray-500 dark:text-gray-400">
                <div className="w-16 h-16 rounded-2xl theme-badge flex items-center justify-center">
                  <Sparkles size={30} />
                </div>
                <p className="text-sm font-bold">快来开启第一个话题吧...</p>
              </div>
            )}

            {messages.map((msg, idx) => {
              // 核心修复：用 user_id 做精确匹配（后端广播消息中带有 user_id 字段）
              const isMe = user && user.id && (msg.user_id === user.id || msg.username === user.username);
              
              const avatarToUse = msg.avatar || (isMe ? user?.avatar : null);
              const nicknameToUse = isMe ? (user?.nickname || user?.username) : (msg.nickname || msg.username || 'Guest');
              
              return (
                <div key={idx} className={`flex items-start gap-3 ${isMe ? 'flex-row-reverse' : 'flex-row'}`}>
                  {avatarToUse ? (
                    <img 
                      src={getMediaUrl(avatarToUse)} 
                      onClick={() => handleAvatarClick(msg.user_id)} // 👈 新增
                      className={`w-10 h-10 rounded-full object-cover shadow-sm ring-1 ring-black/5 dark:ring-white/10 shrink-0 ${user?.role === 'admin' && !isMe ? 'cursor-pointer hover:ring-2 hover:ring-red-500 transition-all' : ''}`}
                    />
                  ) : (
                    <div 
                      onClick={() => handleAvatarClick(msg.user_id)} // 👈 新增
                      className={`w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm shrink-0 shadow-sm ${
                        isMe ? 'theme-btn-active text-white' : 'theme-badge ring-1 ring-black/5 dark:ring-white/10'
                      } ${user?.role === 'admin' && !isMe ? 'cursor-pointer hover:ring-2 hover:ring-red-500 transition-all' : ''}`}
                    >
                      {(nicknameToUse || 'G').charAt(0).toUpperCase()}
                    </div>
                  )}
                  
                  <div className={`flex flex-col max-w-[75%] ${isMe ? 'items-end' : 'items-start'}`}>
                    <span className="text-[11px] font-bold text-gray-500 dark:text-gray-400 mb-1 px-1 tracking-tight">
                      {nicknameToUse}
                    </span>
                    <div className={`px-4 py-3 rounded-[12px] text-[14px] font-medium leading-relaxed ${
                      isMe
                        ? 'chat-bubble-out rounded-tr-none'
                        : 'chat-bubble-in rounded-tl-none'
                    }`}>
                      {msg.content}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="px-5 pb-2 pt-3 border-none shrink-0">
            <form onSubmit={sendMessage} className="relative mb-2">
              {/* 👈 新增：Emoji 弹出面板 */}
              {showEmoji && (
                <div className="absolute bottom-[110%] left-0 p-3 rounded-2xl shadow-2xl grid grid-cols-8 gap-2 z-50 border bg-white/90 dark:bg-[#1f1c2e]/95 backdrop-blur-xl border-white/70 dark:border-white/10 animate-in fade-in zoom-in-95 duration-200">
                  {EMOJIS.map(emoji => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => { setInput(prev => prev + emoji); setShowEmoji(false); }}
                      className="text-[22px] hover:scale-125 transition-transform active:scale-95 flex items-center justify-center select-none"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}
              
              {/* 👈 新增：左侧笑脸呼出按钮 */}
              <button 
                type="button"
                onClick={() => setShowEmoji(!showEmoji)}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 p-1 flex items-center justify-center text-gray-400 hover:text-[var(--theme-accent)] transition-colors z-10 active:scale-90"
              >
                <Smile size={22} strokeWidth={2.5} />
              </button>

              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="聊点什么吧..."
                className="w-full rounded-2xl py-4 pl-12 pr-14 text-sm font-bold text-gray-900 dark:text-white bg-white/80 dark:bg-white/[0.06] backdrop-blur-xl border border-white/70 dark:border-white/10 shadow-sm transition-all placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-[var(--theme-accent)]"
              />
              <button 
                type="submit"
                aria-label="发送"
                disabled={!input.trim()}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-3 theme-btn-active disabled:opacity-30"
              >
                <Send size={18} />
              </button>
            </form>
          </div>
        </>
      ) : (
        <RankingView fetchWithAuth={fetchWithAuth} />
      )}
      {muteModal.isOpen && muteModal.targetUser && (
        <div 
          className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-5 animate-in fade-in duration-200 cursor-pointer"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setMuteModal({ isOpen: false, targetUser: null });
            }
          }}
        >
          <div 
            className="w-full max-w-sm rounded-[16px] shadow-2xl bg-white dark:bg-[#1C1C1E] animate-in zoom-in-95 duration-300 relative cursor-default"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-6 border-b border-black/5 dark:border-white/5 flex justify-between items-center">
              <h3 className="font-black text-lg text-red-500 flex items-center gap-2"><MicOff size={20} /> 社区管理</h3>
            </div>
            <div className="p-6 text-center">
              <p className="font-bold mb-6">
                是否要对 <span className="text-indigo-500 mx-1">{muteModal.targetUser.nickname || muteModal.targetUser.username}</span> 
                {muteModal.targetUser.is_muted === 1 ? "解除禁言？" : "执行禁言？"}
              </p>
              <div className="flex gap-3">
                <button onClick={() => setMuteModal({ isOpen: false, targetUser: null })} className="flex-1 py-3.5 rounded-2xl bg-gray-100 dark:bg-white/5 font-bold text-sm">取消</button>
                <button onClick={executeMuteToggle} className="flex-1 py-3.5 rounded-2xl bg-red-500 text-white font-bold text-sm shadow-lg">{muteModal.targetUser.is_muted === 1 ? "解除禁言" : "确认禁言"}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}