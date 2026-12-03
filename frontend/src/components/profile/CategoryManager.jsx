import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Plus, Edit, Trash2 } from 'lucide-react';
import CustomModal from './CustomModal';
import { showToast } from '../Toast';
import { CACHE_KEYS, forceRefreshVersionedList, loadVersionedList, readCachedJson } from '../../utils/listCache';

const CategoryManager = ({ isDark, fetchWithAuth }) => {
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState({ isOpen: false, type: '', catId: null, inputValue: '' });
  const longPressTimer = useRef(null);
  const isLongPress = useRef(false);

  const tagColors = [
    'bg-blue-500/10 text-blue-600 dark:text-blue-400',
    'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    'bg-purple-500/10 text-purple-600 dark:text-purple-400',
    'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    'bg-pink-500/10 text-pink-600 dark:text-pink-400',
    'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400',
    'bg-rose-500/10 text-rose-600 dark:text-rose-400',
    'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400',
  ];

  const syncSharedCaches = useCallback(async () => {
    try {
      const [catsResult, gamesResult] = await Promise.all([
        forceRefreshVersionedList({
          fetchWithAuth,
          listUrl: '/api/categories',
          statsUrl: '/api/categories/stats',
          listCacheKey: CACHE_KEYS.categoriesList,
          statsCacheKey: CACHE_KEYS.categoriesStats
        }),
        forceRefreshVersionedList({
          fetchWithAuth,
          listUrl: '/api/games',
          statsUrl: '/api/games/stats',
          listCacheKey: CACHE_KEYS.gamesList,
          statsCacheKey: CACHE_KEYS.gamesStats
        })
      ]);

      setCategories(Array.isArray(catsResult.data) ? catsResult.data : []);
      if (!Array.isArray(gamesResult.data)) return false;
      return true;
    } catch (e) {
      return false;
    }
  }, [fetchWithAuth]);

  const fetchData = useCallback(async () => {
    const cachedCats = readCachedJson(CACHE_KEYS.categoriesList, null);
    if (Array.isArray(cachedCats)) {
      setCategories(cachedCats);
      setLoading(false);
    } else {
      setLoading(true);
    }

    const result = await loadVersionedList({
      fetchWithAuth,
      listUrl: '/api/categories',
      statsUrl: '/api/categories/stats',
      listCacheKey: CACHE_KEYS.categoriesList,
      statsCacheKey: CACHE_KEYS.categoriesStats,
      fallback: []
    });

    setCategories(Array.isArray(result.data) ? result.data : []);
    setLoading(false);
  }, [fetchWithAuth]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const handleConfirm = async () => {
    if (modal.type === 'add' || modal.type === 'edit') {
      if (!modal.inputValue.trim()) return showToast.error("名称不能为空");
      const url = modal.type === 'add' ? '/api/categories' : `/api/categories/${modal.catId}`;
      const method = modal.type === 'add' ? 'POST' : 'PUT';
      const res = await fetchWithAuth(url, {
        method, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: modal.inputValue, sort_order: modal.type === 'add' ? categories.length : 0 })
      });
      if (res.ok) {
        await syncSharedCaches();
        showToast.success(`分类${modal.type === 'add' ? '添加' : '修改'}成功`);
        setModal({ isOpen: false });
      }
    } else if (modal.type === 'delete') {
      const res = await fetchWithAuth(`/api/categories/${modal.catId}`, { method: 'DELETE' });
      if (res.ok) {
        await syncSharedCaches();
        showToast.success("分类删除成功");
        setModal({ isOpen: false });
      }
    }
  };

  const handleTouchStart = (cat) => {
    isLongPress.current = false;
    longPressTimer.current = setTimeout(() => {
      isLongPress.current = true;
      if (navigator.vibrate) navigator.vibrate(50);
      setModal({ isOpen: true, type: 'delete', catId: cat.id });
    }, 500);
  };

  const handleTouchEnd = () => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
  };

  const handleClick = (cat) => {
    if (isLongPress.current) {
      isLongPress.current = false;
      return;
    }
    setModal({ isOpen: true, type: 'edit', catId: cat.id, inputValue: cat.name });
  };

  return (
    <div className="p-5 space-y-4">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-black text-gray-400 uppercase tracking-widest pl-1 flex items-center">
          游戏分类配置
          <span className="md:hidden text-[10px] font-bold text-gray-400 ml-2 normal-case opacity-70">(点名称编辑，点图标删除)</span>
        </h3>
        <button onClick={() => setModal({ isOpen: true, type: 'add', inputValue: '' })} className="flex items-center gap-1 text-blue-500 font-bold text-xs bg-blue-500/10 px-3 py-1.5 rounded-full active:scale-95 shrink-0"><Plus size={14} /> 新增分类</button>
      </div>
      {loading ? <div className="text-center py-10 text-gray-500 text-xs">加载中...</div> : (
        <div className="flex flex-wrap gap-3">
          {categories.map((cat, index) => {
            const colorClass = tagColors[index % tagColors.length];
            return (
              <div
                key={cat.id}
                onTouchStart={() => handleTouchStart(cat)}
                onTouchEnd={handleTouchEnd}
                onMouseLeave={handleTouchEnd}
                onClick={() => handleClick(cat)}
                className={`relative flex items-center gap-2 px-4 py-2.5 rounded-2xl cursor-pointer select-none transition-transform active:scale-95 ${colorClass}`}
              >
                <span className="font-bold text-sm whitespace-nowrap">{cat.name}</span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setModal({ isOpen: true, type: 'delete', catId: cat.id });
                  }}
                  className="md:hidden p-1.5 ml-1 rounded-full hover:scale-110 transition-transform opacity-70 hover:opacity-100"
                  aria-label={`删除分类 ${cat.name}`}
                >
                  <Trash2 size={13} />
                </button>
                <div className="hidden md:flex items-center gap-1.5 ml-1 pl-3 border-l border-current/20">
                  <button onClick={(e) => { e.stopPropagation(); setModal({ isOpen: true, type: 'edit', catId: cat.id, inputValue: cat.name }); }} className="p-1 hover:scale-110 transition-transform"><Edit size={14} /></button>
                  <button onClick={(e) => { e.stopPropagation(); setModal({ isOpen: true, type: 'delete', catId: cat.id }); }} className="p-1 hover:scale-110 transition-transform opacity-70 hover:opacity-100"><Trash2 size={14} /></button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <CustomModal isOpen={modal.isOpen} title={modal.type === 'delete' ? '删除分类' : (modal.type === 'edit' ? '编辑分类' : '新增分类')} onClose={() => setModal({ isOpen: false })} onConfirm={handleConfirm} confirmText={modal.type === 'delete' ? '确认删除' : '保存'} confirmColor={modal.type === 'delete' ? 'bg-red-500' : 'bg-blue-600'}>
        {modal.type === 'delete' ? <p className="text-sm font-bold text-red-500">警告：删除后，该分类下的游戏将自动变为“默认分类”。确定继续吗？</p> : <input type="text" placeholder="输入分类名称" value={modal.inputValue} onChange={(e) => setModal({ ...modal, inputValue: e.target.value })} className="w-full bg-gray-100 dark:bg-white/5 rounded-2xl px-4 py-3 text-sm font-bold focus:ring-2 focus:ring-blue-500/20 outline-none" autoFocus />}
      </CustomModal>
    </div>
  );
};

export default CategoryManager;
