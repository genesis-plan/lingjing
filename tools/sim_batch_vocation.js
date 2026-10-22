'use strict';
// 职业技能批量模拟：用全新的、与之前数学/科学/家常课题都无关的职业技能，
// 证明镜子的照—问引擎在职业领域同样话题无关、能照出操作盲区。
// 用法：node tools/sim_batch_vocation.js <轮数>
// 输出：每个职业技能课题的探测原话 + 汇总到 sessions/sim-batch-vocation.json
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

// 真实职业技能：全部含清晰操作步骤与易漏盲区；不含数学/极限术语（isLimitTopic=false ⇒ 极限行话剔除）。
const LESSONS = [
  { title: '电工接五孔插座', content: '装五孔插座，先拉闸断电，用验电笔确认火线没电再动手。面对插孔，左边接零线，右边接火线，中间上面那个孔接地线。接线时把线头剥出一点铜丝，顺时针绕在螺丝上拧紧，最后把盖子合上。地线那个孔千万别省，它是保命的。', concepts: ['断电验电', '左零右火', '接地', '拧紧'] },
  { title: '焊工平焊', content: '平焊就是把焊条拿在手里，在平放的两块钢板接缝上熔化连接。电流要先按焊条直径调好，一般焊条越粗电流越大。焊条和焊件夹大概七十五度，沿着接缝匀速往前推，眼睛盯着熔池，看到熔池亮亮地往两边摊开就说明焊透了。收尾时把弧坑填满再抬手。', concepts: ['电流匹配', '焊条角度', '熔池', '收弧'] },
  { title: '理发师剪层次', content: '剪层次先把头发分区，头顶一片、两侧各一片、后面一片。剪的时候手指夹住头发，梳子挑起来，头发被挑起的角度决定层次高低——挑得越平层次越低，挑得越立层次越高。剪刀尖对着梳子平行剪，别斜着切。最后用点剪修一下发尾让它自然。', concepts: ['分区', '提升角度', '平行剪', '点剪'] },
  { title: '园艺扦插', content: '扦插就是用植物的枝条栽出新的植株。选一根当年生的半木质化枝条，在节下方斜着剪一刀，斜口比平口生根多。把下面的叶子摘掉，只留顶端两三片，插进疏松的土里，浇透水，罩个塑料袋保持湿度，放在有散射光的地方，别直晒。', concepts: ['选枝', '斜切口', '保湿', '散射光'] },
];

const rounds = Number(process.argv[2]) || 5;

(async () => {
  const all = [];
  console.log('LLM 状态:', JSON.stringify(llmStatus()));
  console.log('PROBE_ORDER 总长:', PROBE_ORDER.length, '（职业技能非极限课题 limitTopic=false ⇒ 候选剔除 order/law/squeeze/cauchy）');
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
  fs.writeFileSync(path.join(__dirname, '..', 'sessions', 'sim-batch-vocation.json'), JSON.stringify(all, null, 2), 'utf-8');
  console.log('\n总探测数:', all.reduce((a, r) => a + r.probes.length, 0), '｜真LLM数:', all.reduce((a, r) => a + r.probes.filter((p) => p.usedLLM).length, 0));
})().catch((e) => { console.error('BATCH ERROR:', e && e.stack || e); process.exit(1); });
