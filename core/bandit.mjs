/**
 * 灵境 · 智能学伴 —— Thompson 采样（多臂老虎机）
 *
 * 每条候选课程是一个 Bernoulli 臂：Beta(1+成功, 1+失败) 后验。
 * 每次从各臂的后验里各抽一个 θ，选 θ 最大的那一条。
 * 这是成熟算法（Thompson, 1933），既能利用（prior mean 高的先学），也能探索（冷门课也有机会被抽到）。
 */

function gaussian(rng) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function gammaSample(shape, rng = Math.random) {
  if (shape < 1) {
    return gammaSample(shape + 1, rng) * Math.pow(rng(), 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = gaussian(rng);
    const v = 1 + c * x;
    if (v <= 0) continue;
    const v3 = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v3;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v3 + Math.log(v3))) return d * v3;
  }
}

export function sampleBeta(alpha, beta, rng = Math.random) {
  const x = gammaSample(Math.max(alpha, 0.01), rng);
  const y = gammaSample(Math.max(beta, 0.01), rng);
  return x / (x + y);
}

/** 用历史成功/失败次数，返回该臂的 Thompson 采样值 */
export function sampleArm(arm = {}, rng = Math.random) {
  return sampleBeta((arm.successes ?? 0) + 1, (arm.failures ?? 0) + 1, rng);
}

/**
 * 从候选里选 Thompson 采样值最高的一个。
 * @param {Array<{id:string, arm:{successes:number,failures:number}}>} candidates
 */
export function chooseByThompson(candidates, rng = Math.random) {
  let best = null;
  let bestValue = -Infinity;
  for (const c of candidates) {
    const value = sampleArm(c.arm, rng);
    if (value > bestValue) {
      bestValue = value;
      best = c;
    }
  }
  return best;
}