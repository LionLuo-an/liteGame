import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { X, ArrowLeft, Loader2, Plus, ChevronRight, LayoutTemplate } from 'lucide-react';
import { showToast } from '../Toast';

const PathPicker = ({ library = false, assistant = false, isOpen, onClose, onConfirm, fetchWithAuth, isDark }) => {
  const [currentPath, setCurrentPath] = useState('');
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(false);
  const [rootPaths, setRootPaths] = useState([]);

  const browse = useCallback(async (targetPath = '') => {
    setLoading(true);
    try {
      const query = '?' + new URLSearchParams({ path: targetPath, ...(library ? { library: '1' } : {}), ...(assistant ? { assistant: '1' } : {}) });
      const res = await fetchWithAuth(`/api/admin/accessible-paths/browse${query}`);
      if (res.ok) {
        const data = await res.json();
        setEntries(data.entries || []);
        setCurrentPath(data.current_path || '');
        if (!data.current_path) {
          setRootPaths((data.entries || []).map(e => e.path));
        }
      } else {
        showToast.error("读取目录失败");
      }
    } catch (e) {
      showToast.error("请求失败");
    } finally {
      setLoading(false);
    }
  }, [fetchWithAuth, library, assistant]);

  useEffect(() => {
    if (isOpen) browse('');
  }, [isOpen, browse]);

  const goBack = () => {
    if (!currentPath) return;
    if (rootPaths.includes(currentPath)) {
      browse('');
    } else {
      // 获取父级目录
      const parts = currentPath.split(/[/\\]/);
      parts.pop();
      const parent = parts.join('/') || '/';
      browse(parent);
    }
  };

  if (!isOpen) return null;

  return createPortal(
    <div 
      className="fixed inset-0 z-[300] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200 cursor-pointer"
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) {
          onClose();
        }
      }}
    >
      <div 
        className={`w-full max-w-2xl rounded-[32px] shadow-2xl flex flex-col max-h-[85vh] overflow-hidden border border-black/5 dark:border-white/5 cursor-default ${isDark ? 'bg-[#1C1C1E] text-white' : 'bg-white text-gray-900'}`}
        onClick={(e) => e.stopPropagation()}
      >

        {/* Header */}
        <div className="p-6 border-b border-black/5 dark:border-white/5 flex-shrink-0">
          <div className="flex justify-between items-center mb-2">
            <h3 className="text-xl font-black">{assistant ? '选择游戏目录或授权目录' : '选择授权目录'}</h3>
            <button onClick={onClose} className="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/5 transition-all">
              <X size={24} />
            </button>
          </div>
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">点击目录进入下一层，点击确定完成选择</p>
        </div>

        {/* Path Info & Actions */}
        <div className={`px-6 py-3 border-b flex items-center justify-between flex-shrink-0 ${isDark ? 'bg-white/5 border-white/5' : 'bg-gray-50 border-black/5'}`}>
          <div className="flex items-center gap-2 overflow-hidden flex-1 mr-4">
            <span className="text-xs font-black text-gray-400 whitespace-nowrap">当前路径:</span>
            <span className="text-sm font-bold truncate">{currentPath || '（根目录）'}</span>
          </div>
          <button onClick={() => browse(currentPath)} className="p-2 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 text-gray-400">
            <LayoutTemplate size={18} />
          </button>
        </div>

        {/* Content Area */}
        <div className="flex-1 overflow-y-auto p-3 min-h-[300px] no-scrollbar">
          {currentPath && (
            <div
              onClick={goBack}
              className={`flex items-center gap-4 p-4 rounded-2xl cursor-pointer transition-all mb-1 ${isDark ? 'hover:bg-white/5' : 'hover:bg-gray-100'}`}
            >
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${isDark ? 'bg-white/10' : 'bg-gray-200'}`}>
                <ArrowLeft size={20} />
              </div>
              <span className="font-bold text-sm">返回上一层</span>
            </div>
          )}

          {loading ? (
            <div className="flex flex-col items-center justify-center py-20 gap-3">
              <Loader2 className="animate-spin text-blue-500" size={32} />
              <span className="text-sm font-bold text-gray-400">正在读取...</span>
            </div>
          ) : entries.length === 0 ? (
            <div className="text-center py-20 text-sm font-bold text-gray-400">
              {currentPath ? '当前目录下没有子文件夹' : '没有可选的授权目录'}
            </div>
          ) : (
            entries.map((item, index) => (
              <div
                key={index}
                onClick={() => browse(item.path)}
                className={`flex items-center gap-4 p-4 rounded-2xl cursor-pointer transition-all mb-1 group ${isDark ? 'hover:bg-white/5' : 'hover:bg-gray-100'}`}
              >
                <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-blue-500/10 text-blue-500 flex-shrink-0">
                  <Plus size={20} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-sm truncate">{item.name}</div>
                  <div className="text-[10px] text-gray-400 truncate font-mono">{item.path}</div>
                </div>
                <ChevronRight size={18} className="text-gray-300 opacity-0 group-hover:opacity-100 transition-opacity" />
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="p-6 border-t border-black/5 dark:border-white/5 flex justify-end gap-3 flex-shrink-0">
          <button onClick={onClose} className="px-8 py-3.5 rounded-2xl bg-gray-100 dark:bg-white/5 font-bold text-sm active:scale-95 transition-transform">
            取消
          </button>
          <button
            onClick={() => onConfirm(currentPath)}
            disabled={!currentPath}
            className={`px-8 py-3.5 rounded-2xl text-white font-bold text-sm shadow-lg active:scale-95 transition-transform ${!currentPath ? 'bg-gray-400 cursor-not-allowed opacity-50' : 'bg-blue-600'}`}
          >
            确定选择
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default PathPicker;
