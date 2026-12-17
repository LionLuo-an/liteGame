import ConversationSidebar from './ConversationHistory';
import CustomModal from './profile/CustomModal';
import React, { useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Link, Navigate } from 'react-router-dom';
import { Bot, Send, Minimize2, Menu } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { request, providers } from './profile/AISettings';
import PathPicker from './profile/PathPicker';
import { showToast } from './Toast';

const suggestionsPool = [
  {id:'games', label:'帮我整理游戏库', kind:'games', prompt:'请查看我的游戏库，告诉我现在有哪些可以整理的地方，并一步一步引导我下一步怎么做。'},
  {id:'db', label:'检查数据库异常', kind:'database', prompt:'请检查数据库里的游戏记录和分类，指出异常之处，并告诉我下一步可以怎么处理。'},
  {id:'batch', label:'批量调整游戏分类', kind:'database', prompt:'我想批量调整游戏的分类或名称。请先根据当前游戏库告诉我需要确认哪些信息，再一步步帮我处理。'},
  {id:'move', label:'移动游戏文件夹', kind:'games', prompt:'我想移动一个已添加游戏的文件夹。请先列出当前游戏和路径，告诉我需要确认什么，再帮我处理。'},
  {id:'saves', label:'检查我的存档', kind:'saves', prompt:'请检查我的存档备份情况，告诉我是否有异常，并引导我下一步。'},
  {id:'dir', label:'分析游戏目录', kind:'directory', needsPath:true, prompt:'请查看我刚选择的游戏目录，告诉我里面有什么、可以怎么整理，并引导我下一步。'},
  {id:'launch', label:'排查游戏无法启动', kind:'directory', needsPath:true, prompt:'我想排查一个游戏无法启动的问题。请先查看这个游戏目录，告诉我下一步需要检查什么。'},
  {id:'intro', label:'你能帮我做什么？', kind:'', prompt:'请用简单的话说明你在轻游戏项目里能帮我做什么，以及我下一步可以怎么开始。'},
];
const dbFieldLabels = {name:'名称', category_id:'分类 ID', is_hidden:'隐藏', is_landscape:'横屏', tag:'标签', sort_order:'排序'};
const dbActionLabels = {update_game:'更新游戏', update_category:'更新分类', batch_update_games:'批量更新游戏', move_game_folder:'移动游戏文件夹'};

function pickSuggestions() {
  const pool = [...suggestionsPool];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, 4);
}

export default function Assistant() {
  const {user,fetchWithAuth} = useAuth();
  if (user?.role !== 'admin') return <Navigate to="/" replace />;
  return <Workspace key={user.id} fetchWithAuth={fetchWithAuth} />;
}

function Workspace({fetchWithAuth}) {
  const [channel,setChannel] = useState();
  const [history,setHistory] = useState([]);
  const [text,setText] = useState('');
  const [busy,setBusy] = useState(false);
  const [status,setStatus] = useState('');
  const [conversation,setConversation] = useState(null);
  const [historyVersion,setHistoryVersion] = useState(0);
  const [summary,setSummary] = useState('');
  const [before,setBefore] = useState(1);
  const [sidebarOpen,setSidebarOpen] = useState(false);
  const [compressOpen,setCompressOpen] = useState(false);
  const [sending,setSending] = useState('');
  const [suggestions,setSuggestions] = useState(pickSuggestions);
  const [pendingSuggestion,setPendingSuggestion] = useState(null);
  const [picker,setPicker] = useState(false);
  const [Kind,setKind] = useState('');
  const [Path,setPath] = useState('');
  const [snapshot,setSnapshot] = useState(null);
  const [proposal,setProposal] = useState(null);
  const [undo,setUndo] = useState(false);
  const scroll = useRef(null);
  const preserve = useRef(null);
  const isDark = document.documentElement.classList.contains('dark');
  const scope = {Kind,Path,File:'',Hash:snapshot?.Hash};

  useEffect(()=>{
    request(fetchWithAuth,'settings',undefined,'GET').then(list=>setChannel(list.find(c=>c.Active))).catch(e=>setStatus(e.message));
  },[fetchWithAuth]);

  React.useLayoutEffect(()=>{
    const view = scroll.current;
    if (!view) return;
    if (preserve.current !== null) {
      view.scrollTop = view.scrollHeight - preserve.current;
      preserve.current = null;
    } else if (history.length || status || sending) {
      view.scrollTop = view.scrollHeight;
    }
  },[history,status,proposal,sending]);

  function reset() {
    setSnapshot(null);setProposal(null);setStatus('');setUndo(false);
  }
  function switchConversation(data) {
    reset();
    setKind('');setPath('');setText('');
    setConversation(data?.conversation || null);
    setHistory(data?.messages || []);
    setSummary(data?.summary || '');
    setBefore(data?.before || 1);
    setSuggestions(pickSuggestions());
    if (!data?.messages?.length && scroll.current) scroll.current.scrollTop = 0;
  }
  async function openHistory(id) {
    const data=await request(fetchWithAuth,'history/'+id,undefined,'GET');
    switchConversation(data);
    setSidebarOpen(false);
  }
  function newConversation() {
    switchConversation();
    setSidebarOpen(false);
    showToast.info('已开启新对话');
  }
  function handleRemoved() {
    switchConversation();
    setHistoryVersion(v=>v+1);
  }

  async function sendChat(content, useScope) {
    const message={role:'user',content:content.trim()};
    setSending(message.content);
    const res=await request(fetchWithAuth,'chat',{
      conversationID:conversation?.id,revision:conversation?.revision,messages:[message],scope:useScope
    });
    setConversation(res.conversation);
    setSummary(res.summary || '');
    setHistory(prev=>[...prev,message,{role:'assistant',content:res.reply}]);
    setText('');setProposal(res.proposal);setUndo(false);
    setHistoryVersion(v=>v+1);
  }

  async function startGuided(suggestion, chosenPath) {
    if (busy) return;
    if (suggestion.needsPath && !chosenPath) {
      setPendingSuggestion(suggestion);
      setPicker(true);
      return;
    }
    reset();
    setKind(suggestion.kind || '');
    setPath(chosenPath || '');
    setBusy(true);setStatus('正在准备对话…');
    try {
      let useScope = {Kind:suggestion.kind || '', Path:chosenPath || '', File:'', Hash:undefined};
      if (['games','database','saves','directory'].includes(suggestion.kind)) {
        const info = await request(fetchWithAuth,'inspect',{Kind:suggestion.kind, Path:chosenPath || '', File:''});
        setSnapshot(info);
        useScope = {...useScope, Hash:info.Hash};
      }
      await sendChat(suggestion.prompt, useScope);
      setStatus('');
    } catch(e) { setStatus(e.message); }
    finally { setBusy(false); setSending(''); }
  }

  function chooseSuggestion(suggestion) {
    if (busy) return;
    if (suggestion.needsPath) {
      setPendingSuggestion(suggestion);
      setPicker(true);
      return;
    }
    startGuided(suggestion);
  }

  async function run(action) {
    if(busy)return;
    setBusy(true);setStatus('');
    try {
      if(action==='older'){
        const data=await request(fetchWithAuth,'history/'+conversation.id+'?before='+before,undefined,'GET');
        preserve.current=scroll.current.scrollHeight-scroll.current.scrollTop;
        setBefore(data.before);
        setHistory([...data.messages,...history]);
        return;
      }
      if(action==='compress'){
        setCompressOpen(false);
        const data=await request(fetchWithAuth,'history/'+conversation.id+'/compress',{revision:conversation.revision});
        setConversation(data.conversation);setSummary(data.summary);
        setHistoryVersion(v=>v+1);
        setStatus('已压缩上下文，原始消息仍保留在历史中。');
        return;
      }
      if(action==='apply'){
        const result = await request(fetchWithAuth,'apply',{scope,proposal});
        const next = result.snapshot;
        const fsChange = Kind === 'file' || Kind === 'directory';
        const reverse = Kind==='file' ? {Before:next?.Text,After:snapshot.Text} : Kind==='directory' ? {From:proposal.To,To:proposal.From} : null;
        setProposal(fsChange && !undo && next ? reverse : null);
        setUndo(fsChange && !undo && !!next);
        setSnapshot(next);
        setStatus(undo ? '已恢复' : fsChange ? '已应用修改。撤销仅在当前预览中可用。' : '已应用数据库或文件夹修改。');
        return;
      }
      const content=text.trim();
      if(!content)return;
      let useScope = scope;
      if (!Kind && !snapshot) {
        const auto = /存档|备份/.test(content) ? 'saves' : /游戏库|游戏|数据库|分类|名称|移动|文件夹|隐藏|横屏|标签|排序/.test(content) ? 'database' : '';
        if (auto) {
          try {
            const info = await request(fetchWithAuth,'inspect',{Kind:auto});
            setKind(auto);setSnapshot(info);
            useScope = {Kind:auto,Path:'',File:'',Hash:info.Hash};
          } catch { /* 自动读取失败时仍按普通对话处理 */ }
        }
      } else if (useScope.Kind && !useScope.Hash) {
        const info = await request(fetchWithAuth,'inspect',{Kind:useScope.Kind,Path:useScope.Path,File:''});
        setSnapshot(info);
        useScope = {...useScope,Hash:info.Hash};
      }
      await sendChat(content, useScope);
    }catch(e){setStatus(e.message)}
    finally{setBusy(false);setSending('')}
  }

  const field='bg-gray-100 dark:bg-white/10 rounded-xl p-3 text-sm w-full min-w-0';
  const pill='py-2 px-3 rounded-full text-xs font-bold shrink-0 ';
  const changeRows = (changes) => Object.entries(changes||{}).map(([key,value]) => (
    <div key={key} className="flex gap-2">
      <span className="text-gray-400 shrink-0 min-w-16">{dbFieldLabels[key]||key}</span>
      <span className="font-mono break-all">{typeof value==='string'?value:JSON.stringify(value)}</span>
    </div>
  ));
  let dbGameMap = null;
  if (snapshot?.Text && ['games','database'].includes(Kind)) {
    try {
      const parsed = JSON.parse(snapshot.Text);
      dbGameMap = Object.fromEntries((parsed['游戏']||[]).map(g=>[g.id,g]));
    } catch {}
  }
  const sidebarProps = {
    fetchWithAuth, channel, conversation, refreshKey: historyVersion,
    onNew: newConversation, onOpen: openHistory, onRemoved: handleRemoved,
  };
  return <section className="mx-auto w-full max-w-[1600px] p-4 pt-safe-top lg:p-4 h-full min-h-0 flex gap-4 select-text">
    <aside className="assistant-sidebar hidden lg:flex w-72 xl:w-80 shrink-0 min-h-0 rounded-[14px] bg-white/90 dark:bg-zinc-900/80 border border-black/5 dark:border-white/10 text-gray-900 dark:text-white p-4 flex-col gap-3">
      <ConversationSidebar {...sidebarProps} />
    </aside>
    <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-3">
      <header className="flex items-center gap-2 shrink-0 min-h-10">
        <button className="lg:hidden p-2 rounded-xl theme-badge" aria-label="打开对话侧栏" disabled={busy} onClick={()=>setSidebarOpen(true)}>
          <Menu size={20}/>
        </button>
        <div className="lg:hidden theme-btn-active p-1.5 rounded-xl shrink-0"><Bot size={21}/></div>
        <div className="flex-1 min-w-0">
          <h2 className="text-base lg:text-lg font-black truncate">{conversation?.title || '轻游戏智能体'}</h2>
          <p className="text-[11px] lg:text-xs truncate opacity-65">
            <span className="lg:hidden"><Link to="/me" className="hover:underline">{channel ? providers[channel.Provider]+' · '+channel.Model : '请到我的 → AI 配置启用渠道'}</Link></span>
            <span className="hidden lg:inline">只处理轻游戏项目内的文件、存档与数据库问题</span>
          </p>
        </div>
      </header>
      <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain no-scrollbar">
        <div className="space-y-3 text-sm py-2">
          {summary && <details className="rounded-xl p-3 theme-badge text-xs">
            <summary className="cursor-pointer font-bold">已压缩前 {conversation.compressed} 轮 · 查看摘要</summary>
            <p className="mt-2 whitespace-pre-wrap break-all">{summary}</p>
          </details>}
          {before>1 && <button disabled={busy} className="theme-accent-text w-full py-2" onClick={()=>run('older')}>加载更早的消息</button>}
          {history.map((m,i)=><div key={i} className={'px-4 py-3 rounded-[12px] text-[14px] font-medium leading-relaxed whitespace-pre-wrap break-words w-fit max-w-[93%] xl:max-w-[78%] '+(m.role==='user'?'ml-auto chat-bubble-out rounded-tr-none':'chat-bubble-in rounded-tl-none')}>{m.content}</div>)}
          {sending && <div className="px-4 py-3 rounded-[12px] text-[14px] font-medium leading-relaxed ml-auto whitespace-pre-wrap break-words w-fit max-w-[93%] xl:max-w-[78%] chat-bubble-out rounded-tr-none">{sending}</div>}
          {proposal && <div className="rounded-xl border border-amber-400 p-3 space-y-3">
            <strong>{undo?'撤销上次修改':'待确认的修改'} · {proposal.db ? (dbActionLabels[proposal.db.action]||proposal.db.action) + (proposal.db.action==='batch_update_games' ? (proposal.db.items?.length ? ` · ${proposal.db.items.length} 款` : proposal.db.ids?.length ? ` · ${proposal.db.ids.length} 个游戏` : '') : proposal.db.id ? ' #'+proposal.db.id : '') : (Kind==='file'?'游戏文件':'目录重命名')}</strong>
            {proposal.db ? (
              <div className="space-y-1.5 text-xs">
                {proposal.db.action === 'batch_update_games' ? (
                  proposal.db.items?.length ? proposal.db.items.map(item => (
                    <div key={item.id} className="rounded-xl bg-black/5 dark:bg-white/5 p-2 space-y-1">
                      <div className="font-bold">游戏 #{item.id}{dbGameMap?.[item.id]?.name ? ' · '+dbGameMap[item.id].name : ''}</div>
                      {changeRows(item.changes)}
                    </div>
                  )) : (
                    <div className="space-y-1">
                      <div><span className="text-gray-400">游戏 ID：</span><span className="font-mono break-all">{(proposal.db.ids||[]).join(', ')}</span></div>
                      {changeRows(proposal.db.changes)}
                    </div>
                  )
                ) : proposal.db.action === 'move_game_folder' ? (
                  <div className="space-y-1">
                    <div><span className="text-gray-400">游戏：</span><span className="font-bold">{dbGameMap?.[proposal.db.id]?.name || ('#'+proposal.db.id)}</span></div>
                    <div><span className="text-gray-400">原路径：</span><span className="font-mono break-all">{dbGameMap?.[proposal.db.id]?.resolved_path || '当前挂载路径'}</span></div>
                    <div><span className="text-gray-400">新路径：</span><span className="font-mono break-all">{proposal.db.to}</span></div>
                  </div>
                ) : changeRows(proposal.db.changes)}
              </div>
            ) : !undo && <><pre className="max-h-44 overflow-auto whitespace-pre-wrap break-all text-red-500">− {proposal.From||proposal.Before}</pre>
            <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-all text-emerald-600">+ {proposal.To||proposal.After}</pre></>}
            <button className={pill+'theme-btn-active'} disabled={busy} onClick={()=>run('apply')}>{undo?'撤销':'确认应用'}</button>
            <button className={pill} disabled={busy} onClick={()=>setProposal(null)}>关闭</button>
          </div>}
        </div>
      </div>
      {(status || busy) && <p role="status" className="shrink-0 text-xs opacity-70 px-1">{busy?'正在处理…':status}</p>}
      {!history.length && !busy && <div className="shrink-0 flex flex-wrap gap-2 justify-start" aria-label="快捷提示">
        {suggestions.map(s=><button key={s.id} disabled={busy} onClick={()=>chooseSuggestion(s)}
          className="rounded-2xl px-4 py-2.5 text-xs sm:text-sm font-semibold bg-white dark:bg-white/10 border border-black/5 dark:border-white/10 shadow-sm hover:border-[var(--theme-accent)] hover:text-[var(--theme-accent)] transition-colors disabled:opacity-50">
          {s.label}
        </button>)}
      </div>}
      <div className="shrink-0 rounded-[12px] bg-white dark:bg-zinc-800 shadow-lg p-3">
        <div className="flex gap-2 items-center">
          <textarea className={field+' h-[72px] resize-none overflow-y-auto overscroll-contain leading-6'} rows={2} maxLength={8000}
            aria-label="输入消息" placeholder="输入消息…" value={text} disabled={busy} onChange={e=>setText(e.target.value)}
            onKeyDown={e=>{
              if(e.key==='Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing){
                e.preventDefault();e.currentTarget.nextElementSibling.click();
              }
            }} />
          <button aria-label="发送" disabled={busy||!channel||!text.trim()} onClick={()=>run('chat')} className="rounded-full p-3 theme-btn-active disabled:opacity-30"><Send size={18}/></button>
        </div>
        <div className="flex items-center justify-between gap-2 text-xs mt-2">
          <span className="opacity-70">{conversation ? '已保存 · '+conversation.rounds+' 轮' : '对话将保存到服务器'}</span>
          <button disabled={busy||!channel||!conversation||conversation.rounds===conversation.compressed}
            className="theme-accent-text font-bold flex items-center gap-1 shrink-0 disabled:opacity-40"
            onClick={()=>setCompressOpen(true)}><Minimize2 size={14}/>压缩对话</button>
        </div>
      </div>
    </div>
    {sidebarOpen && createPortal(
      <div className="fixed inset-0 z-[300] bg-black/50 backdrop-blur-sm lg:hidden flex" onClick={e=>{if(e.target===e.currentTarget)setSidebarOpen(false)}}>
        <aside role="dialog" aria-modal="true" aria-label="对话侧栏" className="assistant-sidebar w-[86vw] max-w-xs h-full bg-white dark:bg-zinc-900 text-gray-900 dark:text-white p-4 flex flex-col gap-3 shadow-xl">
          <ConversationSidebar {...sidebarProps} onClose={()=>setSidebarOpen(false)} />
        </aside>
      </div>, document.body)}
    <CustomModal isOpen={compressOpen} title="压缩对话" confirmText="生成摘要" onClose={()=>setCompressOpen(false)}
      onConfirm={()=>run('compress')}>
      <p className="text-sm leading-relaxed">将调用当前模型生成摘要，消耗一次请求。后续对话使用摘要和新增消息，完整记录仍可查看。</p>
    </CustomModal>
    <PathPicker library assistant isOpen={picker} onClose={()=>{setPicker(false);setPendingSuggestion(null);}}
      onConfirm={p=>{const s=pendingSuggestion;setPicker(false);setPendingSuggestion(null);if(s)startGuided(s,p);}}
      {...{fetchWithAuth,isDark}} />
  </section>;
}
