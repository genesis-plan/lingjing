/**
 * 灵境 · 智能学伴 —— FSRS-lite 记忆调度
 *
 * 组合成熟算法：Free Spaced Repetition Scheduler (FSRS) 的可解释简化实现。
 * 采用 FSRS-5 的默认权重与核心公式，省略同一日内的短期调度：
 *   R(t,S) = (1 + t / (9S))^-1                  （可提取性）
 *   回忆成功：S' = S * (1 + e^{w8}(11-D)S^{-w9}(e^{(1-R)w10}-1) * 奖惩项)
 *   回忆失败：S' = w11 * D^{-w12} * ((S+1)^{w13}-1) * e^{w14(1-R)}
 *   下一间隔 = S * ln(目标保持率) / ln(0.9)
 *
 * 默认权重来自公开的 FSRS-5 默认参数，仅作为起点；
 * 后续可用真实复习记录，以开源 fsrs 库或自写梯度下降拟合个人参数。
 */

import { clamp, round } from "./bkt.mjs";

export const FSRS_W = Object.freeze([
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046,
  1.54575, 0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315,
  2.9898, 0.51655, 0.6621,
]);

export const DEFAULT_DESIRED_RETENTION = 0.9;

/** 可提取性：过了 elapsedDays 天之后，还记得的概率 */
export function retrievability(elapsedDays, stability) {
  if (!stability || stability <= 0) return 0;
  const t = Math.max(0, elapsedDays);
  return Math.pow(1 + t / (9 * stability), -1);
}

export function initDifficulty(grade, w = FSRS_W) {
  return clamp(w[4] - Math.exp(w[5] * (grade - 1)) + 1, 1, 10);
}

export function initStability(grade, w = FSRS_W) {
  return Math.max(0.5, w[grade - 1]);
}

/**
 * 一次复习后的调度更新。
 * @param {object} state { stability, difficulty, reps, lapses, lastReview }
 * @param {1|2|3|4} grade 1=忘了 2=勉强 3=良好 4=轻松
 * @param {Date|string|number} now
 * @param {{w?:number[], desiredRetention?:number}} opts
 */
export function reviewFSRS(state = {}, grade = 3, now = new Date(), opts = {}) {
  const w = opts.w || FSRS_W;
  const desired = opts.desiredRetention ?? DEFAULT_DESIRED_RETENTION;
  const g = clamp(Math.round(grade), 1, 4);

  const prev = {
    stability: Number(state.stability) || 0,
    difficulty: Number(state.difficulty) || 0,
    reps: Number(state.reps) || 0,
    lapses: Number(state.lapses) || 0,
    lastReview: state.lastReview || null,
    intervalDays: Number(state.intervalDays) || 0,
  };

  const nowMs = new Date(now).getTime();
  let stability;
  let difficulty;
  let r = null;
  let lapses = prev.lapses;

  if (prev.reps === 0 || prev.stability <= 0) {
    stability = initStability(g, w);
    difficulty = initDifficulty(g, w);
  } else {
    const lastMs = new Date(prev.lastReview).getTime();
    const elapsedDays = Math.max(0, (nowMs - lastMs) / 86400000);
    r = retrievability(elapsedDays, prev.stability);

    difficulty = clamp(
      w[7] * initDifficulty(3, w) + (1 - w[7]) * (prev.difficulty - w[6] * (g - 3)),
      1,
      10,
    );

    if (g === 1) {
      stability =
        w[11] *
        Math.pow(prev.difficulty, -w[12]) *
        (Math.pow(prev.stability + 1, w[13]) - 1) *
        Math.exp(w[14] * (1 - r));
      lapses += 1;
    } else {
      const hardPenalty = g === 2 ? w[15] : 1;
      const easyBonus = g === 4 ? w[16] : 1;
      stability =
        prev.stability *
        (1 +
          Math.exp(w[8]) *
            (11 - difficulty) *
            Math.pow(prev.stability, -w[9]) *
            (Math.exp((1 - r) * w[10]) - 1) *
            hardPenalty *
            easyBonus);
    }
  }

  stability = Math.max(0.5, stability);
  const intervalDays = Math.max(
    1,
    Math.round(stability * (Math.log(desired) / Math.log(0.9))),
  );
  const due = new Date(nowMs + intervalDays * 86400000).toISOString();

  return {
    stability: round(stability, 2),
    difficulty: round(difficulty, 2),
    reps: prev.reps + 1,
    lapses,
    lastReview: new Date(nowMs).toISOString(),
    due,
    intervalDays,
    retrievabilityBefore: r === null ? null : round(r, 3),
  };
}

/** 未复习时，当前还剩多少记忆（0~1） */
export function currentRecall(state, now = new Date()) {
  if (!state || !state.stability || !state.lastReview) return 0;
  const elapsed = Math.max(0, (new Date(now).getTime() - new Date(state.lastReview).getTime()) / 86400000);
  return retrievability(elapsed, state.stability);
}