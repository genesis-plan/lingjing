'use strict';
// 批量模拟：多课题 × 真 LLM，把所有探测原话抓下来，供逐条人工审逻辑。
// 用法：node tools/sim_batch_audit.js <轮数>
// 输出：每个课题的探测原话 + 一份 JSON 汇总到 sessions/sim-batch-last.json

const path = require('path');
const fs = require('fs');
const { runClassroom, parseLesson, llmStatus } = require('../teacher.js');

const LESSONS = [
  { title: '根号2', content: '根号2 是无理数，也就是它写不成两个整数的比。证明是这样：假设根号2 等于 a/b 且 a、b 互质，两边平方得 a 的平方等于 2b 的平方，所以 a 是偶数。偶数的平方能被 4 整除，那 a 的平方也是 4 的倍数，于是 b 的平方等于 a 的平方除以 2，也是 2 的倍数，所以 b 也是偶数。这就和 a、b 互质矛盾了，所以根号2 只能是无理数。', concepts: ['根号2', '无理数', '互质', '偶数'] },
  { title: '勾股定理', content: '直角三角形两直角边是 a、b，斜边是 c，那么 a 的平方加 b 的平方等于 c 的平方。证明：把四个一样的三角形拼成一个大的正方形，外边长是 a 加 b，面积是 a 的平方加 2ab 加 b 的平方；中间那个小正方形边长是 c 减 a 减 b，面积是 c 的平方。两者相等，消掉 2ab，就得到 a 的平方加 b 的平方等于 c 的平方。', concepts: ['勾股定理', '斜边', '正方形面积'] },
  { title: '导数定义', content: '函数 f 在 x 处的导数，就是 x 附近取一个很小的增量 h，看 f(x+h) 减去 f(x)，再除以 h。当 h 无限趋近于 0 的时候，这个比值的极限就是导数。几何意义是曲线在该点的切线斜率。', concepts: ['导数', '极限', '切线斜率'] },
  { title: '机会与期望', content: '一枚公平硬币抛三次，出现正面的次数 X 满足：X 等于 0 的概率是八分之一，等于 1 是八分之三，等于 2 是八分之三，等于 3 是八分之一。期望 E(X) 等于每个取值乘概率再求和，算出来是 1.5。', concepts: ['概率', '期望', '独立性'] },
  { title: '光合作用', content: '植物用阳光作能量，把水和二氧化碳变成糖（储存能量）和氧气。这个过程发生在叶绿体里，光反应先把水拆开放出氧气，碳固定反应把二氧化碳变成糖。', concepts: ['光合作用', '叶绿体', '碳固定'] },
];

const rounds = Number(process.argv[2]) || 3;

(async () => {
  const all = [];
  console.log('LLM 状态:', JSON.stringify(llmStatus()));
  for (const L of LESSONS) {
    console.log(`\n\n########## ${L.title} ##########`);
    let result;
    try {
      result = await runClassroom(parseLesson(`${L.title}::${L.content}||${L.concepts.join('|')}`), {
        maxRounds: rounds,
        onLog: () => {},
        onEvent: () => {},
      });
    } catch (e) {
      console.log('  ERROR:', e && e.message);
      continue;
    }
    console.log(`usedLLM=${result.usedLLM} 探测=${result.probes.length} 覆盖=${result.coverage}/${(result.concepts || []).length}`);
    const row = { title: L.title, usedLLM: result.usedLLM, coverage: result.coverage, probes: [] };
    (result.probes || []).forEach((p, i) => {
      console.log(`  ${i + 1}. [${p.type}] ${p.say}`);
      row.probes.push({ type: p.type, say: p.say });
    });
    all.push(row);
  }
  console.log('\n\n===== 汇总：全部探测原话 =====');
  all.forEach((r) => { console.log(`\n[${r.title}]`); r.probes.forEach((p, i) => console.log(`  ${i + 1}. (${p.type}) ${p.say}`)); });
  fs.writeFileSync(path.join(__dirname, '..', 'sessions', 'sim-batch-last.json'), JSON.stringify(all, null, 2), 'utf-8');
  console.log('\n总探测数:', all.reduce((a, r) => a + r.probes.length, 0));
})().catch((e) => { console.error('BATCH ERROR:', e && e.stack || e); process.exit(1); });