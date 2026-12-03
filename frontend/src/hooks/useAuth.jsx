import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';

// 创建认证上下文
const AuthContext = createContext(null);

// 前置迁移旧版本地存储数据
const migrateOldLocalStorage = () => {
    try {
        const migrations = {
            'user': 'litegame_user',
            'token': 'litegame_token',
            'app_theme': 'litegame_app_theme',
            'saved_username': 'litegame_saved_username',
            'recent_games_list': 'litegame_recent_games_list'
        };

        for (const oldKey in migrations) {
            const newKey = migrations[oldKey];
            const oldValue = localStorage.getItem(oldKey);
            if (oldValue !== null) {
                // 只有当新键不存在时才迁移，防止覆盖新数据
                if (localStorage.getItem(newKey) === null) {
                    localStorage.setItem(newKey, oldValue);
                }
                localStorage.removeItem(oldKey);
            }
        }

        // 清理临时缓存
        localStorage.removeItem('cache_categories_list');
        localStorage.removeItem('cache_games_list');
        localStorage.removeItem('cache_games_stats');
        localStorage.removeItem('cache_categories_stats');
    } catch (e) {
        console.error("Failed to migrate old localStorage", e);
    }
};

migrateOldLocalStorage();

/**
 * 认证状态提供者
 * 包装应用以提供全局认证状态
 */
export function AuthProvider({ children }) {
    // 从 localStorage 恢复初始状态
    const [user, setUser] = useState(() => {
        const storedUser = localStorage.getItem('litegame_user');
        return storedUser ? JSON.parse(storedUser) : null;
    });
    const [loading, setLoading] = useState(true);
    const [isAuthenticated, setIsAuthenticated] = useState(() => {
        return !!localStorage.getItem('litegame_user');
    });

    /**
     * 验证当前登录状态
     */
    const checkAuth = useCallback(async () => {
        // 🌟 新增拦截：如果本地连 user 缓存都没有，说明根本没登录过或已退出
        // 直接跳过验证请求，完美避免控制台报 401 错误
        const savedUser = localStorage.getItem('litegame_user');
        if (!savedUser) {
            setUser(null);
            setIsAuthenticated(false);
            setLoading(false);
            return; // 提前结束，不发网络请求
        }

        // 如果本地有用户信息，先不设为 loading，静默更新
        if (!user) setLoading(true);
        
        try {
            const token = localStorage.getItem('litegame_token');
            const headers = {};
            if (token) {
                headers['Authorization'] = `Bearer ${token}`;
            }

            const response = await fetch('/api/auth/verify', {
                credentials: 'include',
                headers: headers
            });

            if (response.ok) {
                const data = await response.json();
                if (data.authenticated) {
                    setUser(data.user);
                    setIsAuthenticated(true);
                    localStorage.setItem('litegame_user', JSON.stringify(data.user));
                    if (data.token) {
                        localStorage.setItem('litegame_token', data.token);
                    }
                } else {
                    // 静默校验失败：用户未登录或 Session 已过期
                    setUser(null);
                    setIsAuthenticated(false);
                    localStorage.removeItem('litegame_user');
                    localStorage.removeItem('litegame_token');
                }
            } else {
                // 如果是服务器 500 等错误，保持当前状态，不强制登出
                console.warn(`Auth check returned non-ok status: ${response.status}`);
            }
        } catch (error) {
            console.error('Auth check failed (network error):', error);
            // 网络错误时不清除本地缓存
        } finally {
            setLoading(false);
        }
    }, []);

    /**
     * 登出
     */
    const logout = useCallback(async (navigateFn) => {
        try {
            await fetch('/api/auth/logout', {
                method: 'POST',
                credentials: 'include'
            });
        } catch (error) {
            console.error('Logout failed:', error);
        } finally {
            localStorage.removeItem('litegame_user');
            localStorage.removeItem('litegame_token');
            setUser(null);
            setIsAuthenticated(false);
            // 🌟 修复：检查 navigateFn 是否真的为函数，防止 onClick={logout} 传入 event 对象导致报错
            if (typeof navigateFn === 'function') {
                navigateFn('/login');
            }
        }
    }, []);

    /**
     * 更新用户信息
     */
    const updateUser = useCallback((newUser) => {
        setUser(newUser);
        localStorage.setItem('litegame_user', JSON.stringify(newUser));
    }, []);

    /**
     * 显示设置登录成功状态
     */
    const setLoginState = useCallback((userData, token) => {
        setUser(userData);
        setIsAuthenticated(true);
        localStorage.setItem('litegame_user', JSON.stringify(userData));
        if (token) {
            localStorage.setItem('litegame_token', token);
        }
    }, []);

    /**
     * 带认证信息的请求包装器
     */
    const fetchWithAuth = useCallback(async (url, options = {}) => {
        const token = localStorage.getItem('litegame_token');
        const authHeaders = {};
        if (token) {
            authHeaders['Authorization'] = `Bearer ${token}`;
        }

        const defaultOptions = {
            credentials: 'include',
            headers: {
                'Content-Type': 'application/json',
                ...authHeaders
            },
        };
        
        // 如果 body 是 FormData，不要设 Content-Type，让浏览器自动设 boundary
        if (options.body instanceof FormData) {
            delete defaultOptions.headers['Content-Type'];
        }

        const finalOptions = {
            ...defaultOptions,
            ...options,
            headers: {
                ...defaultOptions.headers,
                ...options.headers,
            },
        };

        const response = await fetch(url, finalOptions);
        
        if (response.status === 401) {
            // 认证过期，处理登出
            logout();
        }
        
        return response;
    }, [logout]);

    // 组件挂载时自动检查登录状态，并记录初始本地缓存的 key
    useEffect(() => {
        if (!window.__initialLocalStorageKeys) {
            const keys = [];
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (key) keys.push(key);
            }
            window.__initialLocalStorageKeys = keys;
        }
        checkAuth();
    }, [checkAuth]);

    useEffect(() => {
        if (!isAuthenticated) return;

        const intervalMs = 30 * 60 * 1000;
        const id = setInterval(() => {
            if (document.visibilityState !== 'visible') return;
            checkAuth();
        }, intervalMs);

        const onVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                checkAuth();
            }
        };
        document.addEventListener('visibilitychange', onVisibilityChange);

        return () => {
            clearInterval(id);
            document.removeEventListener('visibilitychange', onVisibilityChange);
        };
    }, [isAuthenticated, checkAuth]);

    const value = {
        user,
        loading,
        isAuthenticated,
        checkAuth,
        logout,
        updateUser,
        setLoginState,
        fetchWithAuth
    };

    return (
        <AuthContext.Provider value={value}>
            {children}
        </AuthContext.Provider>
    );
}

/**
 * 使用认证上下文的 Hook
 */
export function useAuth() {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error('useAuth must be used within an AuthProvider');
    }
    return context;
}

export default AuthProvider;
