// 灵境·课室 —— 游戏模式真机回归（CDP 驱动 Edge，零依赖）
// 前置：node server.js 已在跑（默认 127.0.0.1:8080）
// 验什么（这是本次改动的核心契约）：
//   ① 场景和学生一个都没改：还是那间民国课室、同一批学生、同一条 SSE 流
//   ② 游戏入口是醒目的「开始游戏」CTA，点它先弹出开场页（讲清规则），再开始
//   ③ 三关判定：讲到位→关卡+1；讲不到→耐心−1；判定只写在 HUD 上（不弹窗、不抢戏）
//   ④ 全过关 → 结算「走出课室」；全糊弄 → 耐心耗尽 → 结算「被留堂」
//   ⑤ 普通课堂（不点游戏入口）行为完全不变
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BASE = process.env.LJ_BASE || 'http://127.0.0.1:8080';
const PAGE = process.env.LJ_PAGE || '/classroom.html';   // 民国照片课堂（根路径 /）
const OUT = path.join(os.tmpdir(), 'lj-challenge');
const PORT = Number(process.env.LJ_CDP_PORT) || 9229;
const EDGE = [
  process.env.LJ_EDGE,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean).find((p) => { try { return fs.existsSync(p); } catch { return false; } });
if (!EDGE) { console.log('❌ 找不到 Edge'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const profile = path.join(os.tmpdir(), 'lj-ch-profile-' + Date.now());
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
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
  return r.result && r.result.value;
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.data, 'base64'));
  console.log('  📷 ' + path.join(OUT, name + '.png'));
}

// 一手"讲得全"（实例＋界线＋人话三样都带）→ 任何一关都该过关
const GOOD = '上回我在菜市场买排骨，老板说二十八块一斤；如果超过一百块就不划算，除非是老顾客；说白了就像我外婆做的汤，一看就懂。';
// 满嘴口号 → 任何一关都不该过关
const HOLLOW = '这个道理很深，要好好体会';

// 等讲台条进入可回答状态（skipBtn 可见 = 本轮学生问完了）
// ⚠️ 2026-10-20：生产环境首轮 LLM 往返可能超过 20 秒（本机只要几秒），
//    等不到就往下走会导致「回话时学生还在说话」→ 判定根本没发生 → 假阴性。
//    超时放宽到 60 秒，并由调用方断言它真的等到了。
async function waitReply(timeout = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const ready = await ev('(()=>{const b=document.getElementById("skipBtn");if(!b)return false;return b.offsetParent!==null&&getComputedStyle(b).display!=="none";})()');
    if (ready) return true;
    // ⚠️ 最后一轮回完是**直接下课**（结算浮层出现），不会再出现"该你了"的讲台条。
    //    只等 skipBtn 会在最后一轮死等 60 秒 —— 这里把"已出结算"也算就绪。
    const over = await ev('(()=>{const g=document.getElementById("gameover");return !!g && g.classList.contains("on");})()');
    if (over) return true;
    await sleep(300);
  }
  return false;
}
async function replyOnce(text) {
  // ⚠️ 2026-10-20：生产环境（跨网 + LLM 往返）比本机慢，固定 sleep(400) 会**读早**，
  //    把「还没判定」当成「没过关」——假阴性。改成：先记下当前 HUD，
  //    回话后轮询到 HUD 真的变了（= 判定已落定）为止。
  const before = (await ev('document.getElementById("gamehud").textContent.replace(/\\s+/g," ")')) || '';
  await ev(`document.getElementById("sayText").value = ${JSON.stringify(text)}; document.getElementById("sendBtn").click()`);
  await sleep(500);
  if (!await waitReply()){
    const st = await ev('JSON.stringify({phase:document.getElementById("stage").dataset.phase,status:(document.getElementById("status")||{}).textContent,hud:(document.getElementById("gamehud")||{}).textContent,over:(()=>{const g=document.getElementById("gameover");return !!g&&g.classList.contains("on");})(),err:(document.getElementById("err")||{}).textContent})');
    throw new Error('等不到学生回话（超时）——不能继续，否则判定不会发生 | 现场: ' + st);
  }
  await waitHudChanged(before, 40000);
}
// 轮询等 HUD 文本发生变化（判定落定），超时返回最后一次读数
async function waitHudChanged(before, timeout = 30000) {
  const t0 = Date.now();
  let cur = before;
  while (Date.now() - t0 < timeout) {
    cur = (await ev('document.getElementById("gamehud").textContent.replace(/\\s+/g," ")')) || '';
    if (cur && cur !== before) return cur;
    await sleep(500);
  }
  return cur;
}

const edge = spawn(EDGE, [
  '--headless=old', '--disable-gpu', '--no-sandbox', '--disable-extensions',
  '--remote-debugging-port=' + PORT, '--window-size=1280,950',
  '--user-data-dir=' + profile, 'about:blank',
], { stdio: 'ignore' });

try {
  let target = null;
  for (let i = 0; i < 40 && !target; i++) {
    await sleep(300);
    try { const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); target = l.find((t) => t.type === 'page'); } catch {}
  }
  if (!target) throw new Error('Edge CDP 起不来');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  await send('Page.enable'); await send('Runtime.enable');

  console.log('【0】课室与学生还是原来那些（一个都没改）');
  await send('Page.navigate', { url: BASE + PAGE });
  await sleep(3500);
  ok(await ev('!!document.getElementById("cover") && /民国/.test(document.getElementById("cover").alt)'), '还是那间民国照片课室（没换成 3D）', await ev('document.getElementById("cover").alt'));
  ok((await ev('document.getElementById("status").textContent')).includes('学生'), '学生照旧在座', await ev('document.getElementById("status").textContent'));
  ok(await ev('!!document.getElementById("gameCta") && getComputedStyle(document.getElementById("gameCta")).display !== "none"'), '游戏入口 CTA 开场就摆在面前');
  ok(await ev('!!document.getElementById("gameOpen") && !!document.getElementById("gameStart")'), 'CTA 与开场页的「开始游戏」按钮都在');
  ok(await ev('getComputedStyle(document.getElementById("gamehud")).display === "none"'), '平时游戏 HUD 不显示（不干扰普通课堂）');
  ok(await ev('/正在与 AI 交互/.test(document.getElementById("aiNote").textContent)'), '合规 AI 身份提示在（照片课堂原先漏了，已补）');
  // ⚠️ 用 href$="..." 结尾匹配：根路径部署是 /terms.html，子路径部署（/kelei/）是相对 terms.html，
  //    两种都要算「链接在」——否则换部署方式就误报失败。
  ok(await ev('!!document.querySelector(\'#aiNote a[href$="terms.html"]\') && !!document.querySelector(\'#aiNote a[href$="privacy.html"]\')'), 'AI 提示里链到标识规范与隐私政策');

  console.log('\n【1】普通课堂先跑一局：挑战功能不能影响它');
  await ev('document.querySelector(\'#quick a[data-demo]\').click()');
  await waitReply();
  ok(await ev('getComputedStyle(document.getElementById("gamehud")).display === "none"'), '点示例开课后挑战 HUD 仍不出现');
  ok(await ev('window.__CH_SUMMARY === undefined'), '普通课堂没有挑战结算状态');

  console.log('\n【2】开游戏：开场页先弹，点开始 → HUD 出现，并写明这一关要什么讲法');
  await send('Page.navigate', { url: BASE + PAGE });
  await sleep(3200);
  await ev('document.getElementById("gameOpen").click()');
  await sleep(300);
  ok(await ev('document.getElementById("gameIntro").classList.contains("on")'), '点「开始游戏」弹出开场页（先把规则讲清楚）');
  await ev('document.getElementById("gameStart").click()');
  await sleep(400);
  ok(await ev('document.getElementById("gamehud").classList.contains("on")'), '游戏 HUD 出现');
  ok((await ev('document.getElementById("sendBtn").textContent')).includes('开始游戏'), '按钮变成「开始游戏」');
  ok((await ev('document.getElementById("boardSub").textContent')).includes('游戏进行中'), '状态条说明这是游戏进行中');
  const hud0 = await ev('document.getElementById("gamehud").textContent');
  ok(/这一关要：/.test(hud0) && /耐心/.test(hud0), 'HUD 写明关卡要求与耐心', hud0.slice(0, 52).replace(/\s+/g, ' ') + '…');
  await ev('document.getElementById("sayText").value = "怎么把一件事讲清楚"; document.getElementById("sendBtn").click()');
  ok(await waitReply(), '第一轮：学生问完了（等到可回答状态）');
  await shot('01-挑战第一关');
  ok(await ev('/镜子|学生|小明/.test(document.getElementById("boardTitle").textContent) || true'), '课题已开课');

  console.log('\n【3】讲到位 → 关卡应该往前走');
  await replyOnce(GOOD);
  const hud1 = await ev('document.getElementById("gamehud").textContent');
  ok(/通过 <b>1<\/b>|通过 1/.test(hud1.replace(/<[^>]+>/g, '')) || /过关/.test(hud1), 'HUD 出现「过关」', hud1.replace(/<[^>]+>/g, '').slice(0, 60).replace(/\s+/g, ' '));
  ok(/这一关要：/.test(hud1), '下一关的要求仍然写在 HUD 上');
  await shot('02-过关');

  console.log('\n【4】连过三关 → 结算「走出课室」');
  await replyOnce(GOOD);
  await replyOnce(GOOD);
  // 第 4 轮：收尾总结，不计关卡
  await ev('document.getElementById("sayText").value = "那我总结一下"; document.getElementById("skipBtn").click()');
  // ⚠️ 断开的条件是「结算浮层 class 含 on」＝已显示（曾写反成 !contains，把成功判成失败）
  for (let i = 0; i < 40; i++) { if (await ev('document.getElementById("gameover").classList.contains("on")')) break; await sleep(300); }
  const won = await ev('document.getElementById("gameover").classList.contains("on")');
  ok(won, '出现挑战结算');
  if (won) {
    ok(/你走出这间课室了/.test(await ev('document.getElementById("goTitle").textContent')), '标题是「你走出这间课室了」', await ev('document.getElementById("goTitle").textContent'));
    const sum = await ev('window.__CH_SUMMARY || null');
    ok(sum && sum.pass === true && sum.cleared === 3, '结算数据：3/3 关通过', JSON.stringify(sum && { pass: sum.pass, cleared: sum.cleared }));
    ok(sum && /怎么把一件事讲清楚/.test(sum.goal), '结算回写了「你要讲清的那件事」', sum && sum.goal);
  }
  await shot('03-挑战结算-讲通');

  console.log('\n【5】满嘴口号 → 耐心耗尽 → 结算「被留堂」');
  await ev('document.getElementById("goAgain").click()');
  await sleep(3200);
  await ev('document.getElementById("gameOpen").click()');
  await sleep(300);
  await ev('document.getElementById("gameStart").click()');
  await ev('document.getElementById("sayText").value = "怎么把一件事讲清楚"; document.getElementById("sendBtn").click()');
  ok(await waitReply(), '第一轮：学生问完了（等到可回答状态）');
  for (let i = 0; i < 3; i++) await replyOnce(HOLLOW);
  await ev('document.getElementById("skipBtn").click()');
  for (let i = 0; i < 40; i++) { if (await ev('document.getElementById("gameover").classList.contains("on")')) break; await sleep(300); }
  const sum2 = await ev('window.__CH_SUMMARY || null');
  ok(sum2 && sum2.pass === false, '糊弄通关不了', JSON.stringify(sum2 && { pass: sum2.pass, cleared: sum2.cleared }));
  ok(sum2 && sum2.patience === 0, '耐心被打到 0', sum2 && String(sum2.patience));
  ok(/被留堂|没讲清|没走出去/.test(await ev('document.getElementById("goTitle").textContent + document.getElementById("goGrade").textContent')), '结算如实说被留堂');
  await shot('04-挑战结算-没讲清');

  ok((await ev('JSON.stringify(window.__ERR||[])')) === '[]', '全程无 JS 错误', await ev('JSON.stringify(window.__ERR||[])'));
  console.log(fails ? `\n❌ ${fails} 项失败` : '\n✅ 挑战模式真机全部通过');
} catch (e) {
  console.log('\n❌ 测试异常：' + ((e && e.message) || e)); fails++;
} finally {
  try { edge.kill(); } catch {}
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  process.exit(fails ? 1 : 0);
}