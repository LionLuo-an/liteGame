import React, { useState, useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Home, MessageSquare, User, Gamepad2, Loader2 } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';

const Layout = ({ children }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, loading } = useAuth(); // 获取当前登录状态
  const scrollRef = useRef(null);
  const scrollPositionsRef = useRef(new Map());
  const currentPathKey = location.pathname + location.search;
  const lastPathRef = useRef(currentPathKey);

  const isActive = (path) => {
    return location.pathname === path;
  };

  // 主题状态管理
  const [theme, setTheme] = useState(localStorage.getItem('litegame_app_theme') || 'light');
  const isDark = theme !== 'light';

  // --- 核心修复：全局未登录拦截 ---
  useEffect(() => {
    if (!loading && !user) {
      navigate('/login', { replace: true });
    }
  }, [user, loading, navigate]);

  useEffect(() => {
    const titles = {
      '/': '轻游戏',
      '/chat': '社区',
      '/me': '我的'
    };
    if (titles[location.pathname]) {
      document.title = titles[location.pathname];
    }
  }, [location.pathname]);

  useEffect(() => {
    const handleStorage = () => setTheme(localStorage.getItem('litegame_app_theme') || 'light');
    window.addEventListener('storage', handleStorage);
    window.addEventListener('theme-change', handleStorage);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('theme-change', handleStorage);
    };
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const prevPath = lastPathRef.current;
    if (prevPath) {
      scrollPositionsRef.current.set(prevPath, el.scrollTop);
    }

    let nextTop = scrollPositionsRef.current.get(currentPathKey) ?? 0;
    el.scrollTop = nextTop;
    lastPathRef.current = currentPathKey;
  }, [currentPathKey]);

  // 如果正在检查状态，显示加载动画，防止身份未确定前触发子组件的 API 请求
  if (loading) {
    return (
      <div className={`flex items-center justify-center h-screen ${isDark ? 'bg-black text-white' : 'bg-[#F5F6F8] text-[#1A1A1A]'}`}>
        <Loader2 className="w-8 h-8 text-blue-500 animate-spin" />
      </div>
    );
  }

  // 如果未登录，不渲染 Layout 核心内容，避免一闪而过
  if (!user) return null; 

  const NavItem = ({ to, icon, label, active }) => (
    <Link
      to={to}
      className={`flex flex-col items-center gap-1 w-16 transition-all duration-300 ${
        active 
          ? (isDark ? 'text-white' : 'text-[#1A1A1A]') 
          : (isDark ? 'text-gray-500' : 'text-[#8E8E93]')
      } active:opacity-60`}
    >
      <div className={`p-1 rounded-xl transition-colors ${active && (isDark ? 'bg-white/10' : 'bg-black/5')}`}>
        {React.cloneElement(icon, {
          strokeWidth: active ? 2.5 : 2,
          size: 24,
        })}
      </div>
      <span className={`text-[10px] font-bold ${active ? 'opacity-100' : 'opacity-80'}`}>{label}</span>
    </Link>
  );

  return (
    <div className={`flex flex-col h-screen select-none transition-colors duration-300 ${isDark ? 'bg-[var(--app-bg)] text-white' : 'bg-[#F5F6F8] text-[#1A1A1A]'}`}>
      <div className="flex-1 overflow-y-auto relative scroll-smooth no-scrollbar" ref={scrollRef}>
        {children}
      </div>
      <nav className={`backdrop-blur-xl border-t flex justify-around pt-3 pb-safe-bottom px-4 z-30 transition-all duration-300 ${
        isDark ? 'bg-[var(--theme-nav-bg)] border-[var(--theme-border)]' : 'bg-white/80 border-black/5'
      }`}>
        <NavItem to="/" icon={<Gamepad2 />} label="游戏" active={isActive('/')} />
        <NavItem to="/chat" icon={<MessageSquare />} label="社区" active={isActive('/chat')} />
        <NavItem to="/me" icon={<User />} label="我的" active={isActive('/me')} />
      </nav>
    </div>
  );
};

export default Layout;