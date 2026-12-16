import React, { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Outlet } from 'react-router-dom';
import Home from './components/Home';
const loadChat = () => import('./components/Chatroom');
const loadAssistant = () => import('./components/Assistant');
const loadProfile = () => import('./components/Profile');
const Chatroom = React.lazy(loadChat);
const Assistant = React.lazy(loadAssistant);
const Profile = React.lazy(loadProfile);
const Login = React.lazy(() => import('./components/Login'));
import Layout from './components/Layout';
import ToastContainer from './components/Toast';
import { AuthProvider, useAuth } from './hooks/useAuth';

function MainLayout() {
  const { user } = useAuth();
  useEffect(() => {
    if (!user || navigator.connection?.saveData) return;
    const preload = () => {
      const pages = [loadChat, loadProfile];
      if (user.role === 'admin') pages.push(loadAssistant);
      Promise.allSettled(pages.map(load => load()));
    };
    if (window.requestIdleCallback) {
      const id = window.requestIdleCallback(preload, { timeout: 1800 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = setTimeout(preload, 400);
    return () => clearTimeout(timer);
  }, [user?.id, user?.role]);

  return <Layout><React.Suspense fallback={null}><Outlet /></React.Suspense></Layout>;
}

function App() {
  useEffect(() => {
    const updateTheme = () => {
      const savedTheme = localStorage.getItem('litegame_app_theme') || 'light';
      document.documentElement.setAttribute('data-theme', savedTheme);
      if (savedTheme !== 'light') {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
    };

    updateTheme();

    window.addEventListener('theme-change', updateTheme);
    window.addEventListener('storage', updateTheme);

    return () => {
      window.removeEventListener('theme-change', updateTheme);
      window.removeEventListener('storage', updateTheme);
    };
  }, []);

  return (
    <AuthProvider>
      <BrowserRouter future={{ v7_startTransition: true }}>
        <ToastContainer />
        <div className="min-h-screen bg-[var(--app-bg)] text-gray-900 dark:text-white transition-colors duration-200">
          <Routes>
            <Route path="/login" element={<React.Suspense fallback={<div className="app-surface h-screen" />}><Login /></React.Suspense>} />
            <Route element={<MainLayout />}>
              <Route path="/" element={<Home />} />
              <Route path="/chat" element={<Chatroom />} />
              <Route path="/assistant" element={<Assistant />} />
              <Route path="/me" element={<Profile />} />
            </Route>
          </Routes>
        </div>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
