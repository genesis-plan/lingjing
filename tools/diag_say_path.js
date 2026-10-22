'use strict';
// 诊断：复刻 mirrorAsk 的「问」链路（reason→say→cleanSay→clipAtBoundary→fidelity），
// 看日常课题下 LLM 的 say 到底在哪一步丢掉了，导致全走兜底。
process.env.LINGJING_LLM_PROVIDER = 'siliconflow';
process.env.LINGJING_SILICONFLOW_KEY = 'sk-ibagnlanetzdpkfyxlkllnjjzlnzbrqwolvincitqcwembpx';
process.env.LINGJING_SF_REASON = 'Qwen/Qwen2.5-7B-Instruct';
process.env.LINGJING_SF_SAY = 'Qwen/Qwen2.5-7B-Instruct';
process.env.LINGJING_SF_CHAT = 'Qwen/Qwen2.5-7B-Instruct';

const { sfChat, cleanSay } = require('../teacher.js');
const fidelity = require('../probe-fidelity.js');

const lessonTitle = '孩子越管越叛逆';
const lessonText = '孩子越大越不想被管。你越盯着他写作业、越替他做决定，他越觉得这是你的事不是他的事，慢慢就没了主动性。不如把决定权一点点交还给他，让他自己承担后果，他反而会长出责任心。';
const target = '自主';
const gap = '决定权交还后怎么保证他真的长出责任心';

async function one(i) {
  const s = await sfChat('say',
    `你是民国学堂里的学生「小明」。你不是助手，你就是这个学生本人。\n` +
    `你进课堂前就有一个（可能是错的）想法：「我总觉得不管孩子就是不负责」。\n` +
    `⚠️ 你只做一件事：逼先生把话说清楚。\n` +
    `⚠️ 必须先亮出你自己的旧想法，再说它跟先生讲的哪里对不上。\n` +
    `⚠️ 必须具体：拿生活里一件真事当材料；不许讲空道理。\n` +
    `只回一句话（不超过40字，大白话），把下面这个缺口用你自己的困惑反弹回去——不许替先生解释、不许改写他的意思。`,
    `先生在讲：《${lessonTitle}》\n内容：${lessonText}\n这枚缺口：${gap}\n你的旧想法：我总觉得不管孩子就是不负责\n这轮姿态：针对「${target}」，问先生：它和另一个说法到底差在哪？你总把这两个搞混。`,
    { maxTokens: 120, temperature: 0.9 + (i % 3) * 0.03, deadline: Date.now() + 20000 });
  const cleaned = (cleanSay(s) || '').split('\n').map((x) => x.trim()).filter(Boolean).pop() || '';
  const clipped = fidelity.clipAtBoundary(cleaned, 48);
  const fid = clipped ? fidelity.checkFidelity(clipped, lessonText) : { faithful: false, reasons: [{ kind: 'empty-after-clip' }] };
  console.log(`--- 第${i + 1}次 ---`);
  console.log('  raw len=', (s || '').length);
  console.log('  cleaned=', JSON.stringify(cleaned));
  console.log('  clipped=', JSON.stringify(clipped));
  console.log('  faithful=', fid.faithful, 'reasons=', JSON.stringify(fid.reasons));
}

(async () => {
  for (let i = 0; i < 4; i++) await one(i);
})().catch((e) => { console.error('ERR', e && e.stack || e); process.exit(1); });
