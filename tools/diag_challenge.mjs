// diag_challenge.mjs — 挑战模式判定诊断（2026-10-22）
// 复刻 test_challenge_mode.mjs 的讲到位流程，每手回话后打印 HUD/status/lastProbe，定位哪一手没过。
// 前置：node server.js 已在 8080 跑。坑：Git Bash 下须 MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'。
import { spawn } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';

const BASE = process.env.LJ_BASE || 'http://127.0.0.1:8080';
const PAGE = process.env.LJ_PAGE || '/classroom.html';
const PORT = Number(process.env.LJ_CDP_PORT) || 9231;
const EDGE = [process.env.LJ_EDGE, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => { try { return p && fs.existsSync(p); } catch { return false; } });
if (!EDGE) { console.log('找不到 Edge'); process.exit(2); }
const profile = path.join(os.tmpdir(), 'lj-diag-' + Date.now());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const GOOD = '上回我在菜市场买排骨，老板说二十八块一斤；如果超过一百块就不划算，除非是老顾客；说白了就像我外婆做的汤，一看就懂。';

const edge = spawn(EDGE, ['--headless=old', '--disable-gpu', '--no-sandbox', '--disable-extensions', '--remote-debugging-port=' + PORT, '--window-size=1280,950', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
const pending = new Map(); let ws, seq = 0;
function send(method, params) { const id = ++seq; ws.send(JSON.stringify({ id, method, params })); return new Promise((res, rej) => pending.set(id, { res, rej })); }
const ev = (expr) => send('Runtime.evaluate', { expression: expr, returnByValue: true }).then((r) => r.result.value);

(async () => {
  let target = null;
  for (let i = 0; i < 40 && !target; i++) { await sleep(300); try { const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); target = l.find((t) => t.type === 'page'); } catch {} }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); } });
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  await send('Page.enable'); await send('Runtime.enable');

  await send('Page.navigate', { url: BASE + PAGE });
  await sleep(3200);
  await ev('document.getElementById("gameOpen").click()');
  await sleep(300);
  await ev('document.getElementById("gameStart").click()');
  await sleep(400);
  await ev('document.getElementById("sayText").value = "怎么把一件事讲清楚"; document.getElementById("sendBtn").click()');
  // 等第一轮学生问完
  for (let i = 0; i < 80; i++) { const ready = await ev('(()=>{const b=document.getElementById("skipBtn");return b&&b.offsetParent!==null&&getComputedStyle(b).display!=="none";})()'); if (ready) break; await sleep(300); }
  console.log('第一轮问句：', await ev('document.getElementById("boardTitle").textContent'));

  for (let round = 1; round <= 3; round++) {
    const before = await ev('document.getElementById("gamehud").textContent.replace(/\\s+/g," ")');
    await ev(`document.getElementById("sayText").value = ${JSON.stringify(GOOD)}; document.getElementById("sendBtn").click()`);
    await sleep(500);
    // 等判定落定（HUD 变）或结算出现
    let cur = before;
    for (let i = 0; i < 80; i++) {
      await sleep(500);
      cur = await ev('document.getElementById("gamehud").textContent.replace(/\\s+/g," ")') || '';
      const over = await ev('(()=>{const g=document.getElementById("gameover");return !!g&&g.classList.contains("on");})()');
      if ((cur && cur !== before) || over) break;
    }
    const status = await ev('(document.getElementById("status")||{}).textContent');
    const probe = await ev('String(window.__LASTPROBE || document.getElementById("boardTitle").textContent)');
    console.log(`第 ${round} 手后 → status="${status}"｜HUD="${cur}"`);
  }
  // 收尾
  await ev('document.getElementById("sayText").value = "那我总结一下"; document.getElementById("skipBtn").click()');
  for (let i = 0; i < 60; i++) { if (await ev('(()=>{const g=document.getElementById("gameover");return !!g&&g.classList.contains("on");})()')) break; await sleep(300); }
  console.log('结算标题：', await ev('document.getElementById("goTitle").textContent'));
  console.log('结算摘要：', JSON.stringify(await ev('window.__CH_SUMMARY || null')));
  edge.kill();
  process.exit(0);
})().catch((e) => { console.error('DIAG ERROR', e && e.stack || e); edge.kill(); process.exit(1); });
