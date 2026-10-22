'use strict';
// 实证：大模型到底调没调、有没有真理解先生的话。
// 用法：
//   node tools/diag_llm_proof.js withkey   —— 带硅基流动 key，真调 LLM
//   node tools/diag_llm_proof.js nokey    —— 撤掉 key，走确定性兜底模板（对照组）
//   node tools/diag_llm_proof.js trace    —— 把"镜子"的两步（照 reason / 问 say）收到的提示词和模型原话吐出来
//
// ⚠️ key 必须在 require('../teacher.js') 之前决定是否设置（llm.js 模块加载时读 key）。
const mode = process.argv[2] || 'withkey';
if (mode === 'withkey' || mode === 'trace') {
  process.env.LINGJING_LLM_PROVIDER = 'siliconflow';
  process.env.LINGJING_SILICONFLOW_KEY = 'sk-ibagnlanetzdpkfyxlkllnjjzlnzbrqwolvincitqcwembpx';
  process.env.LINGJING_SF_REASON = 'Qwen/Qwen2.5-7B-Instruct';
  process.env.LINGJING_SF_SAY = 'Qwen/Qwen2.5-7B-Instruct';
  process.env.LINGJING_SF_CHAT = 'Qwen/Qwen2.5-7B-Instruct';
}
// nokey：不设置任何 key ⇒ sfChat 拿不到凭据 ⇒ 全部回落到确定性兜底模板

const { runClassroom, parseLesson, llmStatus, sfChat, cleanSay } = require('../teacher.js');

const LESSON = '电工接五孔插座::装五孔插座，先拉闸断电，用验电笔确认火线没电再动手。面对插孔，左边接零线，右边接火线，中间上面那个孔接地线。接线时把线头剥出一点铜丝，顺时针绕在螺丝上拧紧，最后把盖子合上。地线那个孔千万别省，它是保命的。||断电验电|左零右火|接地|拧紧';

async function runBatch() {
  console.log(`\n########## 模式=${mode} ##########`);
  console.log('LLM 状态:', JSON.stringify(llmStatus()));
  const r = await runClassroom(parseLesson(LESSON), { maxRounds: 5, onLog: () => {}, onEvent: () => {} });
  const nLLM = (r.probes || []).filter((p) => p.usedLLM).length;
  console.log(`usedLLM=${r.usedLLM} 探测=${r.probes.length} 真LLM=${nLLM}`);
  (r.probes || []).forEach((p, i) => console.log(`  ${i + 1}. [${p.type}${p.usedLLM ? '' : '/兜底模板'}]\n     ${p.say}`));
}

async function runTrace() {
  console.log(`\n########## 模式=trace（照—问两步原话）##########`);
  const lessonText = '装五孔插座，先拉闸断电，用验电笔确认火线没电再动手。面对插孔，左边接零线，右边接火线，中间上面那个孔接地线。接线时把线头剥出一点铜丝，顺时针绕在螺丝上拧紧，最后把盖子合上。地线那个孔千万别省，它是保命的。';
  const target = '验电笔';
  console.log('——— 第①步「照」：把先生原话 + 要点喂给 reason 模型，让它找缺口 ———');
  console.log('【发给模型的提示词（含先生原话）】\n' + `  先生原话：「${lessonText}」\n  本轮要钉的要点：「${target}」\n  （系统提示：找出最值得追问的一个具体缺口，≤28字）`);
  const g = await sfChat('reason',
    '你是课堂里的"镜子"。先生刚讲了一句话，你要找出这句话里最值得被追问的一个具体缺口…只输出这一枚缺口（不超过28字）。',
    `先生原话：「${lessonText}」\n这枚学生进课堂前以为：「电这东西碰一下就完蛋」\n本轮要钉的要点：「${target}」`,
    { maxTokens: 64, temperature: 0.35, deadline: Date.now() + 20000 });
  const gap = (cleanSay(g) || '').split('\n').map((s) => s.trim()).filter(Boolean).pop() || target;
  console.log('【模型返回的缺口】', JSON.stringify(gap));

  console.log('\n——— 第②步「问」：把缺口 + 先生原话喂给 say 模型，让它以民国学生口吻开口 ———');
  console.log('【发给模型的提示词（含先生原话 + 缺口）】\n' +
    `  先生在讲：《电工接五孔插座》\n  内容：${lessonText}\n  这枚缺口：${gap}\n  你的旧想法：电这东西碰一下就完蛋`);
  const s = await sfChat('say',
    '你是民国学堂里的学生「小明」。…只回一句话（不超过40字，大白话），把下面这个缺口用你自己的困惑反弹回去——不许替先生解释、不许改写他的意思。',
    `先生在讲：《电工接五孔插座》\n内容：${lessonText}\n这枚缺口：${gap}\n你的旧想法：电这东西碰一下就完蛋\n这轮姿态：针对「${target}」，问先生：什么情况下它就不成立了？界限在哪儿？`,
    { maxTokens: 120, temperature: 0.9, deadline: Date.now() + 20000 });
  const say = (cleanSay(s) || '').split('\n').map((x) => x.trim()).filter(Boolean).pop() || '';
  console.log('【模型返回的学生原话】', JSON.stringify(say));
  console.log('\n→ 看：模型输出的缺口和原话，都是针对「验电笔/断电」这个具体内容的，不是固定模板。');
}

(async () => {
  if (mode === 'trace') await runTrace();
  else await runBatch();
})().catch((e) => { console.error('ERR', e && e.stack || e); process.exit(1); });
