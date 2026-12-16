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
  const [key,setKey] = useState('');
  const [model,setModel] = useState('');
  const [status,setStatus] = useState('');
  const [busy,setBusy] = useState(false);
  const existing = saved.find(a => a.Provider === provider);
  function select(value, list = saved) {
    setProvider(value);
    setKey('');
    setModel(list.find(a => a.Provider === value)?.Model || '');
    setStatus('');
  }
  async function sync(method) {
    setBusy(true);
    try {
      if (method) await request(fetchWithAuth,'settings',{provider,model,key:method==='PUT'?key:''},method);
      const list = await request(fetchWithAuth,'settings',undefined,'GET');
      setSaved(list);
      select(list.find(a=>a.Active)?.Provider || provider,list);
      if (method) setStatus(method === 'PUT' ? '已保存并启用' : '已删除渠道配置');
    } catch(e) { setStatus(e.message); }
    finally { setBusy(false); }
  }
  useEffect(()=>{sync()},[fetchWithAuth]);
  const field = 'w-full p-3 bg-white dark:bg-zinc-800 rounded-xl mt-2';
  return <fieldset disabled={busy} className="max-w-xl mx-auto p-5 space-y-5 text-sm">
    <div className="space-y-2">
      <span>AI 渠道</span>
      <CustomSelect label="AI 渠道" value={provider} onChange={id=>select(id)} disabled={busy}
        options={Object.entries(providers).map(([id,name])=>{
          const channel = saved.find(a=>a.Provider===id);
          return {value:id,label:name+(channel?.Active?' · 当前使用':channel?' · 已配置':'')};
        })} />
    </div>
    <label className="block">模型 ID<input value={model} className={field} onChange={e=>setModel(e.target.value)} placeholder="填写渠道提供的模型 ID" /></label>
    <label className="block">API Key<input value={key} type="password" autoComplete="off" className={field} onChange={e=>setKey(e.target.value)} placeholder={existing?'已加密保存，留空沿用':'输入密钥'} /></label>
    <p className="opacity-70">各渠道独立保存，只有当前管理员可使用。请通过 HTTPS 配置，服务器更换 JWT 密钥后需要重新填写。</p>
    <button className="rounded-full theme-btn-active font-bold w-full py-3" onClick={()=>sync('PUT')}>保存并启用</button>
    {existing && <button className="text-red-500" onClick={()=>window.confirm('删除所选渠道及密钥？')&&sync('DELETE')}>删除此渠道</button>}
    <p role="status">{status}</p>
  </fieldset>;
}
