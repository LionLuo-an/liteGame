import CustomSelect from './CustomSelect';
import React, { useEffect, useState } from 'react';
import PathPicker from './PathPicker';

export default function Library({ fetchWithAuth, isDark }) {
  const [ai, setAI] = useState(false);
  const [path, setPath] = useState('');
  const [picker, setPicker] = useState(false);
  const [categories, setCategories] = useState([]);
  const [category, setCategory] = useState('');
  const [rows, setRows] = useState([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const selected = rows.filter(row => row.checked);


  useEffect(() => {
    fetchWithAuth('/api/categories').then(async res => {
      if (!res.ok) throw Error();
      setCategories(await res.json());
    }).catch(() => setMessage('无法加载分类，请重新进入页面'));
  }, [fetchWithAuth]);

  async function run(preview) {
    setBusy(true);
    setMessage('');
    if (preview) setRows([]);
    try {
      const payload = preview ? { path, ai }
        : { path, category: Number(category), items: selected };
      const res = await fetchWithAuth('/api/admin/library/' + (preview ? 'preview' : 'import'), {
        method: 'POST', body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.error || '请求失败');
      if (preview) {
        setRows(data.items.map(row => ({ ...row, checked: true })));
        setMessage(data.warning || (data.items.length ? '请核对名称和分类，确认后所选游戏将上架。' : '没有可新增的游戏，请检查目录层级、格式或重复路径。'));
      } else {
        setRows([]);
        setMessage('已添加 ' + data.count + ' 款游戏。可再次扫描剩余目录。');
      }
    } catch (error) {
      setMessage(error.message || '请求失败，请重试');
    } finally { setBusy(false); }
  }

  const field = 'w-full rounded-xl p-3 bg-gray-100 dark:bg-zinc-800 text-sm';
  const button = 'w-full rounded-full theme-btn-active py-3 font-bold disabled:opacity-40';
  return <fieldset disabled={busy} className="mx-auto max-w-xl p-5 pb-24 space-y-4 text-sm">
    <label className="flex gap-2"><input type="checkbox" checked={ai} onChange={e => setAI(e.target.checked)} />将目录名和类型交给当前 AI 渠道整理</label>
    <button className={field + ' text-left break-all'} onClick={() => setPicker(true)}>{path || '选择游戏所在的父目录 ›'}</button>
    <p className="opacity-75">需 NAS 授权或在服务器设置 ACCESSIBLE_PATHS。每批最多 50 个直接子目录。每个目录包含 index.html、index.htm 或同一平台的 ROM。跳过已挂载的目录。</p>
    <button className={button} disabled={!path} onClick={() => run(true)}>{ai ? '扫描并用 AI 整理名称' : '扫描预览'}</button>
    <p role="status">{busy ? '处理中…' : message}</p>
    {!!rows.length && <>
      <CustomSelect label="游戏分类" value={category} onChange={setCategory} disabled={busy || !categories.length}
        placeholder={categories.length ? '选择统一分类' : '请先在管理面板创建分类'}
        options={categories.map(cat=>({value:cat.id,label:cat.name}))} />
      <button onClick={() => setRows(rows.map(row => ({...row, checked: selected.length !== rows.length})))}>{selected.length === rows.length ? '取消全选' : '全选'} · {selected.length}/{rows.length}</button>
      {rows.map((row, i) => {
        const update = patch => setRows(prev => prev.map((item, j) => i === j ? {...item, ...patch} : item));
        return <div key={row.Folder} className="flex gap-3 items-center">
          <input aria-label={'选择 ' + row.Folder} type="checkbox" checked={row.checked} onChange={e => update({checked:e.target.checked})} />
          <div className="min-w-0 flex-1"><p className="text-xs opacity-70 break-all mb-1">{row.Kind} · {row.Folder}</p>
            <input aria-label="游戏名" className={field} maxLength={100} value={row.Name} onChange={e => update({Name:e.target.value})} /></div>
        </div>;
      })}
      <button className={button} disabled={!category || !selected.length || selected.some(row => !row.Name.trim())} onClick={() => run(false)}>确认添加 {selected.length} 款游戏</button>
    </>}
    <PathPicker library isOpen={picker} onClose={() => setPicker(false)} onConfirm={value => {
      setPath(value); setPicker(false); setRows([]); setMessage('');
    }} {...{fetchWithAuth, isDark}} />
  </fieldset>;
}
