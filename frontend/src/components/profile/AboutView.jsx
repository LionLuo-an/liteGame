import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Gamepad2 } from 'lucide-react';

const AboutView = ({ isDark }) => {
  const [previewImage, setPreviewImage] = useState(null);
  const [version, setVersion] = useState('v1.0.0');

  useEffect(() => {
    fetch('/api/public/version')
      .then(res => res.json())
      .then(data => {
        if (data && data.version) {
          setVersion(`v${data.version}`);
        }
      })
      .catch(() => console.log("Failed to fetch version"));
  }, []);

  return (
    <div className="p-5 flex flex-col items-center pt-10">
      {/* 尝试加载 ICON.PNG，如果加载失败则回退显示原版 Gamepad2 蓝色图标 */}
      <img
        src="/ICON.PNG"
        alt="Logo"
        className="w-24 h-24 rounded-[32px] shadow-2xl shadow-black/10 mb-6 object-cover"
        onError={(e) => {
          e.target.style.display = 'none';
          e.target.nextElementSibling.style.display = 'flex';
        }}
      />
      <div className="hidden w-24 h-24 rounded-[32px] bg-blue-600 shadow-2xl shadow-blue-500/30 items-center justify-center text-white mb-6">
        <Gamepad2 size={48} strokeWidth={2.5} />
      </div>

      <h3 className="text-2xl font-black tracking-tighter mb-1">轻游戏</h3>
      <p className="text-sm font-bold text-gray-400 mb-8 uppercase tracking-widest">{version}</p>

      <div className="w-full max-w-sm space-y-6">
        {/* 简介 */}
        <div className={`p-5 rounded-[24px] space-y-3 ${isDark ? 'bg-white/5' : 'bg-white border border-black/5'}`}>
          <h4 className="font-bold">简介</h4>
          <p className="text-[13px] leading-relaxed text-gray-500 dark:text-gray-400 font-medium">
            支持多端存档同步和离线缓存的轻量级私人游戏 platform。旨在提供纯净、流畅的云端游戏体验。
          </p>
          <div className="pt-2 border-t border-black/5 dark:border-white/5">
            <div className="text-xs font-bold text-gray-400 mb-1.5">支持游戏类型</div>
            <div className="flex flex-wrap gap-1.5">
              {['HTML5 网页', 'Adobe Flash (Ruffle)', 'PS1', 'GBA', 'NDS', 'FC (NES)', 'SFC (SNES)', '街机 Arcade/MAME', '世嘉土星', '世嘉 MD/32X/CD', '3DO', 'PC Engine', 'Virtual Boy', 'GBC', 'GB', '万代 WS', 'SNK NGP', '雅达利'].map((type) => (
                <span key={type} className={`px-2 py-0.5 text-[11px] font-semibold rounded-md ${isDark ? 'bg-white/10 text-gray-300' : 'bg-gray-100 text-gray-600'}`}>
                  {type}
                </span>
              ))}
            </div>
          </div>
          <div className="pt-2 border-t border-black/5 dark:border-white/5">
            <div className="text-xs font-bold text-gray-400 mb-1">致谢与开源说明</div>
            <p className="text-[12px] leading-relaxed text-gray-500 dark:text-gray-400 font-medium">
              复古游戏模拟器引擎集成自开源项目 <span className="font-semibold text-blue-500">EmulatorJS</span> 与 <span className="font-semibold text-blue-500">Ruffle</span> (Flash)，底层基于 WebAssembly、Rust 及 RetroArch 开源核心驱动。
            </p>
          </div>
        </div>

        {/* 开发者信息 */}
        <div className={`p-5 rounded-[24px] flex justify-between items-center ${isDark ? 'bg-white/5' : 'bg-white border border-black/5'}`}>
          <span className="font-bold text-gray-400">开发者</span>
          <span className="font-bold">落地长安</span>
        </div>

        {/* 赞赏支持 */}
        <div className={`p-5 rounded-[24px] ${isDark ? 'bg-white/5' : 'bg-white border border-black/5'}`}>
          <h4 className="font-bold mb-3 text-center">赞赏支持</h4>
          <p className="text-xs text-center mb-5 text-gray-500 dark:text-gray-400 font-medium">如果觉得好用，可以请作者喝杯咖啡 ☕</p>
          <div className="flex justify-center gap-6">
            <div
              className="flex flex-col items-center cursor-pointer hover:opacity-80 transition-opacity active:scale-95"
              onClick={() => setPreviewImage('/alipay.png')}
            >
              <img
                src="/alipay.png"
                alt="支付宝"
                className="w-20 h-20 rounded-2xl shadow-sm object-cover border border-black/5 dark:border-white/5"
                onError={(e) => e.target.style.display = 'none'}
              />
              <span className="text-[11px] mt-2 font-bold text-gray-400">支付宝</span>
            </div>
            <div
              className="flex flex-col items-center cursor-pointer hover:opacity-80 transition-opacity active:scale-95"
              onClick={() => setPreviewImage('/wechat.png')}
            >
              <img
                src="/wechat.png"
                alt="微信"
                className="w-20 h-20 rounded-2xl shadow-sm object-cover border border-black/5 dark:border-white/5"
                onError={(e) => e.target.style.display = 'none'}
              />
              <span className="text-[11px] mt-2 font-bold text-gray-400">微信</span>
            </div>
          </div>
        </div>

        <div className="text-center pt-8 pb-4">
          <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 opacity-50">© 2026 LITE GAME. MIT License.</p>
        </div>
      </div>

      {/* 二维码大图预览弹窗 */}
      {previewImage && createPortal(
        <div
          className="fixed inset-0 z-[9999] bg-black/80 backdrop-blur-sm flex items-center justify-center p-6 animate-in fade-in duration-200"
          onClick={() => setPreviewImage(null)}
        >
          <div className="relative max-w-xs w-full animate-in zoom-in-95 duration-200">
            <img
              src={previewImage}
              alt="收款码"
              className="w-full rounded-[32px] shadow-2xl"
            />
            <button
              className="absolute -bottom-14 left-1/2 -translate-x-1/2 text-white/50 hover:text-white text-xs font-bold tracking-widest uppercase transition-colors whitespace-nowrap"
              onClick={() => setPreviewImage(null)}
            >
              点击任意处关闭
            </button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default AboutView;
