/**
 * 灵境 · 智能学伴 —— 盲区评估（可解释的确定性评分）
 *
 * 不用另一个大模型当裁判：用「要点覆盖 + 复述充分度 + 结构词」三项可解释指标，
 * 得到 0~1 的讲解得分，再交给 BKT 与 FSRS 使用。
 * 可选接入大模型，只让它当「陪练的第二意见」，最终分数仍由这里决定（可审计）。
 */

const CONNECTIVES = [
  "先", "然后", "再", "最后", "因为", "所以", "如果", "比如",
  "第一", "第二", "首先", "其次", "接着",
];

export function normalize(text) {
  return String(text ?? "")
    .replace(/\s+/g, "")
    .replace(/[，。！？、；：,.!?;:""''（）()【】\[\]《》<>—\-…·]/g, "")
    .toLowerCase();
}

export function cjkCount(text) {
  return (String(text ?? "").match(/[\u4e00-\u9fff]/g) || []).length;
}

/**
 * @param {object} lesson 课程 JSON
 * @param {string} text   学习者的复述
 * @param {number} confidence 自评把握 1~3（1=没底，2=有点明白，3=很有把握）
 */
export function evaluateExplanation(lesson, text, confidence = 2) {
  const raw = String(text ?? "").trim();
  const norm = normalize(raw);
  const keyPoints = lesson.keyPoints || [];

  const covered = [];
  const missing = [];
  for (const kp of keyPoints) {
    const words = kp.keywords?.length ? kp.keywords : [kp.text];
    const hit = words.some((w) => norm.includes(normalize(w)));
    if (hit) covered.push(kp);
    else missing.push(kp);
  }

  const coverage = keyPoints.length ? covered.length / keyPoints.length : 0;
  const words = cjkCount(raw);
  const elaboration = Math.min(1, words / 60);

  const connectiveHits = CONNECTIVES.filter((w) => norm.includes(w));
  const structure = Math.min(1, connectiveHits.length / 3);

  // 误解：说了误区关键词，却没说出对应纠正词
  const misconceptions = [];
  for (const m of lesson.misconceptions || []) {
    const said = (m.keywords || []).some((k) => norm.includes(normalize(k)));
    const corrected = (m.corrections || []).some((k) => norm.includes(normalize(k)));
    if (said && !corrected) misconceptions.push(m);
  }

  let score;
  if (keyPoints.length === 0) {
    score = Math.min(1, 0.5 * elaboration + 0.5 * structure);
  } else {
    score = 0.72 * coverage + 0.16 * elaboration + 0.12 * structure;
    if (misconceptions.length) score = Math.max(0, score - 0.12 * misconceptions.length);
  }
  score = Math.round(Math.max(0, Math.min(1, score)) * 100) / 100;

  const probes = buildProbes(lesson, missing);

  let grade = 1;
  if (score >= 0.82) grade = 4;
  else if (score >= 0.62) grade = 3;
  else if (score >= 0.38) grade = 2;

  return {
    score,
    coverage: Math.round(coverage * 100) / 100,
    wordCount: words,
    connectiveHits,
    confidence: Math.max(1, Math.min(3, Number(confidence) || 2)),
    covered: covered.map((k) => ({ id: k.id, text: k.text })),
    missing: missing.map((k) => ({ id: k.id, text: k.text, hint: k.hint || "" })),
    misconceptions: misconceptions.map((m) => ({ text: m.text, fix: m.fix || "" })),
    probes,
    grade,
  };
}

function buildProbes(lesson, missing) {
  const map = new Map((lesson.probes || []).map((p) => [p.kp, p.q]));
  const out = [];
  for (const kp of missing.slice(0, 3)) {
    out.push(map.get(kp.id) || `你能用自己的话，再讲一讲「${kp.text}」是怎么一回事吗？`);
  }
  if (out.length === 0) {
    out.push("讲得挺清楚。能举一个你身边的例子，把它讲得更具体一点吗？");
  }
  if (out.length < 2) out.push("这一步最容易弄错的地方是什么？");
  if (out.length < 3) out.push("如果身边的老朋友问你，你会怎么用一句话说清楚？");
  return out.slice(0, 3);
}