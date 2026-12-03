import React, { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Outlet } from 'react-router-dom';
import Home from './components/Home';
import Chatroom from './components/Chatroom';
import Profile from './components/Profile';
import Login from './components/Login';
import Layout from './components/Layout';
import ToastContainer from './components/Toast';
import { AuthProvider } from './hooks/useAuth';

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
      <BrowserRouter>
        <ToastContainer />
        <div className="min-h-screen bg-[var(--app-bg)] text-gray-900 dark:text-white transition-colors duration-200">
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<Layout><Outlet /></Layout>}>
              <Route path="/" element={<Home />} />
              <Route path="/chat" element={<Chatroom />} />
              <Route path="/me" element={<Profile />} />
            </Route>
          </Routes>
        </div>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
