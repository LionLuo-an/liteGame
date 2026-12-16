// Loaded only by mock/vite.config.mjs, before the application entry.
import { getUserCacheKeys } from '../src/utils/listCache';

const scene = sessionStorage.getItem('mock.scene');
const empty = scene === 'empty';
const role = sessionStorage.getItem('mock.role') || 'admin';
const players = ['星野','橘子汽水','小满','蓝莓派','雾岛','北极星'].map((nickname,i)=>({
  id:i+1, username:'demo'+i, nickname, role:i?'user':role, total_play_time:1328-i*137,
  playTime:1328-i*137, category_permissions:'[1,2,3,4,5]', created_at:Date.now()-86400000*(i+1)
}));
const me = players[0];
const categories = ['休闲益智','动作冒险','竞速体育','双人合作','经典街机'].map((name,i)=>({id:i+1,name,sort_order:i}));
const names = ['云海探险','星际快递','糖果工坊','落日飞车','深海来信','泡泡研究所','霓虹街区','小小远征队','风之峡谷','果冻大作战','月球漫步','极限滑雪','像素乐园','森林音乐会','迷你足球','夏日冲浪','奇妙游乐场','天空之城','双人挑战','极速前进','积木大师','跳跳岛','欢乐拼图','花园物语'];
const colors = [['#2bc8ce','#1669aa'],['#af84ff','#5430b8'],['#ffcd63','#ee6844'],['#ff8e96','#742678'],['#66cef9','#194ebb'],['#a1df64','#138f74']];
function cover(i){
  const [a,b] = colors[i%colors.length];
  const ears = ['M-59 -26L-57 -75L-17 -51M59 -26L57 -75L17 -51','M-6 -46V-70h12v24M-17 -82h34v19h-34','M-40 -30Q-70 -110 -30 -86L-15 -31M40 -30Q70 -110 30 -86L15 -31'][i%3];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 270">
    <defs><linearGradient id="sky" x2=".4" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
    <rect width="480" height="270" fill="url(#sky)"/>
    <circle cx="245" cy="140" r="116" fill="#fff" opacity=".14"/>
    <path fill="#fff" opacity=".22" d="M0 220L95 105L200 216L365 80L480 195V270H0Z"/>
    <path fill="#fff" d="M124 52l6 15 15 6-15 6-6 15-6-15-15-6 15-6Zm235 94 4 11 11 4-11 4-4 11-4-11-11-4 11-4Z"/>
    <ellipse cx="240" cy="220" rx="72" ry="10" fill="#152546" opacity=".25"/>
    <g transform="translate(240 142) rotate(${i%2?10:-9})" fill="#fff8e8"><path d="${ears}"/>
    <rect x="-63" y="-49" width="126" height="106" rx="${i%2?28:50}"/>
    <g fill="#18223c"><ellipse cx="-24" cy="-6" rx="8" ry="13"/><ellipse cx="24" cy="-6" rx="8" ry="13"/>
    <path d="M-12 15Q0 30 12 15" stroke="#18223c" stroke-width="6" fill="none" stroke-linecap="round"/></g>
    <g fill="#ff9d88"><circle cx="-42" cy="12" r="7"/><circle cx="42" cy="12" r="7"/></g></g></svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
const games = empty?[]:names.map((name,i)=>({
  id:i+1,name,category_id:i%5+1,game_type:['H5','H5','H5','FC','SNES','MD','ARCADE','GBA'][i%8],
  cover_path:cover(i),mount_path:'/demo/'+name,tag:['hot','new','default','default'][i%4],
  sort_order:i,is_landscape:1,is_hidden:0,players:168-i*6,score:98-i*2,created_at:Date.now()-i*3600000
}));
const rooms=games.slice(3,7).map((g,i)=>({
  id:'room'+i,room_name:['周末开黑','新手练习室','一起通关吧','街机挑战赛'][i],
  owner_name:players[i+1].nickname,game_id:g.id,game_name:g.name,game_type:g.game_type,
  cover_path:g.cover_path,rom_name:g.name+'.zip',max_players:2,current_players:i===2?2:1,has_password:i===1
}));
const messages = empty?[]:['晚上有人一起闯关吗？','我刚开了一个双人房间，来大厅找我吧！','来了，今天挑战最后一关 🎮','算我一个，下一局见～'].map((content,i)=>{
  const p=players[(i+2)%4];
  return {id:i+1,user_id:p.id,nickname:p.nickname,username:p.username,content,created_at:Date.now()-60000*(4-i)};
});

localStorage.setItem('litegame_user',JSON.stringify(me));
localStorage.setItem('litegame_recent_games_list',JSON.stringify(games.slice(0,4).map(({id,name,is_landscape})=>({id,name,is_landscape}))));
for (const id of [me.id,'anon']) Object.values(getUserCacheKeys(id)).forEach(k=>localStorage.removeItem(k));
sessionStorage.removeItem('cache_chat_history');
const sample = games.slice(0,3).map(g=>({Folder:g.name,Name:g.name,Kind:g.game_type}));
let settings = [{Provider:'deepseek',Model:'demo-model',Active:true}];
const data = {
  'auth/verify':{authenticated:true,user:me},'auth/login':{user:me},'auth/register':{user:me},
  'public/version':{version:'1.1.0-mock'},'public/settings':{allow_registration:'true'},
  games,categories,'games/stats':{count:games.length,last_updated:1},
  'categories/stats':{count:categories.length,last_updated:1},'games/changes':{upserts:games,removed_ids:[]},
  'chat/history':messages,'netplay/rooms':{rooms},'leaderboard/playtime':empty?[]:players,
  'leaderboard/hotgames':games.slice(0,10),'admin/users':players,'user/profile':me,
  'user/backups':empty?[]:[{id:1,title:'周末存档',created_at:Date.now()-600000}],
  'admin/ai/inspect':{Text:'目录 "星际快递" H5\n文件 "index.html" 2048 B\n文件 "云海探险.zip" 4096 B',Hash:'mock'},
  'admin/library/preview':{items:sample,warning:''}
};

function previewHistory(url,method,body) {
  const key='mock.ai.history';
  const threads=JSON.parse(sessionStorage.getItem(key)||'[]');
  const [,action,id,sub]=url.pathname.match(/ai\/(chat|history)(?:\/(\d+))?(?:\/(compress))?$/)||[];
  const item=threads.find(t=>t.conversation.id===Number(id||body.conversationID));
  const save=list=>sessionStorage.setItem(key,JSON.stringify(list));
  if (method==='DELETE') {
    save(id?threads.filter(t=>t!==item):[]);
    return {ok:true};
  }
  if(action==='chat'){
    const msg=body.messages.at(-1);
    const t=item||{conversation:{id:Date.now(),title:msg.content.slice(0,30),rounds:0,compressed:0,revision:0},messages:[],summary:''};
    const reply='这是本地模拟回复，你可以测试长文本、切换对话和压缩记录。';
    t.messages.push(msg,{role:'assistant',content:reply});
    t.conversation.rounds++;
    t.conversation.revision++;
    t.conversation.updatedAt=Date.now();
    save([t,...threads.filter(other=>other!==item)]);
    return {reply,conversation:t.conversation,summary:t.summary};
  }
  if(!id)return threads.map(t=>t.conversation);
  if(sub==='compress'){
    item.summary='模拟摘要 · '+item.conversation.title;
    item.conversation.compressed=item.conversation.rounds;
    item.conversation.revision++;
    save(threads);
  }
  return {...item,before:1};
}

const originalFetch=window.fetch.bind(window);
window.fetch=async(input,options={})=>{
  const url=new URL(input.url || input,location.origin);
  if(!url.pathname.startsWith('/api/')) return originalFetch(input,options);
  const path=url.pathname.slice(5);
  const body=typeof options.body==='string'?JSON.parse(options.body):{};
  let value=data[path] ?? {};
  if(path==='admin/ai/chat'||path.startsWith('admin/ai/history'))value=previewHistory(url,options.method,body);
  if(path.endsWith('/roms')) value={roms:['双人挑战.zip','天空之城.zip']};
  if(path==='admin/accessible-paths/browse'){
    const current_path=url.searchParams.get('path')||'';
    value={current_path,entries:current_path?[]:[{name:'示例游戏',path:'/demo'}]};
  }
  if(path==='admin/ai/settings'){
    if(options.method==='DELETE')settings=settings.filter(s=>s.Provider!==body.provider);
    if(options.method==='PUT')settings=[{Provider:body.provider,Model:body.model,Active:true}];
    value=settings;
  }
  if(path==='admin/library/import')value={count:body.items.length};
  if(scene==='slow' && ['games','categories','chat/history','netplay/rooms','admin/ai/chat'].includes(path)){
    await new Promise(resolve=>setTimeout(resolve,1600));
  }
  return new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
};

// Leave Vite's own hot-reload socket intact.
const NativeSocket=window.WebSocket;
class PreviewSocket {
  readyState=NativeSocket.CONNECTING;
  constructor(chat){
    this.chat=chat;
    queueMicrotask(()=>{
      if(this.readyState===NativeSocket.CLOSED)return;
      this.readyState=NativeSocket.OPEN;
      this.onopen?.();
      if(!chat)this.receive({type:'event',event:'connect'});
    });
  }
  receive(value){this.onmessage?.({data:JSON.stringify(value)});}
  send(raw){
    const msg=JSON.parse(raw);
    if(this.chat){
      const entry={...msg,id:Date.now(),user_id:me.id};
      messages.push(entry);
      this.receive(entry);
    }else if(msg.event==='join-room'){
      this.receive({type:'ack',id:msg.id,args:[null,{'1_demo':{player_name:'小满'},[msg.data.extra.userid]:msg.data.extra}]});
    }
  }
  close(){this.readyState=NativeSocket.CLOSED;}
}
window.WebSocket=new Proxy(NativeSocket,{construct(target,args){
  const path=new URL(args[0],location.href).pathname;
  if(path==='/ws/chat'||path==='/ws/netplay')return new PreviewSocket(path==='/ws/chat');
  return Reflect.construct(target,args);
}});

