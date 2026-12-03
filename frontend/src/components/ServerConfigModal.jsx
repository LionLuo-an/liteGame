import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Server, Wifi, CheckCircle2, AlertCircle, Loader2, X, RefreshCw } from 'lucide-react';
import {
  getServerConfig,
  setServerConfig,
  buildServerUrl,
  parseServerUrl,
  verifyServerConnection,
  DEFAULT_PORT,
  DEFAULT_HOST
} from '../utils/serverConfig';

export default function ServerConfigModal({ isOpen, onClose, onSuccess, forceRequire = false }) {
  const [host, setHost] = useState(DEFAULT_HOST);
  const [port, setPort] = useState(DEFAULT_PORT);
  const [useHttps, setUseHttps] = useState(false);
  const [testState, setTestState] = useState({ status: 'idle', message: '' }); // 'idle' | 'testing' | 'success' | 'error'
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const config = getServerConfig();
      if (config && config.serverUrl) {
        const [parsedHost, parsedPort, parsedHttps] = parseServerUrl(config.serverUrl);
        setHost(parsedHost || DEFAULT_HOST);
        setPort(parsedPort !== undefined ? parsedPort : (parsedHttps ? '' : DEFAULT_PORT));
        setUseHttps(Boolean(parsedHttps));
      } else {
        setHost(DEFAULT_HOST);
        setPort(DEFAULT_PORT);
        setUseHttps(false);
      }
      setTestState({ status: 'idle', message: '' });
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const currentPreviewUrl = buildServerUrl(host, port, useHttps);

  const handleHostChange = (e) => {
    let val = e.target.value;
    if (val.startsWith('https://')) {
      setUseHttps(true);
      val = val.substring(8);
    } else if (val.startsWith('http://')) {
      setUseHttps(false);
      val = val.substring(7);
    }
    setHost(val);
    setTestState({ status: 'idle', message: '' });
  };

  const handlePortChange = (e) => {
    const val = e.target.value;
    setPort(val);
    setTestState({ status: 'idle', message: '' });
  };

  const handleCheckboxChange = (e) => {
    const checked = e.target.checked;
    setUseHttps(checked);
    setTestState({ status: 'idle', message: '' });
  };

  // 测试服务器连通性（用户指定协议直接测试，不进行复杂的自适应或自动跳转）
  const handleTestConnection = async () => {
    if (!host.trim()) {
      setTestState({ status: 'error', message: '请先输入服务器地址' });
      return;
    }
    const targetUrl = currentPreviewUrl;
    if (!targetUrl) {
      setTestState({ status: 'error', message: '无效的服务器地址' });
      return;
    }

    setTestState({ status: 'testing', message: '正在探测服务器...' });

    try {
      const res = await verifyServerConnection(targetUrl);
      if (res.ok) {
        setTestState({
          status: 'success',
          message: `连接成功！轻游戏服务正常在线 (${targetUrl})`
        });
      } else {
        setTestState({
          status: 'error',
          message: `连接失败 (HTTP 状态码: ${res.status})`
        });
      }
    } catch (err) {
      setTestState({
        status: 'error',
        message: '无法连接到该地址，请检查网络、端口或连接协议是否匹配'
      });
    }
  };

  // 保存配置
  const handleSave = () => {
    if (!host.trim()) {
      setTestState({ status: 'error', message: '服务器地址不能为空' });
      return;
    }

    setIsSaving(true);
    const finalUrl = currentPreviewUrl;
    setServerConfig({
      host: host.trim(),
      port: (port || '').trim(),
      useHttps,
      serverUrl: finalUrl
    });

    setTimeout(() => {
      setIsSaving(false);
      if (onSuccess) {
        onSuccess(finalUrl);
      } else {
        if (onClose) onClose();
      }
    }, 200);
  };

  const handleResetDefaults = () => {
    setHost(DEFAULT_HOST);
    setPort(DEFAULT_PORT);
    setUseHttps(false);
    setTestState({ status: 'idle', message: '' });
  };

  return createPortal(
    <div 
      className="fixed inset-0 z-[300] bg-black/60 backdrop-blur-sm flex items-center justify-center p-5 animate-in fade-in duration-200 cursor-pointer"
      onClick={(e) => {
        if (!forceRequire && e.target === e.currentTarget && onClose) {
          onClose();
        }
      }}
    >
      <div 
        className="w-full max-w-md rounded-[32px] shadow-2xl bg-white dark:bg-[#1C1C1E] text-gray-900 dark:text-white animate-in zoom-in-95 duration-300 border border-black/5 dark:border-white/5 relative overflow-hidden cursor-default"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-6 pb-4 border-b border-black/5 dark:border-white/5 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-blue-600/10 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
              <Server size={20} />
            </div>
            <div>
              <h3 className="font-black text-lg">服务器连接配置</h3>
              <p className="text-xs text-gray-400 font-medium">配置轻游戏后端服务地址与端口</p>
            </div>
          </div>
          {!forceRequire && (
            <button
              onClick={onClose}
              className="text-gray-400 hover:text-gray-600 active:scale-90 transition-all p-1"
            >
              <X size={20} />
            </button>
          )}
        </div>

        {/* Content */}
        <div className="p-6 space-y-4">
          {/* Dual Inputs: Host & Port */}
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-gray-500 dark:text-gray-400 mb-1.5">
                服务器地址 / 域名 / IP
              </label>

              <div className="relative flex items-center">
                <span className="absolute left-3.5 text-xs font-mono font-bold text-gray-400 select-none">
                  {useHttps ? 'https://' : 'http://'}
                </span>
                <input
                  type="text"
                  value={host}
                  onChange={handleHostChange}
                  placeholder={useHttps ? "例如 nas.example.com" : "例如 192.168.1.100 或 nas.local"}
                  className={`w-full ${useHttps ? 'pl-20' : 'pl-[4.5rem]'} pr-4 py-3 rounded-2xl bg-gray-50 dark:bg-white/5 border border-black/5 dark:border-white/10 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500 transition-all placeholder:text-gray-400 font-mono`}
                />
              </div>

              {/* 输入框下方勾选框：让用户自己选择，勾选就是 https */}
              <div className="mt-2.5">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={useHttps}
                    onChange={handleCheckboxChange}
                    className="w-4 h-4 rounded border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500 accent-blue-600 cursor-pointer"
                  />
                  <span className="text-xs font-medium text-gray-700 dark:text-gray-300">
                    使用 HTTPS 安全连接 (勾选为 https://，不勾选为 http://)
                  </span>
                </label>
              </div>
            </div>

            <div>
              <div className="flex justify-between items-center mb-1.5">
                <label className="block text-xs font-bold text-gray-500 dark:text-gray-400">
                  {useHttps ? '端口号 (可选，默认 443 免填)' : '端口号 (默认 8666)'}
                </label>
                <button
                  type="button"
                  onClick={handleResetDefaults}
                  className="text-[11px] text-blue-500 hover:underline flex items-center gap-1"
                >
                  <RefreshCw size={11} /> 恢复默认
                </button>
              </div>
              <input
                type="text"
                value={port}
                onChange={handlePortChange}
                placeholder={useHttps ? "留空即默认443，或输入自定义端口如 8443" : "8666"}
                className="w-full px-4 py-3 rounded-2xl bg-gray-50 dark:bg-white/5 border border-black/5 dark:border-white/10 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500 transition-all placeholder:text-gray-400 font-mono"
              />
            </div>
          </div>

          {/* Spliced URL Preview */}
          <div className="p-3.5 rounded-2xl bg-gray-100/70 dark:bg-white/5 border border-black/5 dark:border-white/5 space-y-1">
            <div className="text-[11px] font-bold text-gray-400 uppercase tracking-wider flex items-center gap-1.5">
              <Wifi size={12} /> 自动拼接完整地址
            </div>
            <div className="text-xs font-mono font-bold text-blue-600 dark:text-blue-400 break-all select-all">
              {currentPreviewUrl || '请输入有效的地址与端口'}
            </div>
          </div>

          {/* Test State Badge */}
          {testState.status !== 'idle' && (
            <div
              className={`p-3.5 rounded-2xl text-xs font-bold flex items-center gap-2 animate-in fade-in duration-200 ${
                testState.status === 'testing'
                  ? 'bg-blue-500/10 text-blue-500'
                  : testState.status === 'success'
                  ? 'bg-green-500/10 text-green-600 dark:text-green-400'
                  : 'bg-red-500/10 text-red-500'
              }`}
            >
              {testState.status === 'testing' && <Loader2 size={16} className="animate-spin shrink-0" />}
              {testState.status === 'success' && <CheckCircle2 size={16} className="shrink-0" />}
              {testState.status === 'error' && <AlertCircle size={16} className="shrink-0" />}
              <span className="flex-1">{testState.message}</span>
            </div>
          )}

          {/* Action Buttons */}
          <div className="pt-2 flex gap-3">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testState.status === 'testing'}
              className="flex-1 py-3.5 rounded-2xl bg-gray-100 dark:bg-white/10 text-gray-800 dark:text-white font-bold text-sm active:scale-95 transition-all flex items-center justify-center gap-1.5 hover:bg-gray-200 dark:hover:bg-white/15 disabled:opacity-50"
            >
              {testState.status === 'testing' ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  <span>探测中...</span>
                </>
              ) : (
                '测试连接'
              )}
            </button>

            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className="flex-1 py-3.5 rounded-2xl bg-blue-600 text-white font-bold text-sm shadow-lg shadow-blue-600/30 active:scale-95 transition-all flex items-center justify-center gap-1.5 hover:bg-blue-500 disabled:opacity-50"
            >
              {isSaving ? <Loader2 size={16} className="animate-spin" /> : '保存并连接'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
