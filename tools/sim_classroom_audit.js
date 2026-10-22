'use strict';
// 模拟一节课：真调 LLM，把学生（镜子）的每一句原话抓下来，供人工逐条验逻辑。
// 用法： LINGJING_SILICONFLOW_KEY=... node tools/sim_classroom_audit.js "课题::讲解" [轮数]
// 只读不写仓库产物；结果打印到 stdout。

const { runClassroom, parseLesson, llmStatus } = require('../teacher.js');

const argv = process.argv.slice(2);
const maxRounds = (argv.find((a) => /^\d+$/.test(a)) || '3');
const arg = argv.filter((a) => !/^\d+$/.test(a)).join(' ').trim();
const lesson = parseLesson(arg || '');
const rounds = Number(maxRounds) || 3;

(async () => {
  console.log('=== 课题 ===');
  console.log('标题:', lesson.title);
  console.log('讲解:', lesson.content);
  if (lesson.concepts) console.log('概念:', lesson.concepts.join(' | '));
  console.log('LLM 状态(调用前):', JSON.stringify(llmStatus()));
  console.log('');

  const result = await runClassroom(lesson, {
    maxRounds: rounds,
    onLog: () => {},               // 静默原始日志，避免刷屏
    onEvent: (e) => {
      if (e.type === 'ask') {
        // 学生正式提问原话
        console.log(`[提问 r${e.round}] ${e.name}（${e.probeType || '?'}${e.usedLLM ? '·LLM' : '·兜底'}）: ${e.text}`);
      } else if (e.type === 'reflect') {
        console.log(`[接话 r${e.round}] ${e.name}: ${e.text}`);
      }
    },
  });

  console.log('\n=== 结果摘要 ===');
  console.log('usedLLM:', result.usedLLM);
  console.log('学生:', result.students.map((s) => `${s.name}(${s.trait})`).join(', '));
  console.log('探测数:', result.probes.length, '| 轮次:', result.rounds);
  console.log('概念覆盖:', result.coverage, '| 盲区:', (result.uncovered || []).join(', '));

  console.log('\n=== 全部探测原话（逐条待审） ===');
  (result.probes || []).forEach((p, i) => {
    console.log(`${i + 1}. [${p.type}] ${p.name}: ${p.say}`);
    if (p.answer) console.log(`   ↳ 人答: ${p.answer}`);
  });

  console.log('\n=== transcript（人话往来） ===');
  (result.transcript || []).forEach((t) => console.log(`  ${t.speaker}: ${t.text}`));

  console.log('\n=== aiNotes（AI 理解笔记） ===');
  (result.aiNotes || []).forEach((n) => console.log('  ·', typeof n === 'string' ? n : JSON.stringify(n)));

  // 供后续程序化核对的原始 JSON
  require('fs').writeFileSync(
    require('path').join(__dirname, '..', 'sessions', 'sim-audit-last.json'),
    JSON.stringify(result, null, 2), 'utf-8');
})().catch((e) => { console.error('SIM ERROR:', e && e.stack || e); process.exit(1); });