import React, { useState, useEffect, useCallback } from 'react';
import { Settings, MicOff, Mic, Edit, Trash2, Shield } from 'lucide-react';
import CustomModal from './CustomModal';
import CustomSelect from './CustomSelect';
import { showToast } from '../Toast';
import { getMediaUrl } from '../../utils/api';

const UsersManager = ({ isDark, fetchWithAuth }) => {
  const [users, setUsers] = useState([]);
  const [categories, setCategories] = useState([]);

  const [editModal, setEditModal] = useState({ isOpen: false, user: null, role: '', password: '', category_permissions: [] });
  const [deleteModal, setDeleteModal] = useState({ isOpen: false, user: null });

  // 新用户默认权限设置状态
  const [defaultPermsModal, setDefaultPermsModal] = useState({ isOpen: false, permissions: [] });

  const loadData = useCallback(async () => {
    const [uRes, cRes] = await Promise.all([fetchWithAuth(`/api/admin/users?_t=${Date.now()}`), fetchWithAuth(`/api/categories?_t=${Date.now()}`)]);
    if (uRes.ok) setUsers(await uRes.json());
    if (cRes.ok) setCategories(await cRes.json());
  }, [fetchWithAuth]);

  useEffect(() => { loadData(); }, [loadData]);

  const confirmEdit = async () => {
    const safePerms = Array.isArray(editModal.category_permissions) ? editModal.category_permissions : [];
    const passwordVal = document.getElementById("user-reset-password-input")?.value || "";
    const res = await fetchWithAuth(`/api/admin/users/${editModal.user.id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role: editModal.role,
        password: passwordVal,
        category_permissions: JSON.stringify(safePerms)
      })
    });
    if (res.ok) { showToast.success("用户信息修改成功"); setEditModal({ isOpen: false }); loadData(); }
  };

  const confirmDelete = async () => {
    const res = await fetchWithAuth(`/api/admin/users/${deleteModal.user.id}`, { method: 'DELETE' });
    if (res.ok) { showToast.success("用户已删除"); setDeleteModal({ isOpen: false }); loadData(); }
  };

  const openEdit = (u) => {
    let initialPerms = [];
    try {
      if (u.category_permissions && u.category_permissions.trim() !== '') {
        const parsed = JSON.parse(u.category_permissions);
        if (Array.isArray(parsed)) initialPerms = parsed;
      }
    } catch (e) { }
    setEditModal({ isOpen: true, user: u, role: u.role, password: '', category_permissions: initialPerms });
  };

  const toggleMute = async (u) => {
    const newState = u.is_muted === 1 ? 0 : 1;
    const res = await fetchWithAuth(`/api/admin/users/${u.id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_muted: newState })
    });
    if (res.ok) { showToast.success(newState === 1 ? "已禁言" : "已解除"); loadData(); }
  };

  const openDefaultPerms = async () => {
    try {
      const res = await fetchWithAuth(`/api/admin/settings?_t=${Date.now()}`);
      if (res.ok) {
        const settings = await res.json();
        let perms = [];
        try {
          if (settings.default_category_permissions) {
            perms = JSON.parse(settings.default_category_permissions);
          }
        } catch (e) { }
        setDefaultPermsModal({ isOpen: true, permissions: Array.isArray(perms) ? perms : [] });
      }
    } catch (e) {
      showToast.error("获取设置失败");
    }
  };

  const confirmDefaultPerms = async () => {
    try {
      const res = await fetchWithAuth('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: 'default_category_permissions',
          value: JSON.stringify(defaultPermsModal.permissions)
        })
      });
      if (res.ok) {
        showToast.success("默认权限设置成功");
        setDefaultPermsModal({ ...defaultPermsModal, isOpen: false });
      }
    } catch (e) {
      showToast.error("保存失败");
    }
  };

  return (
    <div className="p-5 space-y-3">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-black text-gray-400 uppercase tracking-widest pl-1">全站用户清单</h3>
        <button
          onClick={openDefaultPerms}
          className="flex items-center gap-1 text-blue-500 font-bold text-xs bg-blue-500/10 px-3 py-1.5 rounded-full active:scale-95"
        >
          <Settings size={14} /> 默认权限
        </button>
      </div>
      {users.map(u => (
        <div key={u.id} className={`p-4 rounded-2xl flex items-center justify-between border border-black/5 dark:border-white/5 ${isDark ? 'bg-white/5' : 'bg-white'}`}>
          <div className="flex items-center gap-3">
            {u.avatar ? <img src={getMediaUrl(u.avatar)} className="w-10 h-10 rounded-full object-cover" /> : <div className="w-10 h-10 rounded-full bg-blue-500/10 text-blue-500 flex items-center justify-center font-black text-xs uppercase">{u.username.charAt(0)}</div>}
            <div>
              <div className="font-bold text-sm mb-1">{u.nickname || u.username}</div>
              <div className="flex items-center gap-1.5">
                <span className={`text-[9px] px-1.5 py-0.5 rounded font-black uppercase tracking-widest ${u.role === 'admin'
                  ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                  : 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                  }`}>
                  {u.role === 'admin' ? '管理员' : '普通玩家'}
                </span>

                {u.is_muted === 1 && (
                  <span className="bg-red-500 text-white text-[9px] px-1.5 py-0.5 rounded font-black uppercase tracking-widest shadow-sm">
                    禁言
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1">
            {u.id !== 1 && (
              <button onClick={() => toggleMute(u)} className={`p-2 transition-colors ${u.is_muted === 1 ? 'text-red-500 bg-red-500/10 rounded-lg' : 'text-gray-400 hover:text-amber-500'}`}>
                {u.is_muted === 1 ? <MicOff size={18} /> : <Mic size={18} />}
              </button>
            )}
            <button onClick={() => openEdit(u)} className="p-2 text-gray-400 hover:text-blue-500"><Edit size={18} /></button>
            {u.id !== 1 && <button onClick={() => setDeleteModal({ isOpen: true, user: u })} className="p-2 text-gray-400 hover:text-red-500"><Trash2 size={18} /></button>}
          </div>
        </div>
      ))}

      <CustomModal isOpen={editModal.isOpen} title={`编辑: ${editModal.user?.username}`} onClose={() => setEditModal({ isOpen: false })} onConfirm={confirmEdit}>
        <div className="space-y-4">
          <CustomSelect
            isDark={isDark}
            value={editModal.role}
            onChange={val => setEditModal({ ...editModal, role: val })}
            options={[
              { label: '普通玩家 (User)', value: 'user' },
              { label: '系统管理员 (Admin)', value: 'admin' }
            ]}
          />
          <input id="user-reset-password-input" type="password" placeholder="重置密码 (留空则不修改)" defaultValue={editModal.password} className="w-full bg-gray-100 dark:bg-white/5 rounded-2xl px-4 py-3 text-sm font-bold outline-none" />

          {editModal.role === 'admin' ? (
            <div className="pt-2 animate-in fade-in zoom-in-95 duration-200">
              <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-center">
                <p className="text-[12px] font-bold text-amber-600 dark:text-amber-400">
                  <Shield size={16} className="inline-block mr-1 -mt-0.5" />
                  管理员默认拥有所有分类的访问权限
                </p>
              </div>
            </div>
          ) : (
            <div className="pt-2 animate-in fade-in slide-in-from-top-2 duration-200">
              <label className="text-[11px] font-black text-gray-400 uppercase tracking-widest pl-1 mb-2 block">可见游戏分类权限</label>
              <div className="flex flex-wrap gap-2">
                {categories.map(cat => {
                  const safePerms = Array.isArray(editModal.category_permissions) ? editModal.category_permissions : [];
                  const isChecked = safePerms.includes(cat.id);
                  return (
                    <label key={cat.id} className={`flex items-center gap-1 text-xs font-bold px-3 py-1.5 rounded-xl cursor-pointer transition-colors select-none ${isChecked ? 'bg-blue-600 text-white shadow-sm' : 'bg-gray-100 dark:bg-white/5 text-gray-500'}`}>
                      <input type="checkbox" hidden checked={isChecked} onChange={(e) => {
                        setEditModal({ ...editModal, category_permissions: e.target.checked ? [...safePerms, cat.id] : safePerms.filter(id => id !== cat.id) });
                      }} />
                      {cat.name}
                    </label>
                  );
                })}
                {categories.length === 0 && <span className="text-xs text-gray-400">请先在分类配置中添加分类</span>}
              </div>
            </div>
          )}
        </div>
      </CustomModal>

      <CustomModal isOpen={deleteModal.isOpen} title="永久删除" onClose={() => setDeleteModal({ isOpen: false })} onConfirm={confirmDelete} confirmText="确认删除" confirmColor="bg-red-500">
        <p className="text-sm font-bold text-red-500">此操作不可逆转，确定继续吗？</p>
      </CustomModal>

      {/* 新用户默认权限设置弹窗 */}
      <CustomModal
        isOpen={defaultPermsModal.isOpen}
        title="新用户默认分类权限"
        onClose={() => setDefaultPermsModal({ ...defaultPermsModal, isOpen: false })}
        onConfirm={confirmDefaultPerms}
        confirmText="保存设置"
      >
        <div className="space-y-4">
          <div className="p-3 rounded-2xl bg-blue-500/5 border border-blue-500/10 text-center">
            <p className="text-[12px] font-bold text-blue-600 dark:text-blue-400">
              设置后，新注册的用户将默认拥有以下分类的访问权限
            </p>
          </div>
          <div className="pt-2">
            <label className="text-[11px] font-black text-gray-400 uppercase tracking-widest pl-1 mb-2 block">默认分配分类</label>
            <div className="flex flex-wrap gap-2">
              {categories.map(cat => {
                const isChecked = defaultPermsModal.permissions.includes(cat.id);
                return (
                  <label key={cat.id} className={`flex items-center gap-1 text-xs font-bold px-3 py-1.5 rounded-xl cursor-pointer transition-colors select-none ${isChecked ? 'bg-blue-600 text-white shadow-sm' : 'bg-gray-100 dark:bg-white/5 text-gray-500'}`}>
                    <input type="checkbox" hidden checked={isChecked} onChange={(e) => {
                      const newPerms = e.target.checked
                        ? [...defaultPermsModal.permissions, cat.id]
                        : defaultPermsModal.permissions.filter(id => id !== cat.id);
                      setDefaultPermsModal({ ...defaultPermsModal, permissions: newPerms });
                    }} />
                    {cat.name}
                  </label>
                );
              })}
              {categories.length === 0 && <span className="text-xs text-gray-400">请先在分类配置中添加分类</span>}
            </div>
          </div>
        </div>
      </CustomModal>
    </div>
  );
};

export default UsersManager;
