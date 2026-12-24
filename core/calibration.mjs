/**
 * 灵境 · 智能学伴 —— 把握校准（Calibration）与学习趋势
 *
 * 数学方法（都是公开、成熟、可手算验证的）：
 *   1) Brier 分数：BS = (1/N) Σ (p_i - y_i)^2，越小越好；
 *      p_i 是复述前自评把握对应的「讲明白概率」，y_i 是这次是否真的讲明白（得分≥0.62）。
 *   2) Brier 技巧分：BSS = 1 - BS / BS_ref，BS_ref 是用总体通过率瞎猜的 Brier；
 *      BSS > 0 表示你的把握比「一律按平均通过率猜」更准。
 *   3) 校准偏差：bias = mean(p_i - y_i)，正数=容易高估自己，负数=偏保守。
 *   4) 可靠性分组：按自评 1/2/3 分组，对比「自评映射概率」与「实际通过率」。
 *   5) 最小二乘趋势：对最近至多 8 次复述得分做一元线性回归，取斜率判断上升/平稳/下降。
 *
 * 只读 state.history，不调用大模型，不联网。
 */

import { clamp, round } from "./bkt.mjs";

/** 自评 1=没底 / 2=有点明白 / 3=很有把握 对应的「讲明白」先验概率 */
export const CONFIDENCE_PROB = Object.freeze({ 1: 0.2, 2: 0.55, 3: 0.85 });

/** 与 rubric.grade>=3 对齐：得分 ≥ 0.62 视为这次「讲明白了」 */
export const PASS_SCORE = 0.62;

export const CONFIDENCE_LABEL = Object.freeze({ 1: "没底", 2: "有点明白", 3: "很有把握" });

function normConfidence(c) {
  const n = Math.round(Number(c));
  if (!Number.isFinite(n)) return 2;
  return clamp(n, 1, 3);
}

function isScoredExplanation(h) {
  if (!h || typeof h !== "object") return false;
  if (h.kind === "teach") return false;
  if (String(h.lessonId || "").startsWith("teach:")) return false;
  const score = Number(h.score);
  const conf = Number(h.confidence);
  if (!Number.isFinite(score) || !Number.isFinite(conf)) return false;
  if (h.grade === 0) return false;
  return true;
}

/** 从 state.history 抽出可用于校准的复述记录（按时间顺序） */
export function calibrationSamples(history = []) {
  const rows = [];
  for (const h of history || []) {
    if (!isScoredExplanation(h)) continue;
    const confidence = normConfidence(h.confidence);
    const p = CONFIDENCE_PROB[confidence];
    const score = clamp(Number(h.score), 0, 1);
    const y = score >= PASS_SCORE ? 1 : 0;
    rows.push({ at: h.at || null, confidence, p, score, y });
  }
  return rows;
}

/** 最小二乘斜率：x=0..n-1，y=得分；返回每次复述的平均变化 */
export function linearSlope(values = []) {
  const ys = values.map((v) => Number(v)).filter((v) => Number.isFinite(v));
  const n = ys.length;
  if (n < 2) return null;
  const xMean = (n - 1) / 2;
  const yMean = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    num += (i - xMean) * (ys[i] - yMean);
    den += (i - xMean) ** 2;
  }
  if (den === 0) return null;
  return num / den;
}

/**
 * 把握校准报告。
 * @param {Array} history state.history
 * @param {{recent?:number}} opts recent=趋势最多回看的次数
 */
export function calibrationReport(history = [], opts = {}) {
  const rows = calibrationSamples(history);
  const n = rows.length;
  const buckets = [1, 2, 3].map((c) => {
    const group = rows.filter((r) => r.confidence === c);
    const count = group.length;
    const predicted = count ? group.reduce((s, r) => s + r.p, 0) / count : CONFIDENCE_PROB[c];
    const passRate = count ? group.reduce((s, r) => s + r.y, 0) / count : null;
    return {
      confidence: c,
      label: CONFIDENCE_LABEL[c],
      count,
      predicted: round(predicted, 3),
      passRate: passRate === null ? null : round(passRate, 3),
    };
  });

  const recentLimit = Math.max(2, Number(opts.recent) || 8);
  const recent = rows.slice(-recentLimit);
  const slope = linearSlope(recent.map((r) => r.score));
  let trendLabel = "样本还不够";
  if (slope !== null) {
    if (slope > 0.03) trendLabel = "上升";
    else if (slope < -0.03) trendLabel = "下降";
    else trendLabel = "平稳";
  }

  if (n === 0) {
    return {
      n: 0,
      brier: null,
      bss: null,
      bias: null,
      passRate: null,
      label: "还没有复述记录",
      advice: "先完整学一课、用自己的话讲一遍，这里就会开始计算。",
      buckets,
      trend: { n: recent.length, slope: null, label: trendLabel, deltaPoints: null },
    };
  }

  const brier = rows.reduce((s, r) => s + (r.p - r.y) ** 2, 0) / n;
  const bias = rows.reduce((s, r) => s + (r.p - r.y), 0) / n;
  const passRate = rows.reduce((s, r) => s + r.y, 0) / n;
  const brierRef = rows.reduce((s, r) => s + (passRate - r.y) ** 2, 0) / n;
  const bss = brierRef > 0 ? 1 - brier / brierRef : null;

  let label = "把握挺准";
  let advice = "你的自评和实际讲明白的程度基本对得上。";
  if (n < 3) {
    label = "样本还少";
    advice = "再讲 2～3 次，校准分数会更可靠。";
  } else if (bias > 0.12) {
    label = "容易高估自己";
    advice = "自评时往往比实际掌握更乐观：下次先别急着选「很有把握」，讲完再回看盲区。";
  } else if (bias < -0.12) {
    label = "有点低估自己";
    advice = "你其实讲得比自评更好：下次可以更自信一点，选「有点明白」或「很有把握」。";
  }

  return {
    n,
    brier: round(brier, 3),
    bss: bss === null ? null : round(bss, 3),
    bias: round(bias, 3),
    passRate: round(passRate, 3),
    label,
    advice,
    buckets,
    trend: {
      n: recent.length,
      slope: slope === null ? null : round(slope, 3),
      label: trendLabel,
      deltaPoints: slope === null ? null : Math.round(slope * 100),
    },
  };
}