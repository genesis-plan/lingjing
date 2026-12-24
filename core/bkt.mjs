/**
 * 灵境 · 智能学伴 —— BKT 掌握度模型
 * Bayesian Knowledge Tracing (Corbett & Anderson, 1995)
 *
 * 对每个技能维护一个「已掌握概率」pKnown，并用一次证据（讲解得分 0~1）更新：
 *   P(L|obs) = P(obs|L)P(L) / [P(obs|L)P(L) + P(obs|¬L)P(¬L)]
 *   然后加学习转移：P(L') = P(L|obs) + (1 - P(L|obs)) * pT
 *
 * 四个参数都有成熟默认值，也可以后续用真实学习数据做 EM 拟合。
 */

export const BKT_DEFAULTS = Object.freeze({
  pL0: 0.2, // 学之前已掌握的先验概率
  pT: 0.25, // 一次学习后从不会到会的转移概率
  pS: 0.1, // 会了但答错的概率（slip）
  pG: 0.2, // 不会但答对的概率（guess）
});

export function clamp(x, lo, hi) {
  return Math.min(hi, Math.max(lo, x));
}

export function round(x, n = 4) {
  const p = 10 ** n;
  return Math.round(x * p) / p;
}

/** 给定当前掌握度，预测这次「讲明白」的概率 */
export function predictCorrect(pKnown, params = BKT_DEFAULTS) {
  const p = { ...BKT_DEFAULTS, ...params };
  return pKnown * (1 - p.pS) + (1 - pKnown) * p.pG;
}

/**
 * 用一次证据更新 BKT 状态。
 * @param {object} state  形如 { pKnown, attempts, ... }，可缺省
 * @param {number|boolean} evidence  0~1 的连续证据（布尔值会自动转 0/1）
 * @param {object} params  可覆盖 pL0/pT/pS/pG
 */
export function updateBKT(state = {}, evidence, params = BKT_DEFAULTS) {
  const p = { ...BKT_DEFAULTS, ...params };
  const prior = clamp(state.pKnown ?? p.pL0, 0.001, 0.999);

  if (typeof evidence !== "number" || Number.isNaN(evidence)) {
    return {
      ...state,
      pKnown: round(prior),
      pL0: p.pL0,
      pT: p.pT,
      pS: p.pS,
      pG: p.pG,
      attempts: state.attempts ?? 0,
    };
  }

  const s = clamp(evidence, 0, 1);
  // 连续化的似然：分数越接近 1，越像「会」；越接近 0，越像「不会」
  const likeKnown = (1 - p.pS) * s + p.pS * (1 - s);
  const likeUnknown = p.pG * s + (1 - p.pG) * (1 - s);
  const numerator = prior * likeKnown;
  const denominator = numerator + (1 - prior) * likeUnknown;
  const posterior = denominator > 0 ? numerator / denominator : prior;

  // 学习转移：这次讲解本身也是一次学习
  const afterLearning = posterior + (1 - posterior) * p.pT;

  return {
    ...state,
    pL0: p.pL0,
    pT: p.pT,
    pS: p.pS,
    pG: p.pG,
    pKnown: round(clamp(afterLearning, 0.001, 0.999)),
    attempts: (state.attempts ?? 0) + 1,
  };
}

export function masteryOf(skillState) {
  return skillState?.bkt?.pKnown ?? BKT_DEFAULTS.pL0;
}

/**
 * 二元信息熵 H(p) = -p·log2(p) - (1-p)·log2(1-p)，单位 bit。
 * p=0.5 时最大（1 bit，最不确定）；越接近 0 或 1 越确定。
 */
export function binaryEntropy(pKnown) {
  const p = clamp(Number(pKnown), 1e-6, 1 - 1e-6);
  return -(p * Math.log2(p) + (1 - p) * Math.log2(1 - p));
}

/**
 * 掌握度的不确定性：用 Beta 后验近似给出 95% 可信区间。
 * 把 BKT 的 pKnown 当作后验均值，等效样本量 κ = attempts + 2（先验强度 2），
 * 方差近似 p(1-p)/(κ+1)，标准误 SE=√方差，区间为 p ± 1.96·SE（截断到 [0,1]）。
 * 说明：这是可解释的近似区间，不是精确的 Beta-Binomial 共轭后验；
 * attempts 越少区间越宽，避免「只讲一次就以为稳了」。
 */
export function masteryInterval(skillState) {
  const bkt = skillState?.bkt || {};
  const p = clamp(Number(bkt.pKnown ?? BKT_DEFAULTS.pL0), 0.001, 0.999);
  const attempts = Math.max(0, Number(bkt.attempts) || 0);
  const kappa = attempts + 2;
  const se = Math.sqrt((p * (1 - p)) / (kappa + 1));
  const margin = 1.96 * se;
  const low = clamp(p - margin, 0, 1);
  const high = clamp(p + margin, 0, 1);
  return {
    p: round(p, 3),
    se: round(se, 3),
    low: round(low, 3),
    high: round(high, 3),
    width: round(high - low, 3),
    entropyBits: round(binaryEntropy(p), 3),
  };
}