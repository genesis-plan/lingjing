// 临时：截游戏入口 CTA 与开场页两张图（验证视觉，不参与回归）
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
const BASE = 'http://127.0.0.1:8080'; const PAGE = '/classroom.html';
const OUT = path.join(os.tmpdir(), 'lj-challenge');
const PORT = 9231;
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(p=>{try{return fs.existsSync(p)}catch{return false}});
fs.mkdirSync(OUT,{recursive:true});
const profile = path.join(os.tmpdir(),'lj-gi-'+Date.now());
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let ws,nextId=1; const pending=new Map();
function send(m,p={}){const id=nextId++;ws.send(JSON.stringify({id,method:m,params:p}));return new Promise((res,rej)=>{pending.set(id,{res,rej});setTimeout(()=>{if(pending.has(id)){pending.delete(id);rej(new Error('timeout '+m))}},30000);});}
async function ev(e){const r=await send('Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.text);return r.result.value;}
async function shot(n){const r=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(OUT,n+'.png'),Buffer.from(r.data,'base64'));console.log('📷',n);}
const edge=spawn(EDGE,['--headless=old','--disable-gpu','--no-sandbox','--disable-extensions','--remote-debugging-port='+PORT,'--window-size=1280,950','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
try{
  let t=null; for(let i=0;i<40&&!t;i++){await sleep(300);try{const l=await(await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();t=l.find(x=>x.type==='page');}catch{}}
  ws=new WebSocket(t.webSocketDebuggerUrl);
  ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const{res,rej}=pending.get(m.id);pending.delete(m.id);m.error?rej(new Error(m.error.message)):res(m.result);}});
  await new Promise(r=>ws.addEventListener('open',r));
  await send('Page.enable');await send('Runtime.enable');
  await send('Page.navigate',{url:BASE+PAGE}); await sleep(3500);
  await shot('gi-00-入口CTA');
  await ev('document.getElementById("gameOpen").click()'); await sleep(500);
  await shot('gi-01-开场页');
}finally{ try{edge.kill()}catch{} try{fs.rmSync(profile,{recursive:true,force:true})}catch{} }
