'use strict';
// 未见过技能泛化验证：用 3 个此前 20 个测试从未出现过、也不可能预置的冷门技能，
// 证明引擎不写死话题、对任意新课题仍真调 LLM 并产出内容专属探测。
// 用法：node tools/sim_batch_unseen.js <轮数>
// 输出：每个课题的探测原话 + 汇总到 sessions/sim-batch-unseen.json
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

// 此前 20 课题从未出现、也不可能预置的冷门技能；不含数学/极限术语（isLimitTopic=false）。
const LESSONS = [
  { title: '咖啡手冲', content: '手冲咖啡，先按一比十五的粉水比称好粉和水。水烧到九十度左右，先润湿滤纸，粉里倒一点水闷蒸三十秒让咖啡排气。之后分两三次绕圈注水，水流要稳要细，总萃取时间控制在两分半到三分钟。粉磨太粗会淡，太细会苦。', concepts: ['粉水比', '水温', '闷蒸', '绕圈注水'] },
  { title: '攀岩打八字结', content: '攀岩保护站用人要打八字结套在安全带承重环上。把绳头从承重环穿出，绕主绳一圈再穿回，形成一个八字，最后把绳头反穿回八字的另一股，拉紧。绳尾要留至少十厘米。打完用手摸一遍检查反穿对了没有，再让搭档确认。', concepts: ['八字结', '绳尾余量', '反穿检查', '搭档确认'] },
  { title: '自行车补内胎', content: '补内胎，先拆轮、扒外胎、取出内胎，打点气找漏，听到嘶嘶声或泡水看冒泡定位破口。用砂纸把破口周围打磨毛糙，涂一层补胎胶等它半干，贴上补片用力压牢，静置几分钟再装回。装回时别让内胎被外胎边夹住，打气前先用手把外胎捋顺。', concepts: ['找漏', '打磨涂胶', '贴补片', '防夹胎'] },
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
  all.forEach((r) => { console.log(`\n[${r.title}]`); r.probes.forEach((p, i) => console.log(`  ${i + 1}. (${p.type}${p.usedLLM ? '' : '/兜底'})) ${p.say}`)); });
  fs.writeFileSync(path.join(__dirname, '..', 'sessions', 'sim-batch-unseen.json'), JSON.stringify(all, null, 2), 'utf-8');
  console.log('\n总探测数:', all.reduce((a, r) => a + r.probes.length, 0), '｜真LLM数:', all.reduce((a, r) => a + r.probes.filter((p) => p.usedLLM).length, 0));
})().catch((e) => { console.error('BATCH ERROR:', e && e.stack || e); process.exit(1); });
