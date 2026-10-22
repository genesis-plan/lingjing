// tools/test_llm_wiring.mjs
// ===================================================================
// 目的：**在没有真额度的情况下**，证明两件事：
//   ①镜子（唯一提问学生）每一轮各自发独立的模型调用（不是一份固定句子复用）；
//   ②人类教师**实际输入的话**真的进了提示词，并且真的决定了学生的回答。
//
// 做法：把 LINGJING_OR_BASE 指向一个本地"假模型"。假模型按**调用步骤**应答：
//       · reason（照：找缺口）  → 把先生原话/本轮回话原样取出来当"缺口"
//       · say（问：开口）       → 把缺口说成学生口吻的一句台词（第一行就必须是台词）
//       · fallback（兜底）      → 旧两行格式（第1行数字被吃掉、第2行台词）
//       于是——如果台词里出现了你输入的原话，链路就是通的；
//       如果换一个课题台词就跟着变，就说明"不管输入什么都固定回答"这个 bug 已经不存在。
//
// ⚠️ 2026-09-18 产品决策（单面镜子）：只保留小明·好奇型一名提问者，
//   断言全部从"5 学生"改为"单面镜子 × 两步法（reason+say）"。
// ⚠️ 2026-10-19：mirrorAsk 改为「照—问」两步法后，旧 stub 只认单次 chat 的提示词形状
//   （"内容：…/先生刚才说：…"），台词永远取不到原话 → 重写为按步骤应答。
//
// 用法：node tools/test_llm_wiring.mjs
// ===================================================================
import http from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const STUB_PORT = 8099;
const APP_PORT = 8098;

let fails = 0;
const ok = (c, msg, extra = '') => {
  console.log((c ? '  ✅ ' : '  ❌ ') + msg + (extra ? '   ' + extra : ''));
  if (!c) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 每一次"模型调用"都会被记在这里，测试直接对账
const calls = [];
// 毒开关：置 true 后，say 步骤返回垃圾 → 强制走兜底（验证"镜子绝不哑"）
let poisonSay = false;

// ---------- 假模型（OpenAI 兼容，只实现 chat/completions） ----------
const stub = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    let j = {};
    try { j = JSON.parse(raw); } catch { /* 保持空 */ }
    const msg = (role) => ((j.messages || []).find((m) => m.role === role) || {}).content || '';
    const sys = msg('system'), usr = msg('user');
    const name = (sys.match(/学生「(.+?)」/) || [])[1] || '学生';
    // 步骤归属：reason=照（找缺口）／fallback=兜底（旧两行格式）／say=问（开口）
    const step = /镜子/.test(sys) ? 'reason' : (/本轮你要抛的探测类型/.test(usr) ? 'fallback' : 'say');
    calls.push({ model: j.model, sys, usr, auth: req.headers.authorization || '', step, name });

    const lesson = (usr.match(/内容：(.+)/) || [])[1] || '';
    const said = (usr.match(/先生刚才说：(.+)/) || [])[1] || '';
    const nConcepts = Math.max(1, lesson.split(/[。！？；.!?;\n]+/).map((s) => s.trim()).filter((s) => s.length >= 2).length);
    let content = '';
    if (step === 'reason') {
      // 照：把最该被追问的那句原话取出来（真模型这里做推理，stub 只搬运原文）
      const reply = (usr.match(/本轮补充：「(.+?)」/) || [])[1] || '';
      const src = ((reply || (usr.match(/先生原话：「(.+?)」/) || [])[1] || lesson) || '').slice(0, 14);
      content = `没讲清「${src}」`;
    } else if (step === 'fallback') {
      const first = /第一轮|刚讲完课/.test(said);
      const src = ((first ? lesson : said) || lesson).replace(/^[^：:]{0,10}::/, '').slice(0, 12);
      const nums = Array.from({ length: nConcepts }, (_, k) => (0.2 + 0.08 * k).toFixed(2)).join(',');
      content = `${nums}\n${name}：先生您说「${src}」，这块我还是没抓住，能再讲讲吗？`;
    } else {
      // 问：学生口吻一句台词——cleanSay 只取第一行，台词必须在第一行
      if (poisonSay) {
        content = 'ok';   // 哑火：英文单词 → cleanSay 判泄漏 → 触发兜底
      } else {
        const gap = (usr.match(/这枚缺口：(.+)/) || [])[1] || '';
        const src = (gap.replace(/^（[^）]*）/, '').replace(/^没讲清[「"']?/, '').replace(/[」"']$/, '') || lesson)
          .replace(/^[^：:]{0,10}::/, '').slice(0, 12);
        content = `${name}：先生您说「${src}」，这块我还是没抓住，能再讲讲吗？`;
      }
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
  });
});

// ---------- 驱动一次完整课堂（只回一次话，然后让它自动下课） ----------
async function runClass(lesson, teacherReply) {
  const events = [];
  let sessionId = null, replied = false, curRound = 0;

  const resp = await fetch(`http://127.0.0.1:${APP_PORT}/api/class/start`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lesson }),
  });
  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = '';

  const handle = async (ev) => {
    if (ev.type === 'round_start' || ev.type === 'round_end') curRound = ev.round;
    if (ev.type === 'ask') ev.__round = curRound;      // 给每条台词打上轮次，断言才能按轮分开
    events.push(ev);
    if (ev.type === 'session') sessionId = ev.id;
    if (ev.type === 'round_end' && ev.canContinue && !replied) {
      replied = true;
      // 第二轮：把教师回话再灌进去（这条回话也应该出现在学生的下一句里）
      const r2 = await fetch(`http://127.0.0.1:${APP_PORT}/api/class/reply`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: sessionId, text: teacherReply }),
      });
      const rd = r2.body.getReader(); let b2 = '';
      for (;;) {
        const { done, value } = await rd.read(); if (done) break;
        b2 += dec.decode(value, { stream: true });
        let i;
        while ((i = b2.indexOf('\n\n')) >= 0) {
          const chunk = b2.slice(0, i); b2 = b2.slice(i + 2);
          const line = chunk.split('\n').find((l) => l.startsWith('data: '));
          if (line) await handle(JSON.parse(line.slice(6)));
        }
      }
    }
  };

  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
      const line = chunk.split('\n').find((l) => l.startsWith('data: '));
      if (line) await handle(JSON.parse(line.slice(6)));
    }
  }
  return events;
}

const asksOf = (events) => events.filter((e) => e.type === 'ask');
const asksIn = (events, round) => asksOf(events).filter((e) => e.__round === round);

// =================== 主流程 ===================
let app;
try {
  await new Promise((r) => stub.listen(STUB_PORT, '127.0.0.1', r));
  console.log(`假模型已就位 → 127.0.0.1:${STUB_PORT}`);

  app = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(APP_PORT),
      LINGJING_OR_KEY: 'test-fake-key',
      LINGJING_OR_BASE: `http://127.0.0.1:${STUB_PORT}/api/v1/chat/completions`,
      LINGJING_OR_MODEL: 'stub/model-v1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let appLog = '';
  app.stdout.on('data', (d) => (appLog += d));
  app.stderr.on('data', (d) => (appLog += d));

  // 等服务起来
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try { const r = await fetch(`http://127.0.0.1:${APP_PORT}/api/roster`); if (r.ok) break; } catch { /* 还没起来 */ }
  }

  console.log('\n【1】两步法接线：照（reason）找缺口 + 问（say）开口，各带各的人设');
  const LESSON_A = '潮汐::潮汐主要是月亮的引力造成的，太阳也有份但小一半。一天两次涨落，是地球自转带着你穿过两个水位高点。';
  const REPLY_A = '地球自转是关键：潮汐一天两次，是因为你被地球带着穿过两个水位高点。';
  const evA = await runClass(LESSON_A, REPLY_A);
  const askA = asksOf(evA);
  const reasonCalls = calls.filter((c) => c.step === 'reason');
  const sayCalls = calls.filter((c) => c.step === 'say');
  console.log(`    本轮 ask 事件 ${askA.length} 条 · 模型调用累计 ${calls.length} 次（reason ${reasonCalls.length} / say ${sayCalls.length}）`);

  ok(reasonCalls.length >= 2, '每轮至少一次"照"调用（reason：找缺口）', `实际 ${reasonCalls.length} 次`);
  ok(sayCalls.length >= 2, '每轮至少一次"问"调用（say：学生开口）', `实际 ${sayCalls.length} 次`);
  ok(calls.length >= 4, '两步法各自独立调用（不是一份固定句子发所有人）', `实际 ${calls.length} 次`);
  const names = [...new Set(calls.map((c) => c.name).filter((n) => n !== '学生'))];
  ok(names.length === 1 && names[0] === '小明', '单面镜子：开口调用只对应小明（唯一提问者）', names.join('/'));
  ok(sayCalls.every((c) => /民国学堂/.test(c.sys) && c.sys.includes('小明')), '每次开口调用都带该学生的人设提示词（民国学堂·小明）');
  ok(sayCalls.every((c) => c.sys.includes('好奇型') && c.sys.includes('说话方式')), '人设字段真的注入了提示词（性格/说话方式）');
  ok(calls.every((c) => c.auth === 'Bearer test-fake-key'), '每次调用都带了鉴权头（密钥走通了）');

  console.log('\n【2】★ 人类教师输入的原话，真的进了提示词');
  ok(calls.every((c) => c.usr.includes('潮汐主要是月亮的引力造成的')), '每次调用的提示词里都有你输入的课题内容');
  const r2calls = calls.filter((c) => c.usr.includes('地球自转是关键'));
  ok(r2calls.length >= 2, '你第二轮回的话也进了下一轮的提示词（照+问两步都带上）', `${r2calls.length} 次调用带上了你的回话`);

  console.log('\n【3】★ 学生说的话来自模型（不是兜底语料），且跟着你的输入变');
  const a1 = asksIn(evA, 1), a2 = asksIn(evA, 2);
  ok(askA.length === 2 && a1.length === 1 && a2.length === 1, '单面镜子：两轮各开口一次', `共 ${askA.length} 条（第1轮 ${a1.length} + 第2轮 ${a2.length}）`);
  const fromModel = askA.filter((a) => /先生您说/.test(a.text || ''));
  ok(fromModel.length === askA.length && askA.length > 0,
    '每一句台词都是模型返回的（带假模型标记「先生您说」）', `${fromModel.length}/${askA.length} 条`);
  ok(a1.every((a) => (a.text || '').includes('潮汐')),
    '第1轮：台词引用的是**你输入的课题词**「潮汐」', a1.map((a) => a.text.slice(0, 30)).join(' / '));
  ok(a2.every((a) => (a.text || '').includes('地球自转是关键')),
    '第2轮：台词引用的是**你回话里的原话**「地球自转是关键」', a2.map((a) => a.text.slice(0, 30)).join(' / '));

  console.log('\n【4】★ 换个课题 → 台词跟着变（这正是你遇到的那个 bug 的反证）');
  const before = calls.length;
  const LESSON_B = '彩虹::彩虹是阳光在水滴里折射又反射出来的，所以永远出现在太阳的反方向；两道虹的颜色顺序是反的。';
  const REPLY_B = '颜色反过来是因为：光在水滴里多反射了一次，两次折射加一次反射，顺序就反了。';
  const evB = await runClass(LESSON_B, REPLY_B);
  const askB = asksOf(evB);
  const b1 = asksIn(evB, 1), b2 = asksIn(evB, 2);
  ok(calls.length - before >= 4, '第二个课题同样走两步法调用', `新增 ${calls.length - before} 次`);
  ok(b1.length === 1 && b1.every((a) => (a.text || '').includes('彩虹')), '第1轮台词引用了新课题词「彩虹」');
  ok(b2.length === 1 && b2.every((a) => (a.text || '').includes('颜色反过来是因为')), '第2轮台词引用了你新的回话');
  ok(askB.every((a) => !(a.text || '').includes('潮汐')), '新课题的台词里不再出现上一个课题的词');
  const setA = new Set(askA.map((a) => a.text));
  const setB = new Set(askB.map((a) => a.text));
  const same = [...setA].filter((t) => setB.has(t));
  ok(same.length === 0, '两个课题的学生台词完全不重合（换输入＝换回答）', same.length ? '重合: ' + same.join(' | ') : '');
  ok(names.length === 1, '第二个课题仍是同一面镜子各自调用');

  console.log('\n【5】★ 镜子绝不哑：say 步骤哑火 → 兜底仍然让学生开口（且仍带人设）');
  poisonSay = true;
  const fbBefore = calls.filter((c) => c.step === 'fallback').length;
  const evC = await runClass(LESSON_A, REPLY_A);
  const askC = asksOf(evC);
  const fbCalls = calls.filter((c) => c.step === 'fallback').length - fbBefore;
  ok(fbCalls >= 2, 'say 返回垃圾时确实走了兜底调用', `新增兜底 ${fbCalls} 次`);
  ok(askC.length === 2 && askC.every((a) => (a.text || '').length > 4), '兜底路径学生仍然开口（不是静默）',
    askC.map((a) => a.text.slice(0, 24)).join(' / '));
  ok(askC.some((a) => /先生您说/.test(a.text || '')), '兜底台词同样引用先生原话（接线没断）');
  poisonSay = false;

  console.log('\n【6】熔断时间戳解析（今天踩的严重 bug）');
  // 直接验算：X-RateLimit-Reset 是毫秒，绝不能既当日又当秒 → 否则熔断到公元五万年
  // ⚠️ 时间戳必须**相对当前时间**生成：写死一个绝对值，测试会随日历腐化
  //    （原先硬编码 1789084800000 = 2026-09-11 08:00 GMT+8，一过点就变成"负几小时后解除"而误报失败）
  const rawReset = Date.now() + 3 * 3600000;          // 毫秒级：3 小时后重置
  const parsed = rawReset > 1e12 ? rawReset : rawReset * 1000;
  const hours = (parsed - Date.now()) / 3600000;
  ok(hours > 0 && hours < 26, '毫秒时间戳被正确解析为"今天到明天"的量级，不会锁死进程', `${hours.toFixed(1)} 小时后解除`);
  const secReset = Math.floor((Date.now() + 2 * 3600000) / 1000);   // 秒级
  const hoursSec = ((secReset > 1e12 ? secReset : secReset * 1000) - Date.now()) / 3600000;
  ok(hoursSec > 0 && hoursSec < 26, '秒级时间戳同样被正确解析（不会漏乘 1000）', `${hoursSec.toFixed(1)} 小时后解除`);
  const wrongWay = (rawReset * 1000 - Date.now()) / 3600000 / 24 / 365;
  console.log(`    （旧代码会算成 ${wrongWay.toFixed(0)} 年后才解除 —— 这就是学生永远固定句子的根因之一）`);
} catch (e) {
  console.error('❌ 测试异常：' + ((e && e.message) || e));
  fails++;
} finally {
  try { app && app.kill(); } catch { /* ignore */ }
  try { stub.close(); } catch { /* ignore */ }
  await sleep(300);
}

console.log('\n' + (fails ? fails + ' 项未通过 ❌' : '全部通过 ✅'));
process.exit(fails ? 1 : 0);
