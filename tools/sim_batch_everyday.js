'use strict';
// 日常话题批量模拟：证明镜子（照—问引擎）不限于数学，能照日常盲区。
// 用法：node tools/sim_batch_everyday.js <轮数>
// 输出：每个日常课题的探测原话 + 汇总到 sessions/sim-batch-everyday.json
//
// ⚠️ 必须在 require('../teacher.js') 之前设好 SiliconFlow 凭据（llm.js 模块加载时读 key）。

process.env.LINGJING_LLM_PROVIDER = 'siliconflow';
process.env.LINGJING_SILICONFLOW_KEY = 'sk-ibagnlanetzdpkfyxlkllnjjzlnzbrqwolvincitqcwembpx';
// 生产实测 0.48~1.1s 且产出可用（避免仓库默认模型的超时假失败）
process.env.LINGJING_SF_REASON = 'Qwen/Qwen2.5-7B-Instruct';
process.env.LINGJING_SF_SAY = 'Qwen/Qwen2.5-7B-Instruct';
process.env.LINGJING_SF_CHAT = 'Qwen/Qwen2.5-7B-Instruct';

const path = require('path');
const fs = require('fs');
const { runClassroom, parseLesson, llmStatus, probeKind, PROBE_ORDER } = require('../teacher.js');

// 全是日常话题，没有任何数学/科学术语；isLimitTopic 应对其返回 false ⇒ 极限行话那几类自动剔除。
const LESSONS = [
  { title: '红烧肉', content: '做红烧肉，先把五花肉切块焯水去腥，然后锅里少放油把肉煎到两面金黄出油，盛出。锅里留底油炒糖色，糖融化冒小泡变枣红时下肉翻匀，加生抽老抽料酒和热水，小火炖四十分钟，最后大火收汁就行。', concepts: ['焯水', '糖色', '收汁', '小火慢炖'] },
  { title: '和爱发脾气的同事相处', content: '遇到爱发脾气的同事，先别硬顶。他情绪上头的时候你说什么他都听不进去，不如先听他说完，等他冷静了再讲你的事。平时把工作上的事都留文字记录，免得事后说不清。', concepts: ['情绪', '沟通', '边界', '留痕'] },
  { title: '孩子越管越叛逆', content: '孩子越大越不想被管。你越盯着他写作业、越替他做决定，他越觉得这是你的事不是他的事，慢慢就没了主动性。不如把决定权一点点交还给他，让他自己承担后果，他反而会长出责任心。', concepts: ['自主', '控制', '内驱力', '承担后果'] },
  { title: '跑步膝盖疼', content: '跑步膝盖疼多半是量和姿势的问题。刚开始跑不要一次跑太多，每周增量别超过上一周的百分之十。落脚要轻，别用脚后跟重重砸地，身体微微前倾用臀部发力，跑完要拉伸。', concepts: ['增量', '姿势', '落地', '拉伸'] },
  { title: '为什么总存不住钱', content: '很多人存不住钱是因为钱进了活期账户就随手花掉了。办法是把工资一到账就先转一笔去单独账户，眼不见为净。再把想买的东西放购物车晾三天，大多数冲动到时候就消了。', concepts: ['冲动', '预算', '自动储蓄', '延迟满足'] },
];

const rounds = Number(process.argv[2]) || 3;

(async () => {
  const all = [];
  console.log('LLM 状态:', JSON.stringify(llmStatus()));
  console.log('PROBE_ORDER 总长:', PROBE_ORDER.length, '（日常课题 limitTopic=false ⇒ 候选剔除 order/law/squeeze/cauchy）');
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
    const row = { title: L.title, usedLLM: result.usedLLM, coverage: result.coverage, limitTopic: false, probes: [] };
    (result.probes || []).forEach((p, i) => {
      console.log(`  ${i + 1}. [${p.type}] ${p.say}`);
      row.probes.push({ type: p.type, say: p.say, usedLLM: p.usedLLM });
    });
    all.push(row);
  }
  console.log('\n\n===== 汇总：全部探测原话 =====');
  all.forEach((r) => { console.log(`\n[${r.title}]（limitTopic=false）`); r.probes.forEach((p, i) => console.log(`  ${i + 1}. (${p.type}${p.usedLLM ? '' : '/兜底'}) ${p.say}`)); });
  fs.writeFileSync(path.join(__dirname, '..', 'sessions', 'sim-batch-everyday.json'), JSON.stringify(all, null, 2), 'utf-8');
  console.log('\n总探测数:', all.reduce((a, r) => a + r.probes.length, 0));
})().catch((e) => { console.error('BATCH ERROR:', e && e.stack || e); process.exit(1); });
