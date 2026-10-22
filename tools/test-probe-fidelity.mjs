'use strict';
// 探测保真回归 —— 用的全是 2026-10-22 真机模拟抓到的**原话**，不是编的用例。
// 每条 fixture 都标注了它在真实课堂里出过什么问题。
// 跑法：node tools/test-probe-fidelity.mjs

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const f = require('../probe-fidelity.js');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? '  →  ' + extra : '')); }
}

// ─────────────────────────────────────────────────────────────
// 真实抓包 1：勾股定理 —— 镜子把"b 的平方"吃掉了
// 老师原话：面积是 a 的平方加 2ab 加 b 的平方
// 镜子原话：先生，您说加b，面积是a的平方加2ab加b这句
// ─────────────────────────────────────────────────────────────
const SQ_TEACHER = '把四个一样的三角形拼成一个大的正方形，外边长是 a 加 b，面积是 a 的平方加 2ab 加 b 的平方；中间那个小正方形边长是 c 减 a 减 b，面积是 c 的平方。两者相等，消掉 2ab，就得到 a 的平方加 b 的平方等于 c 的平方。';
const SQ_STUDENT = '先生，您说加b，面积是a的平方加2ab加b这句，那要是用在不是直角三角形上，这个说法还准吗？';

console.log('\n【真实抓包 1】勾股定理：镜子改写了先生原话（b 的平方被吃掉）');
{
  const r = f.checkFidelity(SQ_STUDENT, SQ_TEACHER);
  ok('检出"丢了指数"的改写', !r.faithful && r.reasons.some((x) => x.kind === 'dropped-exponent'),
    JSON.stringify(r.reasons));
  ok('droppedExponents 指出被削的表达式是 b', f.droppedExponents(SQ_STUDENT, SQ_TEACHER).some((d) => d.quoted === 'b'),
    JSON.stringify(f.droppedExponents(SQ_STUDENT, SQ_TEACHER)));
}

// ─────────────────────────────────────────────────────────────
// 真实抓包 2：勾股定理 —— 镜子编造"等价是极限比值"（先生压根没说过）
// ─────────────────────────────────────────────────────────────
console.log('\n【真实抓包 2】勾股定理：镜子编造先生没说的"极限比值"');
{
  const STU = '诶，那要是换个方向呢？斜边不就小了？你说等价是极限比值，那它俩一直相等吗？';
  const r = f.checkFidelity(STU, SQ_TEACHER);
  ok('检出"编造术语"', !r.faithful && r.reasons.some((x) => x.kind === 'fabricated-term'),
    JSON.stringify(r.reasons));
  ok('编造的词里含 极限比值', f.fabricatedTerms(STU, SQ_TEACHER).some((w) => w.includes('极限')),
    JSON.stringify(f.fabricatedTerms(STU, SQ_TEACHER)));
}

// ─────────────────────────────────────────────────────────────
// 真实抓包 3：光合作用 —— 镜子编造"叶绿体不是最小单位"
// 老师原话只说"这个过程发生在叶绿体里"，没说最小单位
// ─────────────────────────────────────────────────────────────
console.log('\n【真实抓包 3】光合作用：镜子编造"叶绿体不是最小单位"');
{
  const T = '植物用阳光作能量，把水和二氧化碳变成糖（储存能量）和氧气。这个过程发生在叶绿体里，光反应先把水拆开放出氧气，碳固定反应把二氧化碳变成糖。';
  const STU = '诶，那要是叶绿体不是最小单位，而是更大结构的一部分呢？它为何不选在其他地方进行呢？';
  const r = f.checkFidelity(STU, T);
  // 这里不是"引述"（镜子没写"您说…"），而是**假前提**：拿先生没用过的强断言去改写先生的概念。
  ok('检出"假前提"（比"编造术语"更准的分类）', !r.faithful && r.reasons.some((x) => x.kind === 'false-premise'),
    JSON.stringify(r.reasons));
  ok('指认的强断言是 最小', r.reasons.some((x) => x.detail.some((d) => d.claim === '最小')),
    JSON.stringify(r.reasons));
}

// ─────────────────────────────────────────────────────────────
// 真实抓包 4：光合作用 —— 句子被硬裁在半截（悬空逗号）
// ─────────────────────────────────────────────────────────────
console.log('\n【真实抓包 4】光合作用：镜子的话被裁成半句（结尾是"阳光，"）');
{
  const raw = '诶先生，您说光合作用是必须阳光才能发生的吧？那我养的那盆富贵竹放在阳台，突然下雨几天见不到阳光，然后叶子就黄了呀。';
  const clipped = f.clipAtBoundary(raw, 48);
  ok('裁剪后不以悬空标点结尾', !/[,，、；;]$/.test(clipped), JSON.stringify(clipped.slice(-8)));
  ok('裁剪后不是半句（保留了完整分句）', clipped.length >= 12 && !/[，,]$/.test(clipped), JSON.stringify(clipped));
  ok('裁剪确实变短了', clipped.length <= 48);
  ok('裁掉的是"然后叶子就黄了呀"那截尾巴', !clipped.includes('叶子就黄了'), JSON.stringify(clipped.slice(-10)));
}

// ─────────────────────────────────────────────────────────────
// 负面用例：忠实的镜子话**不能**被误伤
// ─────────────────────────────────────────────────────────────
console.log('\n【负面用例】忠实的话不许被误判');
{
  const T = '根号2 是无理数，也就是它写不成两个整数的比。证明是这样：假设根号2 等于 a/b 且 a、b 互质，两边平方得 a 的平方等于 2b 的平方。';
  const GOOD = '你刚说是偶数。偶数的平方能被4整除，那a的——如果a不是整数，那这个推理还能成立吗？';
  const r = f.checkFidelity(GOOD, T);
  ok('忠实引用被判为 faithful', r.faithful, JSON.stringify(r.reasons));
}
{
  const T = '导数就是 x 附近取一个很小的增量 h，看 f(x+h) 减去 f(x)，再除以 h。当 h 无限趋近于 0 的时候，这个比值的极限就是导数。';
  const GOOD = '诶，那要是h完全等于0呢，不就没有增量了吗？界限在哪儿？';
  const r = f.checkFidelity(GOOD, T);
  ok('不带引述的普通提问判为 faithful', r.faithful, JSON.stringify(r.reasons));
}
{
  // 确实说了"最小单位"时，就不该被判成编造
  const T = '叶绿体是植物细胞里最小的产能单位，光反应就发生在这里。';
  const STU = '您说叶绿体是最小单位，那它为何不选在其他地方进行呢？';
  const r = f.checkFidelity(STU, T);
  ok('先生真说过的话不判编造', r.faithful, JSON.stringify(r.reasons));
}

console.log('\n【真实抓包 5】口头禅复读：实测 10 条探测全部以"诶，那要是…"开头');
{
  const CATCH = '诶，那要是…呢？';
  const used = ['诶，那要是 a 不是偶数呢？界限在哪？'];
  const s = '诶，那要是 a、b 不是互质呢？界限在哪儿？';
  const out = f.dedupeCatch(s, CATCH, used);
  ok('本场已用过该口头禅 ⇒ 摘掉', !out.startsWith('诶'), JSON.stringify(out));
  ok('摘掉后仍是一句完整问话', out.length >= 10 && /[？?]$/.test(out.trim()), JSON.stringify(out));
  ok('第一次用口头禅 ⇒ 保留', f.dedupeCatch(s, CATCH, []) === s);
}

console.log('\n【真实抓包 6】退化成"请先生讲讲"：实测「…怎么算？先生你讲讲。」');
{
  const s = '诶，那要是每个值乘以对应概率求和怎么算？先生你讲讲。';
  const out = f.stripBeggingTail(s);
  ok('摘掉了"先生你讲讲"', !/讲讲/.test(out), JSON.stringify(out));
  ok('前半句真探测保留下来', /怎么算/.test(out), JSON.stringify(out));
  ok('没有尾巴时不误伤', f.stripBeggingTail('那要是水不被拆开呢？氧气怎么出来的？').includes('氧气'));
}

console.log(`\n${fail === 0 ? '全部通过 ✅' : '有失败 ❌'}  （通过 ${pass} / 失败 ${fail}）`);
process.exit(fail === 0 ? 0 : 1);
