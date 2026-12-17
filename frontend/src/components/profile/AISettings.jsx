import CustomSelect from './CustomSelect';
import React, { useEffect, useState } from 'react';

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
  const [status,setStatus] = useState('');
  const [busy,setBusy] = useState(false);

  async function refresh() {
    const list = await request(fetchWithAuth,'settings',undefined,'GET');
    setSaved(list);
    return list;
  }
  function resetForm(p = provider, list = saved) {
    setProvider(p);
    setModel('');
    setKey('');
    setEditingId(0);
    setStatus('');
  }
  function edit(item) {
    setEditingId(item.id);
    setProvider(item.provider);
    setModel(item.model);
    setKey('');
    setStatus('编辑中：留空密钥则沿用原密钥');
  }
  async function save() {
    if (!model.trim()) { setStatus('请输入模型 ID'); return; }
    setBusy(true);
    try {
      await request(fetchWithAuth,'settings',{id:editingId,provider,model:model.trim(),key},'PUT');
      await refresh();
      resetForm(provider);
      setStatus(editingId ? '已更新配置' : '已保存并启用');
    } catch(e) { setStatus(e.message); }
    finally { setBusy(false); }
  }
  async function toggle(item) {
    setBusy(true);
    try {
      await request(fetchWithAuth,'settings',{id:item.id,active:!item.active},'PATCH');
      await refresh();
      setStatus(item.active ? '已停用' : '已启用');
    } catch(e) { setStatus(e.message); }
    finally { setBusy(false); }
  }
  async function remove(item) {
    if (!window.confirm(`删除配置 ${providers[item.provider]||item.provider} · ${item.model}？`)) return;
    setBusy(true);
    try {
      await request(fetchWithAuth,'settings',{id:item.id},'DELETE');
      const list = await refresh();
      if (editingId === item.id) resetForm(provider, list);
      setStatus('已删除配置');
    } catch(e) { setStatus(e.message); }
    finally { setBusy(false); }
  }
  useEffect(()=>{ refresh().catch(e=>setStatus(e.message)); },[fetchWithAuth]);

  const field = 'w-full p-3 bg-white dark:bg-zinc-800 rounded-xl mt-2';
  const btn = 'px-3 py-1.5 rounded-lg text-xs font-bold';
  return <fieldset disabled={busy} className="max-w-xl mx-auto p-5 space-y-5 text-sm">
    <div className="space-y-2">
      <span>{editingId ? '编辑配置' : '新增配置'}</span>
      <CustomSelect label={editingId ? '编辑配置' : '新增配置'} value={provider} onChange={id=>resetForm(id)} disabled={busy}
        options={Object.entries(providers).map(([id,name])=>({value:id,label:name}))} />
    </div>
    <label className="block">模型 ID<input value={model} className={field} onChange={e=>setModel(e.target.value)} placeholder="填写渠道提供的模型 ID" /></label>
    <label className="block">API Key<input value={key} type="password" autoComplete="off" className={field} onChange={e=>setKey(e.target.value)} placeholder={editingId?'留空沿用原密钥':'输入密钥'} /></label>
    <div className="flex gap-2">
      <button className="rounded-full theme-btn-active font-bold flex-1 py-3" onClick={save}>{editingId ? '保存修改并启用' : '保存并启用'}</button>
      {editingId && <button className={'rounded-full font-bold px-5 py-3 bg-zinc-200 dark:bg-zinc-700'} onClick={()=>resetForm(provider)}>取消</button>}
    </div>
    <p className="opacity-70">每个渠道可保存多套模型配置，同一时间只有一套生效。各渠道仅当前管理员可用，请通过 HTTPS 配置；服务器更换 JWT 密钥后需重新填写密钥。</p>

    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="font-bold text-base">已保存的配置（{saved.length}）</h3>
      </div>
      {saved.length === 0 && <p className="opacity-60 py-3">暂无保存的配置</p>}
      <div className="space-y-2">
        {saved.map(item => (
          <div key={item.id} className="flex items-center gap-2 p-3 rounded-xl bg-white dark:bg-zinc-800 border border-black/5 dark:border-white/5">
            <div className="flex-1 min-w-0">
              <div className="font-semibold truncate">{providers[item.provider]||item.provider} · {item.model}</div>
              <div className={'text-xs mt-0.5 '+(item.active?'text-green-500':'opacity-50')}>{item.active ? '● 当前使用' : '○ 已停用'}</div>
            </div>
            <button className={btn+' '+(item.active?'bg-zinc-200 dark:bg-zinc-700':'theme-btn-active')} onClick={()=>toggle(item)}>{item.active?'停用':'启用'}</button>
            <button className={btn+' bg-blue-500/15 text-blue-500'} onClick={()=>edit(item)}>编辑</button>
            <button className={btn+' bg-red-500/15 text-red-500'} onClick={()=>remove(item)}>删除</button>
          </div>
        ))}
      </div>
    </div>
    <p role="status">{status}</p>
  </fieldset>;
}
