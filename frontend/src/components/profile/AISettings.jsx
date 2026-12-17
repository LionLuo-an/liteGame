import CustomSelect from './CustomSelect';
import React, { useEffect, useState } from 'react';
import { showToast } from '../Toast';

export const providers = {deepseek:'DeepSeek', openai:'OpenAI', qwen:'通义千问', siliconflow:'硅基流动', moonshot:'Kimi'};
export async function request(fetchWithAuth, route, body, method = 'POST') {
  const res = await fetchWithAuth('/api/admin/ai/' + route, {method, body:JSON.stringify(body)});
  const data = await res.json();
  if (!res.ok) throw Error(data.error || '请求失败');
  return data;
}

export default function AISettings({fetchWithAuth}) {
  const [saved,setSaved] = useState([]);
  const [provider,setProvider] = useState('deepseek');
  const [model,setModel] = useState('');
  const [key,setKey] = useState('');
  const [editingId,setEditingId] = useState(0);
  const [busy,setBusy] = useState(false);

  async function refresh() {
    const list = await request(fetchWithAuth,'settings',undefined,'GET');
    setSaved(Array.isArray(list) ? list : []);
    return list;
  }
  function resetForm(p = provider) {
    setProvider(p);
    setModel('');
    setKey('');
    setEditingId(0);
  }
  function edit(item) {
    setEditingId(item.ID);
    setProvider(item.Provider);
    setModel(item.Model);
    setKey('');
    showToast.info('编辑中：密钥留空则沿用原密钥');
  }
  async function save() {
    if (!model.trim()) { showToast.error('请输入模型 ID'); return; }
    setBusy(true);
    try {
      await request(fetchWithAuth,'settings',{id:editingId,provider,model:model.trim(),key},'PUT');
      await refresh();
      const wasEdit = editingId > 0;
      resetForm(provider);
      showToast.success(wasEdit ? '已更新配置' : '已保存并启用');
    } catch(e) { showToast.error(e.message); }
    finally { setBusy(false); }
  }
  async function toggle(item) {
    setBusy(true);
    try {
      await request(fetchWithAuth,'settings',{id:item.ID,active:!item.Active},'PATCH');
      await refresh();
      showToast.success(item.Active ? '已停用' : '已启用');
    } catch(e) { showToast.error(e.message); }
    finally { setBusy(false); }
  }
  async function remove(item) {
    if (!window.confirm(`删除配置 ${providers[item.Provider]||item.Provider} · ${item.Model}？`)) return;
    setBusy(true);
    try {
      await request(fetchWithAuth,'settings',{id:item.ID},'DELETE');
      await refresh();
      if (editingId === item.ID) resetForm(provider);
      showToast.success('已删除配置');
    } catch(e) { showToast.error(e.message); }
    finally { setBusy(false); }
  }
  useEffect(()=>{ refresh().catch(e=>showToast.error(e.message)); },[fetchWithAuth]);

  const field = 'w-full p-3 bg-white dark:bg-zinc-800 rounded-xl mt-2';
  const btn = 'px-3 py-1.5 rounded-lg text-xs font-bold';
  return <fieldset disabled={busy} className="max-w-xl mx-auto p-5 space-y-5 text-sm">
    <div className="space-y-2">
      <span>{editingId > 0 ? '编辑配置' : '新增配置'}</span>
      <CustomSelect label={editingId > 0 ? '编辑配置' : '新增配置'} value={provider} onChange={id=>resetForm(id)} disabled={busy}
        options={Object.entries(providers).map(([id,name])=>({value:id,label:name}))} />
    </div>
    <label className="block">模型 ID<input value={model} className={field} onChange={e=>setModel(e.target.value)} placeholder="填写渠道提供的模型 ID" /></label>
    <label className="block">API Key<input value={key} type="password" autoComplete="off" className={field} onChange={e=>setKey(e.target.value)} placeholder={editingId > 0 ? '留空沿用原密钥' : '输入密钥'} /></label>
    <div className="flex gap-2">
      <button className="rounded-full theme-btn-active font-bold flex-1 py-3" onClick={save}>{editingId > 0 ? '保存修改并启用' : '保存并启用'}</button>
      {editingId > 0 && <button className="rounded-full font-bold px-5 py-3 bg-zinc-200 dark:bg-zinc-700" onClick={()=>resetForm(provider)}>取消</button>}
    </div>
    <p className="opacity-70">每个渠道可保存多套模型配置，同一时间只有一套生效。各渠道仅当前管理员可用，请通过 HTTPS 配置；服务器更换 JWT 密钥后需重新填写密钥。</p>

    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="font-bold text-base">已保存的配置（{saved.length}）</h3>
      </div>
      {saved.length === 0 && <p className="opacity-60 py-3">暂无保存的配置</p>}
      <div className="space-y-2">
        {saved.map(item => (
          <div key={item.ID} className="flex items-center gap-2 p-3 rounded-xl bg-white dark:bg-zinc-800 border border-black/5 dark:border-white/5">
            <div className="flex-1 min-w-0">
              <div className="font-semibold truncate">{providers[item.Provider]||item.Provider} · {item.Model}</div>
              <div className={'text-xs mt-0.5 '+(item.Active?'text-green-500':'opacity-50')}>{item.Active ? '● 当前使用' : '○ 已停用'}</div>
            </div>
            <button className={btn+' '+(item.Active?'bg-zinc-200 dark:bg-zinc-700':'theme-btn-active')} onClick={()=>toggle(item)}>{item.Active?'停用':'启用'}</button>
            <button className={btn+' bg-blue-500/15 text-blue-500'} onClick={()=>edit(item)}>编辑</button>
            <button className={btn+' bg-red-500/15 text-red-500'} onClick={()=>remove(item)}>删除</button>
          </div>
        ))}
      </div>
    </div>
  </fieldset>;
}
