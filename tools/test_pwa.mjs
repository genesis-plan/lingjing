// PWA / 上架合规 真机回归（CDP 驱动 Edge，零依赖）
// 前置：node server.js 已在跑（默认 127.0.0.1:8080）
// 为什么单独测：PWA 与合规页是「装得上 / 审得过」的底线，坏了不会有 JS 报错，只会静默失效。
// 守住四条：
//   ① manifest 可访问、字段齐全、图标真实可解码（商店与安装器都读它）
//   ② Service Worker 真注册上（装到桌面的前提）
//   ③ 合规页存在且被页面链接（隐私政策 URL 是苹果 100% 必查项，缺失直接拒审）
//   ④ 导出内容带 AI 生成标识（首行显式 + HTML 注释隐式）
// 用法：node tools/test_pwa.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BASE = process.env.LJ_BASE || 'http://127.0.0.1:8080';
const OUT = path.join(os.tmpdir(), 'lj-pwa');
const PORT = Number(process.env.LJ_CDP_PORT) || 9226;
const CAND = [
  process.env.LJ_EDGE,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);
const EDGE = CAND.find((p) => { try { return fs.existsSync(p); } catch { return false; } });
if (!EDGE) { console.log('❌ 找不到 Edge，可用 LJ_EDGE=<path> 指定'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const profile = path.join(os.tmpdir(), 'lj-pwa-profile-' + Date.now());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let fails = 0;
const ok = (c, m, extra = '') => { console.log((c ? '  ✅ ' : '  ❌ ') + m + (extra ? '   ' + extra : '')); if (!c) fails++; };

let ws, nextId = 1; const pending = new Map();
function send(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => {
    pending.set(id, { res, rej });
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error('CDP 超时: ' + method)); } }, 30000);
  });
}
async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text || 'eval 异常');
  return r.result && r.result.value;
}

const edge = spawn(EDGE, [
  '--headless=old', '--disable-gpu', '--no-sandbox', '--disable-extensions',
  '--remote-debugging-port=' + PORT, '--window-size=1280,900',
  '--user-data-dir=' + profile, 'about:blank',
], { stdio: 'ignore' });

try {
  let target = null;
  for (let i = 0; i < 40 && !target; i++) {
    await sleep(300);
    try { const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); target = list.find((t) => t.type === 'page'); } catch {}
  }
  if (!target) throw new Error('Edge CDP 起不来');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  await send('Page.enable'); await send('Runtime.enable');

  console.log('【0】静态资源可达（安装器与商店都靠 HTTP 状态认这些）');
  for (const [u, want] of [
    ['/manifest.json', 'application/json'], ['/sw.js', 'text/javascript'],
    ['/privacy.html', 'text/html'], ['/terms.html', 'text/html'],
    ['/icons/icon-192.png', 'image/png'], ['/icons/icon-512.png', 'image/png'],
    ['/icons/icon-maskable-512.png', 'image/png'], ['/icons/apple-touch-icon.png', 'image/png'],
  ]) {
    const r = await fetch(BASE + u);
    ok(r.ok && (r.headers.get('content-type') || '').includes(want), `${u} → 200 ${want}`, r.status + ' ' + r.headers.get('content-type'));
  }

  console.log('\n【1】manifest 字段齐全且图标真能解码');
  const mf = await (await fetch(BASE + '/manifest.json')).json();
  ok(!!mf.name && !!mf.short_name, 'name / short_name 齐', mf.short_name);
  ok(mf.start_url && mf.scope, 'start_url / scope 齐', mf.start_url);
  ok(['standalone', 'fullscreen', 'minimal-ui'].includes(mf.display), 'display 可独立窗口运行', mf.display);
  ok(/^#[0-9a-f]{6}$/i.test(mf.theme_color || ''), 'theme_color 合法', mf.theme_color);
  const sizes = (mf.icons || []).map((i) => i.sizes);
  ok(sizes.includes('192x192') && sizes.includes('512x512'), '含 192 与 512 图标', sizes.join('/'));
  ok((mf.icons || []).some((i) => i.purpose === 'maskable'), '含 maskable 图标（Android 自适应不裁切）');
  // 图标必须是真 PNG（IHDR 魔数），不能是改了扩展名的其它格式
  for (const ic of (mf.icons || []).concat([{ src: '/icons/apple-touch-icon.png' }])) {
    const buf = Buffer.from(await (await fetch(BASE + ic.src)).arrayBuffer());
    const isPng = buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    ok(isPng, `${ic.src} 是真 PNG（${(buf.length / 1024).toFixed(1)} KB）`);
  }

  console.log('\n【2】Service Worker 真注册（装到桌面的前提）');
  await send('Page.navigate', { url: BASE + '/' });
  await sleep(3500);
  const swState = await evaluate(`(async () => {
    if (!('serviceWorker' in navigator)) return 'unsupported';
    const regs = await navigator.serviceWorker.getRegistrations();
    return regs.length ? (regs[0].active ? 'active' : (regs[0].installing ? 'installing' : 'waiting')) : 'none';
  })()`);
  ok(swState === 'active' || swState === 'installing', 'SW 已注册', 'state=' + swState);
  ok(await evaluate('!!document.querySelector("link[rel=manifest]")'), '页面挂了 manifest 链接');
  ok(await evaluate('!!document.querySelector("link[rel=apple-touch-icon]")'), '页面挂了 iOS 主屏图标');
  const metaTc = await evaluate('(document.querySelector("meta[name=theme-color]")||{}).content||""');
  ok(!!metaTc, 'theme-color 已声明（安卓状态栏不跑色）', metaTc);
  const errs = await evaluate('JSON.stringify(window.__ERR||[])');
  ok(errs === '[]', '加载期无 JS 错误', errs);

  console.log('\n【3】合规页存在且被页面链接（隐私政策 URL = 商店 100% 必查项）');
  // ⚠️ 2026-10-19：3D 课室已按用户要求彻底删除，根路径（/）＝民国照片课堂是**唯一**入口，
  //    它的 AI 身份提示必须链到合规页（这页原先连提示都没有，是当时查出来的真缺口）。
  ok(await evaluate('!!document.getElementById("aiNote") && /标识规范/.test(document.getElementById("aiNote").textContent)'),
    '根路径（唯一课室入口）的 AI 身份提示里带了合规页入口');
  await send('Page.navigate', { url: BASE + '/index.html' });
  await sleep(2000);
  const links = await evaluate('Array.from(document.querySelectorAll("a")).map(a=>a.getAttribute("href")).filter(Boolean)');
  ok(links.includes('/privacy.html'), '落地页链接到隐私政策', links.join(' '));
  ok(links.includes('/terms.html'), '落地页链接到用户协议', links.join(' '));
  const footTxt = await evaluate('(document.querySelector(".foot")||{}).textContent||""');
  ok(/AI 生成内容/.test(footTxt), '页脚明示本页含 AI 生成内容（《标识办法》第四条）');
  const privacyTxt = await (await fetch(BASE + '/privacy.html')).text();
  for (const k of ['随机匿名标识', '保存', '第三方', 'DNT', '注销', '人工智能生成合成内容标识办法']) {
    ok(privacyTxt.includes(k), `隐私政策写明「${k}」`);
  }
  const termsTxt = await (await fetch(BASE + '/terms.html')).text();
  for (const k of ['显式', '隐式', '内容编号', '禁止行为']) {
    ok(termsTxt.includes(k), `用户协议写明标识「${k}」`);
  }

  console.log('\n【4】导出内容带 AI 生成标识（首行显式 + HTML 注释隐式）');
  // 注意：finalize（done）发生在 reply 流里，不在 start 流里 —— 两条流都要逐条解析，
  // 否则永远等不到 done（踩过一次）。
  async function sse(url, body, onEvent) {
    const resp = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const rd = resp.body.getReader(); const dcd = new TextDecoder(); let b = '';
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      b += dcd.decode(value, { stream: true });
      let i;
      while ((i = b.indexOf('\n\n')) >= 0) {
        const chunk = b.slice(0, i); b = b.slice(i + 2);
        const line = chunk.split('\n').find((l) => l.startsWith('data: '));
        if (line) onEvent(JSON.parse(line.slice(6)));
      }
    }
  }
  let sessionId = null, doneEv = null;
  const onEv = (ev) => {
    if (ev.type === 'session') sessionId = ev.id;
    if (ev.type === 'done') doneEv = ev;
    if (ev.type === 'error') console.log('    (error)', ev.message);
  };
  await sse(BASE + '/api/class/start', { lesson: '标识测试::讲三点：一、二、三。' }, onEv);
  for (let k = 0; k < 5 && !doneEv; k++) {
    await sse(BASE + '/api/class/reply', { id: sessionId, text: '我再补充一点。' }, onEv);
  }
  ok(!!doneEv, '课堂跑完拿到 done');
  ok(doneEv && !!doneEv.minutes && doneEv.minutes.path, '纪要已落盘', (doneEv && doneEv.minutes && doneEv.minutes.path) || '');
  if (doneEv && doneEv.minutes && doneEv.minutes.path && fs.existsSync(doneEv.minutes.path)) {
    const file = fs.readFileSync(doneEv.minutes.path, 'utf8');
    ok(/^> ⚠️ 本文含 AI 生成内容/.test(file.split('\n')[0]), '首行是显式标识', file.split('\n')[0].slice(0, 30) + '…');
    ok(/<!-- 隐式标识：.*内容属性=人工智能生成合成.*内容编号=/.test(file), '紧随其后是隐式标识（含内容编号）');
  }

  console.log(fails ? `\n❌ ${fails} 项失败` : '\n✅ PWA 与合规全部通过');
} catch (e) {
  console.log('\n❌ 测试异常：' + ((e && e.message) || e)); fails++;
} finally {
  try { edge.kill(); } catch {}
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  process.exit(fails ? 1 : 0);
}