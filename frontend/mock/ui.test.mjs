// From frontend run node mock/ui.test.mjs with Chrome installed.
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

async function smokeTest() {
  const wait = async (get, name) => {
    for (let i=0; i<150; i++) {
      const item = get();
      if (item) return item;
      await new Promise(r=>setTimeout(r,60));
    }
    throw Error(name);
  };
  const assert = (ok,msg)=>{ if(!ok)throw Error(msg) };
  const app = () => document.querySelector('iframe')?.contentDocument || document;
  const button = (name) => [...app().querySelectorAll('button')].find(b=>b.innerText.trim()===name);
  const click = async name => (await wait(()=>button(name),name)).click();
  const names = () => [...app().querySelectorAll('.spotlight strong')].map(n=>n.textContent);
  try {
    await wait(()=>names().length===3,'homepage');
    assert(document.querySelectorAll('[role=combobox]').length===3,'mock controls');
    const first=names();
    await click('换一换');
    await wait(()=>!names().some(n=>first.includes(n)),'next batch');
    await click('明亮');
    await wait(()=>!app().documentElement.classList.contains('dark'),'theme');
    app().querySelector('a[href="/chat"]').click();
    await click('大厅');
    await click('创建房间');
    const overlay=await wait(()=>app().querySelector('.room-overlay'),'overlay');
    const box=overlay.getBoundingClientRect();
    assert(box.top===0 && box.bottom===app().defaultView.innerHeight,'overlay bounds');
    const combo=await wait(()=>overlay.querySelector('[role=combobox]:enabled'),'games');
    combo.click();
    const menu=await wait(()=>app().querySelector('[role=listbox]'),'menu');
    assert(menu.parentElement===app().body && menu.children.length>1,'options');
    const key=k=>combo.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}));
    key('End');
    const option=menu.lastElementChild;
    await wait(()=>option.dataset.active==='true','keyboard');
    key('Enter');
    await wait(()=>combo.textContent===option.textContent,'selection');
    await wait(()=>overlay.querySelectorAll('[role=combobox]').length===2,'ROM selector');
    overlay.querySelector('button').click();
    app().querySelector('a[href="/assistant"]').click();
    const input=await wait(()=>app().querySelector('textarea[aria-label="输入消息"]'),'composer');
    const setText=value=>{
      const w=app().defaultView;
      Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype,'value').set.call(input,value);
      input.dispatchEvent(new w.Event('input',{bubbles:true}));
    };
    const position=input.getBoundingClientRect();
    setText('长文本测试\n'.repeat(60));
    await wait(()=>input.scrollHeight>input.clientHeight,'internal scroll');
    const send=async()=>{(await wait(()=>app().querySelector('button[aria-label="发送"]:enabled'),'send')).click()};
    await send();
    await wait(()=>app().body.innerText.includes('已保存'),'saved');
    assert(input.getBoundingClientRect().top===position.top && input.clientHeight===72,'fixed composer');
    await click('压缩对话');
    await click('生成摘要');
    await wait(()=>app().body.innerText.includes('已压缩前'),'summary');
    await click('新对话');
    await click('历史');
    const thread=await wait(()=>app().querySelector('[role=dialog] button.text-left'),'saved conversation');
    thread.click();
    await wait(()=>app().body.innerText.includes('已压缩前'),'restored');
    setText('继续');
    await send();
    await wait(()=>app().body.innerText.includes('已保存 · 2 轮'),'continued');
    await click('历史');
    await click('清空全部对话');
    await click('确认清空');
    await wait(()=>app().body.innerText.includes('还没有历史对话'),'deleted');
    await fetch('/__report',{method:'POST',body:'pass'});
  } catch (err) {
    await fetch('/__report',{method:'POST',body:String(err)+' '+app()?.body?.innerText.slice(0,140)});
  }
}

const chrome=process.env.CHROME_PATH||['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome'].find(existsSync);
if(!chrome)throw Error('Set CHROME_PATH first');
let finish;
const result=new Promise(resolve=>finish=resolve);
const server=await createServer({
  configFile:'mock/vite.config.mjs',server:{open:false,port:5195,host:'127.0.0.1'},
  plugins:[{name:'mock-smoke-test',configureServer(vite){
    vite.middlewares.use('/__report',(req,res)=>{
      let data='';req.on('data',chunk=>data+=chunk);
      req.on('end',()=>{res.end();finish(data)});
    });
  },transformIndexHtml(html,ctx){
    if(ctx.path==='/mock/preview.html') return html.replace('</body>','<script>('+smokeTest.toString()+')()</script></body>');
    return html;
  }}]
});
await server.listen();
const dir=mkdtempSync(join(tmpdir(),'litegame-preview-'));
const browser=spawn(chrome,['--headless','--no-first-run','--disable-background-networking','--user-data-dir='+dir,server.resolvedUrls.local[0]+'mock/preview.html'],{windowsHide:true,stdio:'ignore'});
const timer=setTimeout(()=>finish('timeout'),32000);
browser.once('exit',code=>finish('browser exit '+code));
try{
  const outcome=await result;
  console.log('Mock UI:',outcome);
  if(outcome!=='pass')process.exitCode=1;
}finally{
  clearTimeout(timer);
  if(browser.exitCode===null){const exited=once(browser,'exit');browser.kill();await exited}
  await server.close();
  rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:250});
}
