import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { History, Trash2, X, MessageCircle } from 'lucide-react';
import { request } from './profile/AISettings';

export default function ConversationHistory({fetchWithAuth, activeId, onOpen, onRemoved, onClose}) {
  const [rows,setRows] = useState([]);
  const [pending,setPending] = useState(null);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(true);
  useEffect(()=>{
    let alive=true;
    request(fetchWithAuth,'history',undefined,'GET')
      .then(data=>{if(alive)setRows(data)})
      .catch(e=>{if(alive)setError(e.message)})
      .finally(()=>{if(alive)setBusy(false)});
    return ()=>{alive=false};
  },[fetchWithAuth]);

  async function perform(action) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch(e) { setError(e.message); }
    finally { setBusy(false); }
  }
  function remove() {
    perform(async()=>{
      const all=pending==='all';
      await request(fetchWithAuth,all?'history?all=true':'history/'+pending.id,undefined,'DELETE');
      setRows(all?[]:rows.filter(row=>row.id!==pending.id));
      if(all||activeId===pending.id)onRemoved();
      setPending(null);
    });
  }

  return createPortal(<div className="fixed inset-0 z-[300] bg-black/50 backdrop-blur-sm flex justify-center items-end sm:items-center sm:p-4"
    onClick={e=>{if(!busy&&e.target===e.currentTarget)onClose()}}>
    <section role="dialog" aria-modal="true" aria-label="历史对话" className="w-full max-w-lg max-h-[80dvh] flex flex-col bg-white dark:bg-zinc-900 dark:text-white text-gray-900 rounded-t-[28px] sm:rounded-[28px] p-5 gap-4 shadow-xl">
      <header className="flex items-center gap-2">
        <History className="theme-accent-text" size={21}/>
        <h2 className="font-black flex-1 text-lg">历史对话</h2>
        <button aria-label="关闭历史" onClick={onClose} disabled={busy&&!!rows.length}><X size={20}/></button>
      </header>
      {error&&<div role="alert" className="text-red-500 text-sm">{error}</div>}
      {pending ? <>
        <p className="break-words text-sm">{pending==='all'?'确认清空你在服务器上的全部 AI 对话？':'确认删除「'+pending.title+'」？'} 删除后无法恢复。</p>
        <div className="flex gap-3 pb-safe-bottom">
          <button disabled={busy} className="flex-1 rounded-xl py-3 bg-gray-100 dark:bg-white/10" onClick={()=>setPending(null)}>取消</button>
          <button disabled={busy} className="flex-1 rounded-xl py-3 bg-red-600 text-white" onClick={remove}>{pending==='all'?'确认清空':'确认删除'}</button>
        </div>
      </> : <>
        <div className="overflow-y-auto overscroll-contain min-h-0 space-y-1">
          {!rows.length&&<p className="text-center text-sm opacity-70 py-10">{busy?'读取中…':'还没有历史对话'}</p>}
          {rows.map(row=><div key={row.id} className={'flex gap-1 items-center rounded-2xl px-3 '+(activeId===row.id?'theme-badge':'hover:bg-violet-500/5')}>
            <button className="flex-1 min-w-0 text-left py-3" disabled={busy} onClick={()=>perform(()=>onOpen(row.id))}>
              <span className="flex items-center gap-2 font-bold text-sm"><MessageCircle size={16} className="shrink-0"/><span className="truncate">{row.title}</span></span>
              <span className="block mt-1 text-xs opacity-70">{new Date(row.updatedAt).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})} · {row.rounds} 轮{row.compressed?' · 已压缩':''}</span>
            </button>
            <button className="p-3 hover:text-red-500" aria-label={'删除 '+row.title} disabled={busy} onClick={()=>setPending(row)}><Trash2 size={16}/></button>
          </div>)}
        </div>
        {!!rows.length&&<button disabled={busy} onClick={()=>setPending('all')} className="text-sm font-bold text-red-500 pb-safe-bottom">清空全部对话</button>}
      </>}
    </section>
  </div>,document.body);
}
