'use strict';
// AI 的使用 批量模拟：全新领域（与既往数学/科学/家常/职业技能/爱好艺术运动 17 课题均无关），
// 继续证明镜子的照—问引擎话题无关。
// 用法：node tools/sim_batch_ai.js <轮数>
// 输出：每个课题的探测原话 + 汇总到 sessions/sim-batch-ai.json
//
// ⚠️ 必须在 require('../teacher.js') 之前设好 SiliconFlow 凭据（llm.js 模块加载时读 key）。

process.env.LINGJING_LLM_PROVIDER = 'siliconflow';
process.env.LINGJING_SILICONFLOW_KEY = 'sk-ibagnlanetzdpkfyxlkllnjjzlnzbrqwolvincitqcwembpx';
process.env.LINGJING_SF_REASON = 'Qwen/Qwen2.5-7B-Instruct';
process.env.LINGJING_SF_SAY = 'Qwen/Qwen2.5-7B-Instruct';
process.env.LINGJING_SF_CHAT = 'Qwen/Qwen2.5-7B-Instruct';

const path = require('path');
const fs = require('fs');
const { runClassroom, parseLesson, llmStatus, PROBE_ORDER } = require('../teacher.js');

// 全新领域：AI 的使用。含可操作的经验步骤与易漏盲区；不含数学/极限术语（isLimitTopic=false）。
const LESSONS = [
  { title: '怎么用好AI助手', content: '用 AI 帮忙，先把你要的事说清楚，别只丢一句"帮我写个东西"。给足背景和具体要求，它才答得准。它给的答案你要自己核对，别直接照抄，尤其是数字和事实。让它一步步想，比让它一口给结论更靠谱。一次不对就换个说法再问，多试几次。', concepts: ['给足背景', '自己核对', '分步思考', '换说法再问'] },
  { title: '用AI写代码', content: '让 AI 写代码，先讲清你要实现什么功能、用什么语言、跑在什么环境。让它顺手写点测试，别直接把生成的代码粘到正式项目里就运行。生成的代码要自己读一遍，重点看有没有把密码或秘钥写死、有没有删库那种危险操作。它说能跑不代表真的跑过。', concepts: ['讲清需求', '写测试', '人工审查', '别轻信能跑'] },
  { title: '用AI查资料辨真假', content: '用 AI 查资料，让它把信息出处标出来，别只给结论。关键事实要去别的地方交叉验证，因为 AI 会一本正经地编造它根本没见过的引用和日期。它说"根据最新研究"时尤其要警惕，问清楚到底是哪篇。把它当助手，别当权威。', concepts: ['标出处', '交叉验证', '警惕编造', '别当权威'] },
];

const rounds = Number(process.argv[2]) || 6;

(async () => {
  const all = [];
  console.log('LLM 状态:', JSON.stringify(llmStatus()));
  console.log('PROBE_ORDER 总长:', PROBE_ORDER.length, '（非极限课题 limitTopic=false ⇒ 候选剔除 order/law/squeeze/cauchy）');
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
    const nLLM = (result.probes || []).filter((p) => p.usedLLM).length;
    console.log(`usedLLM=${result.usedLLM} 探测=${result.probes.length}（真LLM=${nLLM}）覆盖=${result.coverage}/${(result.concepts || []).length}`);
    const row = { title: L.title, usedLLM: result.usedLLM, coverage: result.coverage, probes: [] };
    (result.probes || []).forEach((p, i) => {
      console.log(`  ${i + 1}. [${p.type}] ${p.say}`);
      row.probes.push({ type: p.type, say: p.say, usedLLM: !!p.usedLLM });
    });
    all.push(row);
  }
  console.log('\n\n===== 汇总：全部探测原话 =====');
  all.forEach((r) => { console.log(`\n[${r.title}]`); r.probes.forEach((p, i) => console.log(`  ${i + 1}. (${p.type}${p.usedLLM ? '' : '/兜底'}) ${p.say}`)); });
  fs.writeFileSync(path.join(__dirname, '..', 'sessions', 'sim-batch-ai.json'), JSON.stringify(all, null, 2), 'utf-8');
  console.log('\n总探测数:', all.reduce((a, r) => a + r.probes.length, 0), '｜真LLM数:', all.reduce((a, r) => a + r.probes.filter((p) => p.usedLLM).length, 0));
})().catch((e) => { console.error('BATCH ERROR:', e && e.stack || e); process.exit(1); });
