import React, { useState, useEffect } from 'react';
import CustomModal from './CustomModal';
import { showToast } from '../Toast';
import { useAuth } from '../../hooks/useAuth';

const SettingsManager = ({ isDark, fetchWithAuth }) => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  // 模拟器同类型合并展示开关 (默认关闭 false)
  const [groupEmulators, setGroupEmulators] = useState(() => {
    return localStorage.getItem('litegame_group_emulators') === 'true';
  });

  // 模拟器按键连击 (Turbo) 开关 (默认关闭 false)
  const [turboEnabled, setTurboEnabled] = useState(() => {
    return localStorage.getItem('litegame_emulator_turbo') === 'true';
  });

  const [regEnabled, setRegEnabled] = useState(false);
  const [accessEnabled, setAccessEnabled] = useState(null);
  const [savingAccess, setSavingAccess] = useState(false);

  // 危险操作弹窗状态管理
  const [dangerModal, setDangerModal] = useState({ isOpen: false, type: null }); // type: 'chat' | 'rank'

  useEffect(() => {
    if (isAdmin) {
      let active = true;
      fetchWithAuth(`/api/admin/settings?_t=${Date.now()}`).then(res => {
        if (!res.ok) throw new Error();
        return res.json();
      }).then(data => {
        if (!active) return;
        setRegEnabled(data.allow_registration === 'true');
        setAccessEnabled({ IPv4: data.ipv4_enabled === 'true', IPv6: data.ipv6_enabled === 'true' });
      }).catch(() => {
        if (active) showToast.error('无法读取全局设置，请重新进入系统设置');
      });
      return () => { active = false; };
    }
  }, [fetchWithAuth, isAdmin]);

  const toggleGroupEmulators = () => {
    const nv = !groupEmulators;
    setGroupEmulators(nv);
    localStorage.setItem('litegame_group_emulators', String(nv));
    window.dispatchEvent(new Event('group-emulators-change'));
    showToast.success(`模拟器同类型合并展示已${nv ? '开启' : '关闭'}`);
  };

  const toggleTurbo = () => {
    const nv = !turboEnabled;
    setTurboEnabled(nv);
    localStorage.setItem('litegame_emulator_turbo', String(nv));
    window.dispatchEvent(new Event('emulator-turbo-change'));
    showToast.success(`模拟器按键连击已${nv ? '开启' : '关闭'}`);
  };

  const toggleAccess = async (protocol) => {
    if (!isAdmin || accessEnabled === null || savingAccess) return;
    setSavingAccess(true);
    try {
      const res = await fetchWithAuth('/api/admin/settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: protocol.toLowerCase() + '_enabled', value: String(!accessEnabled[protocol]) })
      });
      if (!res.ok) throw new Error();
      setAccessEnabled({ ...accessEnabled, [protocol]: !accessEnabled[protocol] });
      showToast.success('设置已保存，重启服务端后生效');
    } catch {
      showToast.error('公网访问设置保存失败，请重试');
    } finally {
      setSavingAccess(false);
    }
  };

  const toggleReg = async () => {
    const nv = !regEnabled;
    const res = await fetchWithAuth('/api/admin/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'allow_registration', value: String(nv) })
    });
    if (res.ok) { setRegEnabled(nv); showToast.success(`注册已${nv ? '开启' : '关闭'}`); }
  };

  const confirmDangerAction = async () => {
    const type = dangerModal.type;
    setDangerModal({ isOpen: false, type: null }); // 先关闭弹窗

    if (type === 'chat') {
      const res = await fetchWithAuth('/api/admin/chat', { method: 'DELETE' });
      if (res.ok) showToast.success('聊天记录已清空');
    } else if (type === 'rank') {
      const res = await fetchWithAuth('/api/admin/leaderboards/reset', { method: 'POST' });
      if (res.ok) showToast.success('排行榜已重置');
    }
  };

  return (
    <div className="p-5 space-y-6">
      {/* 首页展示偏好 */}
      <section className="space-y-3">
        <h3 className="text-sm font-black text-gray-400 uppercase tracking-widest pl-1 mb-4">游玩与展示偏好</h3>
        <div className={`p-4 rounded-[12px] flex items-center justify-between border border-black/5 dark:border-white/5 ${isDark ? 'bg-white/5' : 'bg-white'}`}>
          <div className="pr-4">
            <div className="font-bold text-sm">模拟器同类型合并展示</div>
            <div className="text-[11px] text-gray-400 font-medium mt-0.5 leading-relaxed">
              开启后，相同类型的模拟器游戏（含Flash）将在首页以合集文件夹形式合并展示（如：FC合集），点击可进入二级列表查看
            </div>
          </div>
          <button 
            onClick={toggleGroupEmulators} 
            className={`w-12 h-6 rounded-full transition-all relative shrink-0 ${groupEmulators ? 'bg-indigo-600' : 'bg-gray-300 dark:bg-gray-700'}`}
          >
            <div className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all shadow-sm ${groupEmulators ? 'left-7' : 'left-1'}`} />
          </button>
        </div>

        <div className={`p-4 rounded-[12px] flex items-center justify-between border border-black/5 dark:border-white/5 ${isDark ? 'bg-white/5' : 'bg-white'}`}>
          <div className="pr-4">
            <div className="font-bold text-sm">模拟器按键连击（按住自动连发）</div>
            <div className="text-[11px] text-gray-400 font-medium mt-0.5 leading-relaxed">
              开启后，在模拟器中按住动作键（A / B / X / Y / L / R 等）不放将自动触发连击；方向键与开始/选择键不受影响（游戏内“按键设置”也可随时切换）
            </div>
          </div>
          <button 
            onClick={toggleTurbo} 
            className={`w-12 h-6 rounded-full transition-all relative shrink-0 ${turboEnabled ? 'bg-indigo-600' : 'bg-gray-300 dark:bg-gray-700'}`}
          >
            <div className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all shadow-sm ${turboEnabled ? 'left-7' : 'left-1'}`} />
          </button>
        </div>
      </section>

      {isAdmin && (
        <>
          <section>
            <h3 className="text-sm font-black text-gray-400 uppercase tracking-widest pl-1 mb-4">全局功能开关</h3>
            <div className={`p-4 rounded-[12px] flex items-center justify-between border border-black/5 dark:border-white/5 ${isDark ? 'bg-white/5' : 'bg-white'}`}>
              <div><div className="font-bold text-sm">开放注册</div><div className="text-[10px] text-gray-500 font-medium">允许访客创建新账号</div></div>
              <button onClick={toggleReg} className={`w-12 h-6 rounded-full transition-all relative shrink-0 ${regEnabled ? 'bg-green-500' : 'bg-gray-300 dark:bg-gray-700'}`}><div className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all shadow-sm ${regEnabled ? 'left-7' : 'left-1'}`} /></button>
            </div>
            <h4 className="mt-5 font-bold text-sm">网络访问</h4>
            <p className="mt-2 text-xs leading-5 text-gray-500 dark:text-gray-400">
              关闭 IPv4 公网访问后，IPv4 仅监听本机回环地址和启动时的局域网地址。IPv6 默认关闭，关闭后局域网也无法通过 IPv6 连接。修改设置或局域网地址变化后请重启服务端。反向代理或内网穿透需另行限制访问。
            </p>
            {['IPv4', 'IPv6'].map(protocol => {
              const label = protocol === 'IPv6' ? '开启 IPv6 监听（含公网）' : '允许 IPv4 公网访问';
              const enabled = !!accessEnabled?.[protocol];
              return (
                <div key={protocol} className={`mt-3 p-4 rounded-[12px] border border-black/5 dark:border-white/5 ${isDark ? 'bg-white/5' : 'bg-white'}`}>
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm">{label}</span>
                    <button role="switch" aria-label={label} aria-checked={enabled}
                      aria-describedby={`${protocol}-warning`} disabled={accessEnabled === null || savingAccess}
                      onClick={() => toggleAccess(protocol)}
                      className={`w-12 h-6 rounded-full transition-all relative shrink-0 disabled:opacity-50 ${enabled ? 'bg-green-500' : 'bg-gray-300 dark:bg-gray-700'}`}>
                      <div className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all shadow-sm ${enabled ? 'left-7' : 'left-1'}`} />
                    </button>
                  </div>
                  <p id={`${protocol}-warning`} className="mt-2 text-xs text-red-600 dark:text-red-400">
                    警告：{protocol === 'IPv6' && '开启后将监听所有 IPv6 地址，'}存在服务暴露到公网的安全风险，请谨慎开启。
                  </p>
                </div>
              );
            })}
          </section>

          <section className="mt-6">
            <h3 className="text-sm font-black text-red-500/80 uppercase tracking-widest pl-1 mb-4">危险操作区</h3>
            <div className={`rounded-[12px] overflow-hidden border border-red-500/10 ${isDark ? 'bg-red-500/5' : 'bg-red-50'}`}>
              <div className="p-4 flex items-center justify-between border-b border-red-500/10">
                <div><div className="font-bold text-sm text-red-600 dark:text-red-400">清空聊天室</div><div className="text-[10px] text-red-500/70 font-medium">删除所有历史发言记录</div></div>
                <button onClick={() => setDangerModal({ isOpen: true, type: 'chat' })} className="px-4 py-2 bg-red-500 text-white text-xs font-bold rounded-xl active:scale-95">执行</button>
              </div>
              <div className="p-4 flex items-center justify-between">
                <div><div className="font-bold text-sm text-red-600 dark:text-red-400">重置排行榜</div><div className="text-[10px] text-red-500/70 font-medium">清零所有游玩时长与热度</div></div>
                <button onClick={() => setDangerModal({ isOpen: true, type: 'rank' })} className="px-4 py-2 bg-red-500 text-white text-xs font-bold rounded-xl active:scale-95">执行</button>
              </div>
            </div>
          </section>
        </>
      )}

      <CustomModal
        isOpen={dangerModal.isOpen}
        title={dangerModal.type === 'chat' ? '清空聊天室' : '重置排行榜'}
        onClose={() => setDangerModal({ isOpen: false, type: null })}
        onConfirm={confirmDangerAction}
        confirmText="确认执行"
        confirmColor="bg-red-500"
      >
        <p className="text-sm font-bold text-red-500">
          {dangerModal.type === 'chat'
            ? '警告：确定要清空聊天室的所有历史记录吗？此操作不可撤销！'
            : '警告：确定要重置排行榜吗？所有用户的累积游玩时长和热度数据将被清零，此操作不可撤销！'}
        </p>
      </CustomModal>
    </div>
  );
};

export default SettingsManager;
