// Run from frontend with node netplay.browser.test.mjs (CHROME_PATH optional).
import {build} from 'esbuild';
import {readFileSync, mkdtempSync, rmSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';

const html = readFileSync('public/emulator/emulatorjs.html','utf8');
const host = html.slice(html.indexOf('function setupHostRemotePlay('),html.indexOf('// 按键连击 (Turbo)'));
const bundle = await build({stdin:{resolveDir:process.cwd(),loader:'jsx',contents:`
import React from 'react';
import {createRoot} from 'react-dom/client';
import Guest from './src/components/RemotePlayGuest.jsx';
const report = data => fetch('/result',{method:'POST',body:JSON.stringify(data)});
window.onerror = msg => report({error:String(msg)});
window.onunhandledrejection = ev => report({error:String(ev.reason)});
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
let socket,joins=0,offers=0,inputs=[],openCount=0;
const sync = {current:null};
const events = {};
const netplayRoomId='local',netplayRoomName='Test',netplayPlayerName='Host',netplayPassword='',serverBase='',gameId=1;
const send = msg => setTimeout(()=>socket?.onmessage?.({data:JSON.stringify(msg)}),0);
const route = (event,data)=>send({type:'event',event,data});
// Only the signaling relay and emulator are simulated. The actual host and
// React guest use browser canvas, audio, ICE, RTP, and the input DataChannel.
window.__litegameNetplayIO=()=>({
  on(type,fn){events[type]=fn},
  emit(event,data,ack){
    if(event==='open-room'){openCount++;ack(null)}
    if(event==='data-message'){
      if(data.rtc?.type==='offer')offers++;
      route(event,data);
    }
  }, disconnect(){}
});
window.WebSocket = class {
  static OPEN=1;
  readyState=1;
  constructor(){ socket=this;route('connect'); }
  send(payload){
    const {id,event,data}=JSON.parse(payload);
    if(event==='join-room'){
      if(++joins>1)throw Error('parent render rejoined room');
      const users={ '1_host':{player_name:'1P'}, [data.extra.userid]:data.extra };
      send({type:'ack',id,args:[null,users]});
      events['users-updated'](users);
    }else if(event==='data-message')events[event](data);
  }
  close(){this.readyState=3}
};
const canvas=document.createElement('canvas');
canvas.width=160;canvas.height=120;
document.body.appendChild(canvas);
const ctx=canvas.getContext('2d');
const audio=new AudioContext(),oscillator=audio.createOscillator(),dest=audio.createMediaStreamDestination();
oscillator.connect(dest);oscillator.start();audio.resume();
window.__lgAudioStream=dest.stream;
window.EJS_emulator={canvas,gameManager:{simulateInput(...args){inputs.push(args)}}};
let tick=0;
setInterval(()=>{ctx.fillStyle=++tick%8<4?'red':'blue';ctx.fillRect(0,0,160,120)},33);
${host}
setupHostRemotePlay('test.nes');
events.connect();
function Test(){
 const [,setPlayers]=React.useState([]);
 const [,setStatus]=React.useState('');
 return <Guest roomConfig={{roomId:'local',gameId:1}} user={{username:'2P'}}
 onPlayersChange={setPlayers} onStatusChange={setStatus} onRoomClosed={()=>{}}
 syncSignalRef={sync} isMobile={false}/>;
}
const app=createRoot(document.getElementById('root'));
app.render(<Test/>);
const waitFor=async(fn,label)=>{
 for(let i=0;i<120;i++){if(fn())return;await delay(60)}
 throw Error(label+' '+document.body.innerText.slice(0,100)+' joins='+joins+' offers='+offers);
};
async function frames(){
 const v=document.querySelector('video');
 await waitFor(()=>v.videoWidth===160 && !v.paused && v.srcObject?.getAudioTracks().length===1,'missing tracks');
 const probe=document.createElement('canvas').getContext('2d');
 const colors=new Set();
 await waitFor(()=>{
   probe.drawImage(v,0,0);
   const p=probe.getImageData(1,1,1,1).data;
   if(p[0]>140)colors.add('red');
   if(p[2]>140)colors.add('blue');
   return colors.size===2;
 },'frozen frames');
}
await waitFor(()=>document.querySelector('video'),'no player');
await frames();
window.dispatchEvent(new KeyboardEvent('keydown',{code:'ArrowRight'}));
await waitFor(()=>inputs.some(([p,k,v])=>p===1&&k===7&&v===1),'no input');
const old=document.querySelector('video').srcObject;
sync.current();
await waitFor(()=>offers===2 && document.querySelector('video').srcObject!==old,'resync failed');
await frames();
await waitFor(()=>inputs.some(([p,k,v])=>p===1&&k===7&&v===0),'held key was not released');
if(joins!==1||openCount!==1)throw Error('unexpected room churn');
app.unmount();
events['users-updated']({'1_host':{}});
await report({pass:true,joins,offers,inputs,video:'red and blue before/after resync',audio:'present'});
`},write:false,bundle:true,format:'esm',define:{'process.env.NODE_ENV':'"production"'}});
const chrome=process.env.CHROME_PATH||['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome'].find(existsSync);
if(!chrome)throw Error('Set CHROME_PATH to a Chromium browser');
let finish;
const result=new Promise(resolve=>finish=resolve);
const server=createServer((req,res)=>{
 if(req.url==='/result'){
   let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{res.end();finish(JSON.parse(body))});return;
 }
 if(req.url==='/test.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents);return}
 res.setHeader('Content-Type','text/html');res.end('<div id="root"></div><script type="module" src="/test.js"></script>');
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const dir=mkdtempSync(join(tmpdir(),'litegame-webrtc-'));
const browser=spawn(chrome,['--headless','--no-first-run','--disable-background-networking','--autoplay-policy=no-user-gesture-required','--user-data-dir='+dir,'http://127.0.0.1:'+server.address().port],{windowsHide:true,stdio:'ignore'});
const timer=setTimeout(()=>finish({error:'test timeout'}),30000);
browser.once('exit',code=>finish({error:'browser exited '+code}));
try{
 const outcome=await result;
 console.log(outcome);
 if(!outcome.pass)process.exitCode=1;
}finally{
 clearTimeout(timer);
 server.close();server.closeAllConnections();
 if(browser.exitCode===null){const exited=once(browser,'exit');browser.kill();await exited}
 rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:250});
}
