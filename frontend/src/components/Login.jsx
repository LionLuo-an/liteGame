import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { User, Lock, ArrowRight, Loader2, Gamepad2, Server } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import ServerConfigModal from './ServerConfigModal';
import { isCapacitor, hasServerConfig, getServerUrl } from '../utils/serverConfig';

const Login = () => {
  const [isRegister, setIsRegister] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  
  // 用于控制是否允许开放注册的全局配置变量
  const [regEnabled, setRegEnabled] = useState(true);
  const [showServerModal, setShowServerModal] = useState(false);
  
  const { setLoginState } = useAuth();
  const navigate = useNavigate();

  const [theme, setTheme] = useState(localStorage.getItem('litegame_app_theme') || 'light');
  const isDark = theme !== 'light';

  useEffect(() => {
    if (isCapacitor() && !hasServerConfig()) {
      setShowServerModal(true);
    }
  }, []);

  const loadPublicSettings = () => {
    fetch('/api/public/settings')
      .then(res => {
        if (!res.ok) return null;
        const ct = res.headers.get('content-type') || '';
        return ct.includes('application/json') ? res.json() : null;
      })
      .then(data => {
        if (data && data.allow_registration === 'false') {
          setRegEnabled(false);
        } else {
          setRegEnabled(true);
        }
      })
      .catch(() => console.log("Failed to fetch public settings"));
  };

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
    const savedUser = localStorage.getItem('litegame_saved_username');
    if (savedUser) {
        setUsername(savedUser);
        setRememberMe(true);
    }

    loadPublicSettings();
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const endpoint = isRegister ? '/api/auth/register' : '/api/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
        credentials: 'include'
      });

      const contentType = res.headers.get('content-type') || '';
      let data = null;
      if (contentType.includes('application/json')) {
        try {
          data = await res.json();
        } catch {
          data = null;
        }
      }

      if (!res.ok) {
        if (res.status === 403) {
          throw new Error('请求被拦截 (403)，可能是安全策略限制');
        } else if (res.status === 502 || res.status === 504) {
          throw new Error(`远程中继网关响应超时 (${res.status})，请检查网络或 NAS 连接`);
        }
        throw new Error(data?.error || data?.message || `认证失败 (状态码: ${res.status})`);
      }

      if (!data) {
        throw new Error('服务器响应格式异常，未返回有效的认证数据');
      }

      if (isRegister) {
        setIsRegister(false);
        setError('注册成功！请登录。');
      } else {
        if (setLoginState) {
          setLoginState(data.user, data.token);
        } else {
          localStorage.setItem('litegame_user', JSON.stringify(data.user));
          if (data.token) {
            localStorage.setItem('litegame_token', data.token);
          }
        }
        
        if (rememberMe) {
          localStorage.setItem('litegame_saved_username', username);
        } else {
          localStorage.removeItem('litegame_saved_username');
        }
        navigate('/', { replace: true });
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const colors = {
    card: isDark ? 'bg-[#1C1C1E]' : 'bg-white',
    textMain: isDark ? 'text-white' : 'text-[#1A1A1A]',
    textSub: 'text-gray-400',
    inputBg: isDark ? 'bg-white/5' : 'bg-gray-50',
    inputText: isDark ? 'text-white' : 'text-[#1A1A1A]',
    button: isDark ? 'bg-white text-black hover:bg-gray-200' : 'bg-[#1A1A1A] text-white hover:bg-black',
  };

  return (
    <div className={`fixed inset-0 z-[100] overflow-y-auto flex flex-col ${isDark ? 'bg-[var(--app-bg)] text-white' : 'bg-[#F5F6F8] text-[#1A1A1A]'}`}>
      <div className="flex-1 flex items-center justify-center px-6 py-12">
        <div className={`w-full max-w-sm rounded-[40px] shadow-sm p-8 space-y-8 animate-in fade-in zoom-in-95 duration-500 ${colors.card} border border-black/5 dark:border-white/5`}>
          <div className="text-center space-y-3">
            <div className="w-20 h-20 rounded-[28px] bg-blue-600 shadow-xl shadow-blue-500/30 flex items-center justify-center mx-auto mb-6 text-white">
              <Gamepad2 size={40} strokeWidth={2.5} />
            </div>
            <h2 className={`text-2xl font-black tracking-tighter ${colors.textMain}`}>
              {isRegister ? '加入 LITE GAME' : '欢迎回来'}
            </h2>
            <p className={`text-sm font-bold tracking-tight ${colors.textSub}`}>
              {isRegister ? '开启您的云端游戏体验' : '登录以同步您的存档与偏好'}
            </p>
          </div>

          {error && (
            <div className={`p-4 rounded-2xl text-[13px] font-bold text-center animate-in slide-in-from-top-2 ${error.includes('成功') ? 'bg-green-500/10 text-green-500' : 'bg-red-500/10 text-red-500'}`}>
              {error}
            </div>
          )}

          <form key={isRegister ? 'register-form' : 'login-form'} onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-3">
              <div className="relative group">
                <div className={`absolute left-4 top-1/2 -translate-y-1/2 transition-colors ${colors.textSub}`}><User className="w-5 h-5" /></div>
                <input type="text" className={`w-full pl-12 pr-4 py-4 border-none rounded-2xl placeholder:text-gray-500 font-bold text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50 transition-all ${colors.inputBg} ${colors.inputText}`} placeholder="用户名" value={username} onChange={(e) => setUsername(e.target.value)} required />
              </div>
              <div className="relative group">
                <div className={`absolute left-4 top-1/2 -translate-y-1/2 transition-colors ${colors.textSub}`}><Lock className="w-5 h-5" /></div>
                <input type="password" className={`w-full pl-12 pr-4 py-4 border-none rounded-2xl placeholder:text-gray-500 font-bold text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50 transition-all ${colors.inputBg} ${colors.inputText}`} placeholder="密码" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </div>
            </div>

            {!isRegister && (
              <div className="flex items-center gap-2 px-1">
                <input type="checkbox" id="rememberMe" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} className={`w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 transition-colors ${isDark ? 'bg-white/5 border-white/10' : 'bg-white'}`} />
                <label htmlFor="rememberMe" className={`text-sm font-bold select-none cursor-pointer ${colors.textSub}`}>记住我的身份</label>
              </div>
            )}

            <button type="submit" disabled={loading} className={`w-full font-black text-sm py-4 rounded-2xl transition-all active:scale-95 flex items-center justify-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed shadow-xl shadow-black/5 ${colors.button}`}>
              {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <>{isRegister ? '立即加入' : '开启游戏'}<ArrowRight className="w-5 h-5" /></>}
            </button>
          </form>

          {/* 核心修复：注册开关联动UI */}
          {regEnabled ? (
             <div className="text-center pt-2">
               <button type="button" onClick={() => { setIsRegister(!isRegister); setError(''); }} className={`text-sm font-black transition-colors hover:opacity-80 ${colors.textSub} uppercase tracking-tighter`}>
                 {isRegister ? '已有账号？点此登录' : '没有账号？创建一个'}
               </button>
             </div>
          ) : (
             !isRegister && (
                <div className="text-center pt-2">
                  <span className="text-xs font-bold text-gray-400 bg-gray-100 dark:bg-white/5 px-3 py-1.5 rounded-full">系统管理员已关闭新用户注册</span>
                </div>
             )
          )}

          {/* Capacitor 原生端专属：服务器配置按钮 */}
          {isCapacitor() && (
            <div className="text-center pt-3 border-t border-black/5 dark:border-white/5">
              <button
                type="button"
                onClick={() => setShowServerModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-blue-50 dark:bg-white/5 text-blue-600 dark:text-blue-400 text-xs font-bold hover:opacity-80 active:scale-95 transition-all border border-blue-200 dark:border-white/10"
              >
                <Server size={13} />
                <span>服务器: {getServerUrl() || '未配置'}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Capacitor 原生端：服务器配置弹窗 */}
      {isCapacitor() && (
        <ServerConfigModal
          isOpen={showServerModal}
          onClose={() => setShowServerModal(false)}
          onSuccess={() => {
            setShowServerModal(false);
            loadPublicSettings();
          }}
          forceRequire={!hasServerConfig()}
        />
      )}
    </div>
  );
};

export default Login;