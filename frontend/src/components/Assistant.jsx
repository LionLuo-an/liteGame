import ConversationHistory from './ConversationHistory';
import CustomModal from './profile/CustomModal';
import CustomSelect from './profile/CustomSelect';
import React, { useEffect, useState, useRef } from 'react';
import { Navigate, Link } from 'react-router-dom';
import { Bot, Send, FolderOpen, History, Plus, Minimize2 } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { request, providers } from './profile/AISettings';
import Library from './profile/Library';
import PathPicker from './profile/PathPicker';
import { showToast } from './Toast';

const types = {'':'纯对话', batch:'批量添加', directory:'目录扫描', archive:'压缩包', file:'游戏文件', games:'游戏库', saves:'我的存档'};
const prompts = {directory:'分析目录中的游戏类型和重复项，建议如何整理', archive:'检查清单，找出入口文件和可能缺失的资源', file:'分析加载问题，给出一处具体的优化修改', games:'找出疑似重复的游戏和分类问题', saves:'分析备份的大小变化与格式异常'};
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
  const [summary,setSummary] = useState('');
  const [before,setBefore] = useState(1);
  const [historyOpen,setHistoryOpen] = useState(false);
  const [compressOpen,setCompressOpen] = useState(false);
  const [sending,setSending] = useState('');
  const scroll = useRef(null);
  const preserve = useRef(null);
  const [picker,setPicker] = useState(false);
  const [Kind,setKind] = useState('');
  const [Path,setPath] = useState('');
  const [files,setFiles] = useState([]);
  const [File,setFile] = useState('');
  const [snapshot,setSnapshot] = useState(null);
  const [proposal,setProposal] = useState(null);
  const [undo,setUndo] = useState(false);
  const batch = Kind === 'batch';
  const isDark = document.documentElement.classList.contains('dark');
  const needsFile = Kind === 'file' || Kind === 'archive';
  const needsPath = needsFile || Kind === 'directory';
  const scope = {Kind,Path,File,Hash:snapshot?.Hash};
  useEffect(()=>{
    request(fetchWithAuth,'settings',undefined,'GET').then(list=>setChannel(list.find(c=>c.Active))).catch(e=>setStatus(e.message));
  },[fetchWithAuth]);
  React.useLayoutEffect(()=>{
    const view = scroll.current;
    if (!view) return;
    if (preserve.current !== null) {
      view.scrollTop = view.scrollHeight - preserve.current;
      preserve.current = null;
    } else if (!batch && (history.length || status || sending)) {
      view.scrollTop = view.scrollHeight;
    }
  },[history,status,proposal,sending,batch]);
  function switchConversation(data) {
    reset();
    setKind('');setFile('');setPath('');setText('');
    setConversation(data?.conversation || null);
    setHistory(data?.messages || []);
    setSummary(data?.summary || '');
    setBefore(data?.before || 1);
  }
  async function openHistory(id) {
    const data=await request(fetchWithAuth,'history/'+id,undefined,'GET');
    switchConversation(data);
    setHistoryOpen(false);
  }
  function reset() {
    setSnapshot(null);setProposal(null);setStatus('');setUndo(false);
  }
  useEffect(()=>{
    let current=true;
    setFiles([]);
    if (needsFile && Path) request(fetchWithAuth,'inspect',{Kind:'directory',Path}).then(data=>{
      const names = data.Text.split('\n').flatMap(line=>{
        const match = line.match(/^文件 (".*") \d+ B$/);
        if(!match)return [];
        try { return [JSON.parse(match[1])]; } catch { return []; }
      });
      if(current) setFiles(names.filter(name=>Kind==='archive'?/\.(zip|rar|7z)$/i.test(name):/\.(html?|css|m?js|json)$/i.test(name)));
    }).catch(()=>{if(current)setStatus('无法列出文件，请检查目录权限')});
    return ()=>{current=false};
  },[Kind,Path,needsFile,fetchWithAuth]);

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
        setStatus('已压缩上下文，原始消息仍保留在历史中。');
        return;
      }
      if(action==='inspect'){
        reset();
        setSnapshot(await request(fetchWithAuth,'inspect',scope));
        return;
      }
      if(action==='apply'){
        const result = await request(fetchWithAuth,'apply',{scope,proposal});
        const next = result.snapshot;
        const reverse = Kind==='file' ? {Before:next?.Text,After:snapshot.Text} : {From:proposal.To,To:proposal.From};
        setProposal(!undo && next ? reverse : null);
        setUndo(!undo && !!next);
        setSnapshot(next);
        setStatus(undo ? '已恢复' : '已应用修改。撤销仅在当前预览中可用。');
        return;
      }
      const message={role:'user',content:text.trim()};
      setSending(message.content);
      const res=await request(fetchWithAuth,'chat',{
        conversationID:conversation?.id,revision:conversation?.revision,messages:[message],scope
      });
      setConversation(res.conversation);
      setSummary(res.summary || '');
      setHistory([...history,message,{role:'assistant',content:res.reply}]);
      setText('');setProposal(res.proposal);setUndo(false);
    }catch(e){setStatus(e.message)}
    finally{setBusy(false);setSending('')}
  }
  const field='bg-gray-100 dark:bg-white/10 rounded-xl p-3 text-sm w-full min-w-0';
  const pill='py-2 px-3 rounded-full text-xs font-bold shrink-0 ';
  return <section className="max-w-3xl mx-auto p-4 pt-safe-top h-full min-h-0 w-full flex flex-col gap-3 select-text">
    <header className="flex items-center gap-2 shrink-0">
      <Bot size={38} className="theme-btn-active p-2 rounded-2xl" />
      <div className="flex-1 min-w-0"><h1 className="text-lg font-black truncate">{conversation?.title || 'AI 助手'}</h1>
        <Link to="/me" className="block text-xs truncate opacity-70">{channel ? providers[channel.Provider]+' · '+channel.Model : '请到我的 → AI 配置启用渠道'}</Link>
      </div>
      <button className={pill+'theme-badge flex items-center gap-1'} disabled={busy} onClick={()=>setHistoryOpen(true)}>
        <History size={15}/>历史
      </button>
      <button className={pill+'theme-btn-active flex items-center gap-1'} disabled={busy} onClick={()=>{switchConversation();showToast.info('已开启新对话');}}>
        <Plus size={15}/>新对话
      </button>
    </header>
    <div className="flex gap-2 overflow-x-auto no-scrollbar shrink-0 py-1" aria-label="快捷操作">
      {Object.entries(types).map(([k,v])=><button key={k} disabled={busy} aria-pressed={Kind===k}
        className={pill+(Kind===k?'theme-btn-active':'bg-gray-200 dark:bg-white/10')}
        onClick={()=>{
          reset();setKind(k);setFile('');
          if(scroll.current)scroll.current.scrollTop=0;
        }}>{v}</button>)}
    </div>
    <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain no-scrollbar">
    {batch ? <Library {...{fetchWithAuth,isDark}} /> : <>
    <fieldset disabled={busy} className="space-y-3 min-w-0">
      {needsPath && <button className={field+' text-left break-all'} onClick={()=>setPicker(true)}><FolderOpen size={16} className="inline mr-2"/>{Path || '选择已授权的目录'}</button>}
      {needsFile && files.length>0 && <CustomSelect label="选择文件" value={File}
        placeholder="从当前目录选择文件" disabled={busy}
        onChange={name=>{reset();setFile(name)}}
        options={files.map(name=>({value:name,label:name}))} />}
      {needsFile && <input className={field} value={File} onChange={e=>{reset();setFile(e.target.value)}} placeholder={Kind==='archive'?'输入文件名，如 game.zip、game.7z、game.rar':'输入文件名，如 index.html 或 main.js（最多 64 KB）'} />}
      {Kind && <button className="text-sm font-bold text-blue-500" disabled={(needsPath&&!Path)||(needsFile&&!File)} onClick={()=>run('inspect')}>{snapshot?'重新读取':'本地读取并预览'}</button>}
      {snapshot && <details open className="bg-white dark:bg-white/5 rounded-2xl p-3 text-xs">
        <summary>随消息发送的资料 · {types[Kind]}</summary>
        <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all">{snapshot.Text}</pre>
      </details>}
    </fieldset>
    <div className="space-y-3 text-sm py-2">
      {summary && <details className="rounded-xl p-3 theme-badge text-xs">
        <summary className="cursor-pointer font-bold">已压缩前 {conversation.compressed} 轮 · 查看摘要</summary>
        <p className="mt-2 whitespace-pre-wrap break-all">{summary}</p>
      </details>}
      {before>1 && <button disabled={busy} className="theme-accent-text w-full py-2" onClick={()=>run('older')}>加载更早的消息</button>}
      {!history.length && <div className="py-4"><h2 className="font-bold text-xl">今天要检查什么？</h2>
        <p className="mt-2 opacity-70">选择资料后可分析游戏、检查存档或生成修改建议。发送前请确认预览内容可提供给当前 AI 渠道。</p>
        {Kind && <button className="mt-4 text-left font-bold text-blue-500" onClick={()=>setText(prompts[Kind])}>{prompts[Kind]} →</button>}
      </div>}
      {history.map((m,i)=><div key={i} className={'rounded-2xl p-4 whitespace-pre-wrap break-words w-fit max-w-[93%] '+(m.role==='user'?'ml-auto theme-btn-active':'bg-white dark:bg-zinc-800')}>{m.content}</div>)}
      {sending && <div className="rounded-2xl p-4 ml-auto whitespace-pre-wrap break-words w-fit max-w-[93%] theme-btn-active">{sending}</div>}
      {proposal && <div className="rounded-xl border border-amber-400 p-3 space-y-3">
        <strong>{undo?'撤销上次修改':'待确认的修改'} · {Kind==='file'?File:'目录重命名'}</strong>
        {!undo && <><pre className="max-h-44 overflow-auto whitespace-pre-wrap break-all text-red-500">− {proposal.From||proposal.Before}</pre>
        <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-all text-emerald-600">+ {proposal.To||proposal.After}</pre></>}
        <button className={pill+'theme-btn-active'} disabled={busy} onClick={()=>run('apply')}>{undo?'撤销':'确认应用'}</button>
        <button className={pill} disabled={busy} onClick={()=>setProposal(null)}>关闭</button>
      </div>}
      <p role="status" className="opacity-75">{busy?'正在处理…':status}</p>
    </div>
    </>}
    </div>
    {!batch && <div className="shrink-0 rounded-2xl bg-white dark:bg-zinc-800 shadow-lg p-3">
      <div className="flex gap-2 items-center">
        <textarea className={field+' h-[72px] resize-none overflow-y-auto overscroll-contain leading-6'} rows={2} maxLength={8000}
          aria-label="输入消息" placeholder="输入消息…" value={text} disabled={busy} onChange={e=>setText(e.target.value)}
          onKeyDown={e=>{
            if(e.key==='Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing){
              e.preventDefault();e.currentTarget.nextElementSibling.click();
            }
          }} />
        <button aria-label="发送" disabled={busy||!channel||!text.trim()||(Kind&&!snapshot)} onClick={()=>run('chat')} className="rounded-full p-3 theme-btn-active disabled:opacity-30"><Send size={18}/></button>
      </div>
      <div className="flex items-center justify-between gap-2 text-xs mt-2">
        <span className="opacity-70">{conversation ? '已保存 · '+conversation.rounds+' 轮' : '对话将保存到服务器'}{snapshot?' · 附预览资料':''}</span>
        <button disabled={busy||!channel||!conversation||conversation.rounds===conversation.compressed}
          className="theme-accent-text font-bold flex items-center gap-1 shrink-0 disabled:opacity-40"
          onClick={()=>setCompressOpen(true)}><Minimize2 size={14}/>压缩对话</button>
      </div>
    </div>}
    {historyOpen && <ConversationHistory fetchWithAuth={fetchWithAuth} activeId={conversation?.id}
      onOpen={openHistory} onRemoved={()=>switchConversation()} onClose={()=>setHistoryOpen(false)} />}
    <CustomModal isOpen={compressOpen} title="压缩对话" confirmText="生成摘要" onClose={()=>setCompressOpen(false)}
      onConfirm={()=>run('compress')}>
      <p className="text-sm leading-relaxed">将调用当前模型生成摘要，消耗一次请求。后续对话使用摘要和新增消息，完整记录仍可查看。</p>
    </CustomModal>
    <PathPicker library isOpen={picker} onClose={()=>setPicker(false)} onConfirm={p=>{reset();setFile('');setPath(p);setPicker(false)}} {...{fetchWithAuth,isDark}} />
  </section>;
}
