'use strict';
// 新一轮全新题材模拟：爱好/艺术/运动（与既往数学/科学/家常/职业技能 14 课题均无关），
// 继续证明镜子的照—问引擎话题无关。
// 用法：node tools/sim_batch_new.js <轮数>
// 输出：每个课题的探测原话 + 汇总到 sessions/sim-batch-new.json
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

// 全新题材：爱好/艺术/运动，含清晰技法步骤与易漏盲区；不含数学/极限术语（isLimitTopic=false）。
const LESSONS = [
  { title: '羽毛球发球', content: '发球时左手把球拿稳，右手握拍像握菜刀那样放松。球抛起一点点，在腰以下用拍框把球轻推过去，落点控制在对方发球线附近。发完脚要马上动起来准备下一拍。记住发球不能过腰、不能过手，不然算违例。', concepts: ['发球过腰过手', '击球点', '落点控制', '抛球'] },
  { title: '摄影逆光人像', content: '拍逆光人像，让太阳在人物背后，镜头朝着光。先用点测光对着人脸亮的地方测，再加大概一两档曝光补偿，不然人脸会黑。要是反差太大，就用反光板或闪光灯给人脸补一点光。注意镜头别直冲太阳，不然画面会起雾。', concepts: ['点测光', '曝光补偿', '反光板补光', '眩光'] },
  { title: '书法写楷书', content: '写楷书笔要拿直，指实掌虚。下笔用中锋，笔锋走在笔画中间，提按要有轻重，横画收笔要回锋。字的结构要匀称，偏旁之间留出空隙。初学先描红再临帖，每天写半小时比一次写很久有用。', concepts: ['中锋运笔', '提按', '结字', '临帖'] },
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
  fs.writeFileSync(path.join(__dirname, '..', 'sessions', 'sim-batch-new.json'), JSON.stringify(all, null, 2), 'utf-8');
  console.log('\n总探测数:', all.reduce((a, r) => a + r.probes.length, 0), '｜真LLM数:', all.reduce((a, r) => a + r.probes.filter((p) => p.usedLLM).length, 0));
})().catch((e) => { console.error('BATCH ERROR:', e && e.stack || e); process.exit(1); });
