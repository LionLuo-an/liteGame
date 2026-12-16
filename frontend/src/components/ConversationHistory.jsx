import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bot, History, Trash2, X, MessageCircle, Plus } from 'lucide-react';
import { request, providers } from './profile/AISettings';

export default function ConversationSidebar({ fetchWithAuth, channel, conversation, refreshKey, onNew, onOpen, onRemoved, onClose }) {
  const [rows, setRows] = useState([]);
  const [pending, setPending] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let alive = true;
    setBusy(true);
    setError('');
    request(fetchWithAuth, 'history', undefined, 'GET')
      .then(data => { if (alive) setRows(data); })
      .catch(e => { if (alive) setError(e.message); })
      .finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [fetchWithAuth, refreshKey]);

  async function perform(action) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  function remove() {
    perform(async () => {
      const all = pending === 'all';
      await request(fetchWithAuth, all ? 'history?all=true' : 'history/' + pending.id, undefined, 'DELETE');
      setRows(all ? [] : rows.filter(row => row.id !== pending.id));
      if (all || conversation?.id === pending.id) onRemoved();
      setPending(null);
    });
  }

  return <>
    <div className="flex items-center gap-2.5 shrink-0 px-1">
      <Bot size={38} className="theme-btn-active p-2 rounded-2xl shrink-0" />
      <div className="flex-1 min-w-0">
        <h1 className="text-base font-black truncate">轻游戏智能体</h1>
        <Link to="/me" onClick={onClose} className="block text-[11px] truncate opacity-65 hover:underline">
          {channel ? providers[channel.Provider] + ' · ' + channel.Model : '请到我的 → AI 配置启用渠道'}
        </Link>
      </div>
      {onClose && <button aria-label="关闭侧栏" onClick={onClose} disabled={busy && !!pending}
        className="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-40"><X size={18} /></button>}
    </div>
    <button disabled={busy} onClick={() => { onNew(); onClose?.(); }} className="w-full rounded-2xl py-2.5 px-3 theme-btn-active font-bold text-sm flex items-center justify-center gap-1.5 disabled:opacity-50">
      <Plus size={16} />新对话
    </button>
    <div className="rounded-2xl p-3 theme-badge shrink-0 space-y-1">
      <div className="flex items-center gap-1.5 text-[11px] font-bold opacity-70"><MessageCircle size={13} />当前对话</div>
      <p className="font-bold text-sm truncate">{conversation?.title || '新对话'}</p>
      <p className="text-[11px] opacity-60">
        {conversation ? conversation.rounds + ' 轮' + (conversation.compressed ? ' · 已压缩' : '') : '选择下方历史或直接开始提问'}
      </p>
    </div>
    {error && <div role="alert" className="text-red-500 text-xs px-1">{error}</div>}
    {pending ? (
      <div className="rounded-2xl p-3 bg-red-500/10 space-y-2 shrink-0">
        <p className="text-xs leading-relaxed break-words">
          {pending === 'all' ? '确认清空全部 AI 对话？' : '确认删除「' + pending.title + '」？'} 删除后无法恢复。
        </p>
        <div className="flex gap-2">
          <button disabled={busy} className="flex-1 rounded-xl py-2 text-xs bg-gray-100 dark:bg-white/10" onClick={() => setPending(null)}>取消</button>
          <button disabled={busy} className="flex-1 rounded-xl py-2 text-xs bg-red-600 text-white" onClick={remove}>{pending === 'all' ? '确认清空' : '确认删除'}</button>
        </div>
      </div>
    ) : <>
      <div className="flex items-center justify-between px-1 shrink-0">
        <span className="flex items-center gap-1.5 text-xs font-bold opacity-65">
          <History size={14} />历史对话{rows.length > 0 && <span className="font-normal">· {rows.length}</span>}
        </span>
        {!!rows.length && <button disabled={busy} onClick={() => setPending('all')} className="text-[11px] text-red-500 font-bold">清空</button>}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-1 pr-0.5">
        {!rows.length && <p className="text-center text-xs opacity-60 py-8">{busy ? '读取中…' : '还没有历史对话'}</p>}
        {rows.map(row => <div key={row.id} className={'flex gap-0.5 items-center rounded-2xl px-2 transition-colors ' + (conversation?.id === row.id ? 'theme-badge' : 'hover:bg-violet-500/5')}>
          <button className="flex-1 min-w-0 text-left py-2.5" disabled={busy} onClick={() => perform(() => onOpen(row.id))}>
            <span className="block font-bold text-xs truncate">{row.title}</span>
            <span className="block mt-0.5 text-[10px] opacity-60 truncate">
              {new Date(row.updatedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · {row.rounds} 轮{row.compressed ? ' · 已压缩' : ''}
            </span>
          </button>
          <button className="p-2 opacity-50 hover:opacity-100 hover:text-red-500" aria-label={'删除 ' + row.title}
            disabled={busy} onClick={() => setPending(row)}><Trash2 size={14} /></button>
        </div>)}
      </div>
    </>}
    <p className="text-[10px] leading-relaxed opacity-50 px-1 shrink-0">
      仅处理轻游戏项目内的游戏文件、存档与数据库问题，越权或项目外请求会被拒绝。
    </p>
  </>;
}
