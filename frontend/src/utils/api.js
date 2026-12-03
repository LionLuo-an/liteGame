/**
 * 统一 API 请求工具
 * 认证通过 httpOnly Cookie 自动携带（credentials: 'include'）
 */

/**
 * 发起认证请求
 * @param {string} url 请求地址
 * @param {Object} options fetch 选项
 * @returns {Promise<Response>}
 */
export async function apiRequest(url, options = {}) {
    const token = localStorage.getItem('litegame_token');
    const authHeaders = token ? { 'Authorization': `Bearer ${token}` } : {};

    const config = {
        ...options,
        credentials: 'include',
        cache: 'no-store',
        headers: {
            'Content-Type': 'application/json',
            ...authHeaders,
            ...options.headers,
        }
    };

    return fetch(url, config);
}

/**
 * 发起 GET 请求
 */
export async function apiGet(url, options = {}) {
    return apiRequest(url, { ...options, method: 'GET' });
}

/**
 * 发起 POST 请求
 */
export async function apiPost(url, data, options = {}) {
    return apiRequest(url, {
        ...options,
        method: 'POST',
        body: JSON.stringify(data)
    });
}

/**
 * 发起 PUT 请求
 */
export async function apiPut(url, data, options = {}) {
    return apiRequest(url, {
        ...options,
        method: 'PUT',
        body: JSON.stringify(data)
    });
}

/**
 * 发起 DELETE 请求
 */
export async function apiDelete(url, options = {}) {
    return apiRequest(url, { ...options, method: 'DELETE' });
}

import { buildFullUrl } from './serverConfig';

/**
 * 🌟 核心：获取附带认证 Token 与远程服务器前缀的媒体资源 URL
 * 完美支持 Web 端以及 Capacitor 原生安卓端，解决 401 破图与相对路径跨源寻址问题
 */
export function getMediaUrl(url) {
    if (!url || typeof url !== 'string') return url || '';
    if (url.startsWith('data:') || url.startsWith('blob:')) return url;
    return buildFullUrl(url);
}

export const getAuthenticatedUrl = getMediaUrl;

export default apiRequest;
