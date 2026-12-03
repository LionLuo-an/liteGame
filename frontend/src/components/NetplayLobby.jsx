import React, { useState, useEffect, useCallback } from 'react';
import { Gamepad2, Plus, RefreshCw, Lock, Users, Play, X, Loader2 } from 'lucide-react';
import { showToast } from './Toast';
import { getMediaUrl } from '../utils/api';
import NetplayRoomModal from './NetplayRoomModal';

const MULTIPLAYER_TYPES = new Set([
  'FC', 'SNES', 'SFC', 'MD', 'ARCADE', 'MAME', 'N64', 'PSX',
  'PCE', 'SMS', 'SEGACD', 'SEGA32X', 'SATURN', '3DO',
  'A2600', 'A5200', 'A7800', 'COLECO', 'JAGUAR'
]);

export default function NetplayLobby({ isDark, fetchWithAuth, user }) {
  const [rooms, setRooms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [games, setGames] = useState([]);
  const [showCreateModal, setShowCreateModal] = useState(false);

  // 创建房间表单状态
  const [selectedGameId, setSelectedGameId] = useState('');
  const [romsList, setRomsList] = useState([]);
  const [loadingRoms, setLoadingRoms] = useState(false);
  const [selectedRom, setSelectedRom] = useState('');
  const [roomName, setRoomName] = useState('');
  const [maxPlayers, setMaxPlayers] = useState(2);
  const [password, setPassword] = useState('');

  // 加入密码弹窗状态
  const [passwordModal, setPasswordModal] = useState({ open: false, room: null, input: '' });

  // 当前已进入的游戏房间
  const [activeRoom, setActiveRoom] = useState(null);

  const fetchRooms = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetchWithAuth('/api/netplay/rooms');
      if (res.ok) {
        const data = await res.json();
        setRooms(data.rooms || []);
      }
    } catch (e) {
      if (!silent) showToast.error('获取联机大厅列表失败');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [fetchWithAuth]);

  const fetchMultiplayerGames = useCallback(async () => {
    try {
      const res = await fetchWithAuth('/api/games');
      if (res.ok) {
        const list = await res.json();
        const supported = (Array.isArray(list) ? list : []).filter(g =>
          MULTIPLAYER_TYPES.has(String(g.game_type || '').toUpperCase())
        );
        setGames(supported);
      }
    } catch (e) { }
  }, [fetchWithAuth]);

  useEffect(() => {
    fetchRooms();
    fetchMultiplayerGames();
  }, [fetchRooms, fetchMultiplayerGames]);

  useEffect(() => {
    if (activeRoom) return;
    const timer = setInterval(() => fetchRooms(true), 5000);
    return () => clearInterval(timer);
  }, [activeRoom, fetchRooms]);

  const handleOpenCreateModal = () => {
    const defaultName = `${user?.nickname || user?.username || '玩家'}的房间`;
    setRoomName(defaultName);
    setMaxPlayers(2);
    setPassword('');
    if (games.length > 0 && !selectedGameId) {
      handleSelectGame(String(games[0].id));
    }
    setShowCreateModal(true);
  };

  const handleSelectGame = async (gid) => {
    setSelectedGameId(gid);
    setRomsList([]);
    setSelectedRom('');
    if (!gid) return;
    setLoadingRoms(true);
    try {
      const res = await fetchWithAuth(`/api/games/${gid}/roms`);
      if (res.ok) {
        const data = await res.json();
        const roms = data.roms || [];
        setRomsList(roms);
        if (roms.length > 0) {
          setSelectedRom(roms[0]);
        }
      }
    } catch (e) {
      showToast.error('获取游戏 ROM 列表失败');
    } finally {
      setLoadingRoms(false);
    }
  };

  const handleCreateRoom = (e) => {
    e.preventDefault();
    const game = games.find(g => String(g.id) === String(selectedGameId));
    if (!game) return showToast.error('请选择一个支持联机的游戏');
    if (romsList.length > 0 && !selectedRom) return showToast.error('请选择具体 ROM 文件');
    if (!roomName.trim()) return showToast.error('请输入房间名称');

    const newRoomId = `room_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    setShowCreateModal(false);
    setActiveRoom({
      mode: 'host',
      roomId: newRoomId,
      roomName: roomName.trim(),
      gameId: game.id,
      gameName: game.name,
      gameType: game.game_type,
      isLandscape: game.is_landscape,
      romName: selectedRom,
      maxPlayers: Number(maxPlayers) || 2,
      password: password.trim()
    });
  };

  const handleJoinRoomClick = async (room) => {
    if (room.current_players >= room.max_players) {
      return showToast.error('房间人数已满');
    }
    if (room.has_password) {
      setPasswordModal({ open: true, room, input: '' });
      return;
    }
    enterRoomAsGuest(room, '');
  };

  const enterRoomAsGuest = async (room, pwd) => {
    try {
      const res = await fetchWithAuth(`/api/netplay/rooms/${room.id}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pwd })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        showToast.error(err?.error || '无法加入房间');
        fetchRooms(true);
        return;
      }
      setPasswordModal({ open: false, room: null, input: '' });
      setActiveRoom({
        mode: 'join',
        roomId: room.id,
        roomName: room.room_name,
        gameId: room.game_id,
        gameName: room.game_name || '联机游戏',
        gameType: room.game_type,
        isLandscape: 1,
        romName: room.rom_name,
        maxPlayers: room.max_players || 2,
        password: pwd
      });
    } catch (e) {
      showToast.error('校验房间失败');
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4 no-scrollbar">
      {/* 顶部操作栏 */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-black uppercase tracking-widest text-gray-400">
            在线房间 ({rooms.length})
          </span>
          <button
            onClick={() => fetchRooms(false)}
            className={`p-1.5 rounded-xl transition-all active:scale-90 ${isDark ? 'bg-white/5 hover:bg-white/10 text-gray-300' : 'bg-gray-200/70 hover:bg-gray-200 text-gray-600'}`}
            title="刷新大厅"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>

        <button
          onClick={handleOpenCreateModal}
          className="px-4 py-2 rounded-2xl theme-btn-active text-xs font-black flex items-center gap-1.5 shadow-sm active:scale-95 transition-all"
        >
          <Plus size={15} /> 创建房间
        </button>
      </div>

      {/* 房间列表 */}
      {loading && rooms.length === 0 ? (
        <div className="py-16 flex flex-col items-center justify-center text-gray-400 text-xs">
          <Loader2 className="w-6 h-6 animate-spin mb-2" />
          正在加载联机大厅...
        </div>
      ) : rooms.length === 0 ? (
        <div className="py-20 flex flex-col items-center justify-center text-center opacity-50 space-y-2">
          <Gamepad2 size={42} className="text-gray-400" />
          <div className="text-sm font-bold">暂无联机房间</div>
          <div className="text-xs text-gray-400">点击右上角“创建房间”，邀请好友一起游玩 FC / 街机 / SNES 等经典游戏</div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {rooms.map((room) => {
            const isFull = room.current_players >= room.max_players;
            const coverSrc = room.cover_path ? getMediaUrl(room.cover_path) : `/api/games/${room.game_id}/cover`;
            return (
              <div
                key={room.id}
                className={`p-4 rounded-2xl border flex items-center gap-3.5 transition-all ${isDark ? 'bg-[#1C1C1E] border-white/5 text-white' : 'bg-white border-black/5 shadow-sm text-gray-900'
                  }`}
              >
                <img
                  src={coverSrc}
                  alt={room.game_name}
                  className="w-14 h-14 rounded-xl object-cover bg-black/20 shrink-0"
                  onError={(e) => { e.target.style.display = 'none'; }}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-black text-sm truncate">{room.room_name}</span>
                    {room.has_password && <Lock size={12} className="text-amber-500 shrink-0" />}
                  </div>
                  <div className="text-xs text-[var(--theme-accent)] font-bold truncate mt-0.5">
                    {room.game_type} · {room.game_name}{room.rom_name ? ` (${room.rom_name})` : ''}
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-gray-400 mt-1">
                    <span>房主: {room.owner_name}</span>
                    <span className="inline-flex items-center gap-1 font-bold">
                      <Users size={11} /> {room.current_players}/{room.max_players}
                    </span>
                  </div>
                </div>
                <button
                  disabled={isFull}
                  onClick={() => handleJoinRoomClick(room)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-black flex items-center gap-1 shrink-0 transition-all ${isFull
                      ? 'bg-gray-500/20 text-gray-400 cursor-not-allowed'
                      : 'theme-btn-active active:scale-95 shadow-sm'
                    }`}
                >
                  <Play size={12} /> {isFull ? '已满' : '加入'}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* 创建房间弹窗 */}
      {showCreateModal && (
        <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateRoom}
            className={`w-full max-w-md rounded-3xl p-6 shadow-2xl border space-y-4 ${isDark ? 'bg-[#1C1C1E] border-white/10 text-white' : 'bg-white border-black/5 text-gray-900'
              }`}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black flex items-center gap-2">
                <Gamepad2 size={20} className="text-[var(--theme-accent)]" /> 创建联机房间
              </h3>
              <button type="button" onClick={() => setShowCreateModal(false)} className="text-gray-400 hover:text-gray-600">
                <X size={20} />
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-400 mb-1.5">选择联机游戏（家用机 / 街机）</label>
              <select
                value={selectedGameId}
                onChange={(e) => handleSelectGame(e.target.value)}
                className={`w-full px-3.5 py-2.5 rounded-xl text-sm font-bold outline-none border ${isDark ? 'bg-black/30 border-white/10 text-white' : 'bg-gray-50 border-gray-200 text-gray-900'
                  }`}
              >
                {games.length === 0 && <option value="">暂无支持联机的模拟器游戏</option>}
                {games.map((g) => (
                  <option key={g.id} value={g.id}>
                    [{g.game_type}] {g.name}
                  </option>
                ))}
              </select>
            </div>

            {loadingRoms ? (
              <div className="text-xs text-gray-400 flex items-center gap-1.5">
                <Loader2 size={14} className="animate-spin" /> 正在扫描 ROM 列表...
              </div>
            ) : romsList.length > 0 && (
              <div>
                <label className="block text-xs font-bold text-gray-400 mb-1.5">选择具体 ROM（双方将同步加载此 ROM）</label>
                <select
                  value={selectedRom}
                  onChange={(e) => setSelectedRom(e.target.value)}
                  className={`w-full px-3.5 py-2.5 rounded-xl text-sm font-bold outline-none border ${isDark ? 'bg-black/30 border-white/10 text-white' : 'bg-gray-50 border-gray-200 text-gray-900'
                    }`}
                >
                  {romsList.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-gray-400 mb-1.5">房间名称</label>
              <input
                type="text"
                maxLength={20}
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                className={`w-full px-3.5 py-2.5 rounded-xl text-sm font-bold outline-none border ${isDark ? 'bg-black/30 border-white/10 text-white' : 'bg-gray-50 border-gray-200 text-gray-900'
                  }`}
                placeholder="输入房间名称"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-gray-400 mb-1.5">房间人数</label>
                <div className={`w-full px-3.5 py-2.5 rounded-xl text-sm font-bold border ${isDark ? 'bg-black/20 border-white/10 text-gray-300' : 'bg-gray-100 border-gray-200 text-gray-600'
                  }`}>
                  2 人（双人联机）
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-400 mb-1.5">房间密码（可选）</label>
                <input
                  type="text"
                  maxLength={20}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={`w-full px-3.5 py-2.5 rounded-xl text-sm font-bold outline-none border ${isDark ? 'bg-black/30 border-white/10 text-white' : 'bg-gray-50 border-gray-200 text-gray-900'
                    }`}
                  placeholder="留空为公开"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={games.length === 0 || loadingRoms}
              className="w-full py-3 rounded-2xl theme-btn-active text-sm font-black shadow-md active:scale-95 transition-all disabled:opacity-50"
            >
              创建并进入房间
            </button>
          </form>
        </div>
      )}

      {/* 密码校验弹窗 */}
      {passwordModal.open && (
        <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className={`w-full max-w-xs rounded-3xl p-5 shadow-2xl border space-y-4 ${isDark ? 'bg-[#1C1C1E] border-white/10 text-white' : 'bg-white border-black/5 text-gray-900'
            }`}>
            <div className="font-black text-base flex items-center gap-2">
              <Lock size={16} className="text-amber-500" /> 输入房间密码
            </div>
            <input
              type="password"
              value={passwordModal.input}
              onChange={(e) => setPasswordModal(prev => ({ ...prev, input: e.target.value }))}
              placeholder="请输入密码"
              autoFocus
              className={`w-full px-3.5 py-2.5 rounded-xl text-sm font-bold outline-none border ${isDark ? 'bg-black/30 border-white/10 text-white' : 'bg-gray-50 border-gray-200 text-gray-900'
                }`}
            />
            <div className="flex gap-2">
              <button
                onClick={() => setPasswordModal({ open: false, room: null, input: '' })}
                className="flex-1 py-2 rounded-xl bg-gray-500/15 text-xs font-bold"
              >
                取消
              </button>
              <button
                onClick={() => enterRoomAsGuest(passwordModal.room, passwordModal.input)}
                className="flex-1 py-2 rounded-xl theme-btn-active text-xs font-black"
              >
                确认加入
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 游戏房间全屏弹窗 */}
      {activeRoom && (
        <NetplayRoomModal
          roomConfig={activeRoom}
          user={user}
          onClose={() => {
            setActiveRoom(null);
            fetchRooms(true);
          }}
        />
      )}
    </div>
  );
}

