'use strict';
// 探测保真 probe-fidelity：镜子**引用先生原话**时，不许改写、不许替先生编造。
//
// 为什么需要它（2026-10-22 真机模拟 5 课题 × 4 轮实测，抓到的原话，不是推理）：
//   ① 幻觉引述：勾股定理课题，镜子说"你说等价是极限比值" —— 先生的原话里**根本没有**
//      "极限比值"（那是 order 类探测的行话，被模型当成先生的话复述了）。
//      光合作用课题，镜子说"叶绿体不是最小单位" —— 先生只说"发生在叶绿体里"，"最小单位"是编的。
//   ② 改写原话：同一课题，镜子把先生说的"面积是 a 的平方加 2ab 加 b 的平方"复述成
//      "面积是a的平方加2ab加b" —— **b 的平方被吃掉了**（数学上是不同的式子）。
//   ③ 半句残留：光合作用课题，镜子的话以"…见不到阳光，"结尾（悬空逗号），因为按字数硬裁。
//
// 三条硬约束：
//   F1 不许编造术语 —— 引述里出现先生从未用过的技术术语 ⇒ 不忠实。
//   F2 不许丢指数   —— 引述以 a / 2ab 之类收尾，而先生原话里它是 a² / 2ab²（的平方/的立方）⇒ 改写。
//   F3 裁剪留整句   —— 按长度裁时裁在标点边界，不留悬空逗号/半句。
//
// 纯函数、无副作用、无网络、无模型调用 → 可回归测试（tools/test-probe-fidelity.mjs）。
// 判据宁可漏报不可误报：宁可放过一句可疑的，也不能把忠实的话判成编造（那是冤枉镜子）。

// 归一化：去掉所有空白与标点，只留可比较的实体（中日韩文字、拉丁字母、数字）。
function norm(s) {
  return String(s || '').replace(/[\s\u3000]+/g, '')
    .replace(/[，。、；：？！“”‘’（）《》【】…—·,.;:?!"'()\[\]<>~\-_/\\|`@#$%^&*+=]/g, '');
}

// 引述引导语之后的引述内容。镜子常写"先生，您说…"、"你说…"、"您刚说的那句…"。
// 只取引导语之后、到**句末标点**为止的一段（逗号不算句末）—— 那才是"被引用的原话"。
const ATTR_RE = /(?:你|您|先生|老师)(?:说|讲|提到|说过|刚说|刚才说|原话|的话|讲的)[：:「『“"]?([^」』”"]{2,90}?)(?=[。？！?!；;]|$)/g;
function attributionSpans(say) {
  const out = [];
  const s = String(say || '');
  let m;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(s)) !== null) {
    const body = String(m[1] || '').trim();
    if (body) out.push(body);
  }
  return out;
}

// —— 技术术语表（多字短语，逐条匹配，不用暴力 n-gram）——
// 之所以用固定短语表而不是自动切词：自动切词在中文上会把"最小单位"切出"是最""小单"这种垃圾
// （回归测试已抓到），宁可漏报不可误报。
// 「接地」判定：先生原话里出现该短语，或出现它的**末两字**（"最小单位" vs "最小的产能单位"）→ 算接地。
const STRONG_TERMS = [
  '最小单位', '最大单位', '最小值', '最大值', '唯一性', '等价', '极限', '阶', '平方', '立方',
  '收敛', '导数', '余弦', '正弦', '极值', '积分', '微积分', '级数', '公理', '定理', '证明',
  '切线', '增量', '概率', '反例', '函数', '方程', '变量', '常数', '无理数', '有理数', '互质',
  '叶绿体', '光反应', '碳固定', '光合作用', '斜边', '直角', '正方形', '三角形', '期望', '独立性',
];
// 强断言标记：学生拿这些词对先生的概念做定性（最小/最大/唯一/等价/极限……）。
const STRONG_MARKERS = ['最小', '最大', '唯一', '等价', '极限', '阶', '收敛', '极值', '平方', '立方'];
// 否定/改写连接词：出现它就是在改写先生的概念 ⇒ 假前提高发区。
const NEG_RE = /(不是|并非|并不是|而不|而非|不等于|不叫|没有|没|不为)/;

function grounded(term, teacherNorm) {
  if (teacherNorm.includes(term)) return true;
  const tail = term.slice(-2);                 // "最小单位" 的 "单位"
  if (tail.length === 2 && teacherNorm.includes(tail)) return true;
  return false;
}

// F1：引述里有没有先生从未说过的技术术语。
function fabricatedTerms(say, teacherText) {
  const t = norm(teacherText);
  const bad = new Set();
  for (const span of attributionSpans(say)) {
    for (const w of STRONG_TERMS) {
      if (span.includes(w) && !grounded(w, t)) bad.add(w);
    }
  }
  return [...bad];
}

// F1b：**假前提** —— 学生否定了/改写了先生的概念，且用来定性的强断言词先生压根没用过。
//   真实抓包：先生只说"这个过程发生在叶绿体里"，镜子却说"叶绿体不是最小单位"。
//   判定：同一句里既有「先生的概念词」（接地），又有「强断言词」（不接地），且带否定/改写连接词。
function falsePremises(say, teacherText) {
  const t = norm(teacherText);
  const out = [];
  const s = String(say || '');
  for (const m of s.matchAll(/([^，。！？；、]{2,14})/g)) {
    const seg = m[1];
    if (!NEG_RE.test(seg)) continue;
    for (const w of STRONG_MARKERS) {
      if (!seg.includes(w)) continue;
      if (grounded(w, t)) continue;              // 先生真用过这个说法 → 不是编造
      // 同一句里还提到先生的概念（接地），说明是在改写先生的东西
      const mentions = STRONG_TERMS.some((x) => seg.includes(x) && grounded(x, t));
      if (mentions) out.push({ segment: seg, claim: w });
    }
  }
  return out;
}

// F2：引述丢了"平方/立方"这类指数。
//   例：先生原话 "a 的平方加 2ab 加 b 的平方"；镜子说 "a的平方加2ab加b" ⇒ 尾巴 b 的指数没了。
function droppedExponents(say, teacherText) {
  const t = norm(teacherText);
  const bad = [];
  for (const span of attributionSpans(say)) {
    const tokens = String(span || '').match(/[A-Za-z][A-Za-z0-9_]{0,6}\d*/g) || [];
    for (const expr of tokens) {
      const re = new RegExp(norm(expr) + '(的平方|的立方|²|³)');
      if (!re.test(t)) continue;                 // 原话里它本来就没有指数 → 无从丢起
      if (re.test(norm(span))) continue;         // 镜子自己也写了指数 → 没问题
      bad.push({ quoted: expr, expected: '的平方/的立方' });
    }
  }
  return bad;
}

// F3：按长度裁剪，但不许裁出悬空标点或半句。
//   优先裁在句末标点（。？！）；没有就裁掉尾部悬空标点；再短就判不可用（交兜底语料）。
function clipAtBoundary(s, max) {
  const str = String(s || '');
  if (str.length <= max) return str;
  const head = str.slice(0, max);
  const m = head.match(/[。？！?!][”"」』]?$/);
  if (m) return head.slice(0, m.index + 1);
  const cut = head.replace(/[，,、；;：:（(【\[「『“"']+$/, '').trim();
  if (cut.length >= 12) return cut;
  return '';   // 太短 ⇒ 不可用，交由兜底语料接管
}

// —— 复读与退化清理（2026-10-22 真机模拟实测）——
// ④ 口头禅复读：实测 10 条探测**全部**以"诶，那要是…"开头（人设口头禅被逐字复读）。
//    镜子复读自己的口头禅，不是风格问题，是"这不是真人在说话"的证据。
//    规则：同一场课里，同一句口头禅只用一次；后头再出现就摘掉它。
// ⑤ 退化成"请先生讲讲"：实测原话「那要是每个值乘以对应概率求和怎么算？先生你讲讲。」
//    —— 前半句是真探测，后半句把探测变成了"请老师讲课"。摘掉后半句。
const CATCH_END_RE = /[，。、？！…？\s「」“”"']/g;
function stripPunct(s) { return String(s || '').replace(CATCH_END_RE, ''); }
// 从 say 开头摘掉一段（按"忽略标点"匹配），匹配不上就原样返回。
function stripPrefixPunct(say, prefixNorm) {
  const s = String(say || '');
  let need = String(prefixNorm || '');
  if (!need) return s;
  let k = 0;
  while (k < s.length && need.length) {
    const ch = s[k];
    if (!CATCH_END_RE.test(ch)) {
      if (ch !== need[0]) return s;   // 匹配不上 → 不动
      need = need.slice(1);
    }
    k++;
  }
  if (need.length) return s;
  return s.slice(k).replace(/^[，,、。\s]+/, '');
}
// ④ 口头禅去重：catch（人设口头禅）本场已用过 ⇒ 把本句开头这处摘掉。
//    usedTexts = 本场该学生已说过的原话数组。
function dedupeCatch(say, catchPhrase, usedTexts) {
  const s = String(say || '');
  const c = String(catchPhrase || '');
  if (!c) return s;
  // 口头禅的"可摘前缀"＝第一个省略号/问号/破折号之前的部分（"诶，那要是…呢？" → "诶，那要是"）
  const head = c.split(/[…？?——]/)[0];
  const norm = stripPunct(head);
  if (norm.length < 2) return s;
  if (stripPunct(s).indexOf(norm) !== 0) return s;      // 本句不是用口头禅开头的
  const already = (usedTexts || []).some((t) => stripPunct(t || '').indexOf(norm) === 0);
  if (!already) return s;                                // 第一次用，保留
  return stripPrefixPunct(s, norm);
}
// ⑤ 摘掉"请先生讲讲"式尾巴（把探测降级成"请老师讲课"的部分）。
const BEG_TAIL_RE = /(?:[，,、]\s*)?(?:请)?(?:先生|老师|你)(?:你)?(?:给我)?(?:讲讲|讲一下|说说|讲吧|展开讲讲|再讲一遍|解释一下|解释解释)\s*[？?。！!]?\s*$/;
function stripBeggingTail(say) {
  const s = String(say || '');
  const out = s.replace(BEG_TAIL_RE, '').trim();
  return out.length >= 8 ? out : s;
}

// 综合判定：镜子的这句话引用先生原话时是否忠实。
//   返回 { faithful, reasons: [...] } —— reasons 为空即忠实。
function checkFidelity(say, teacherText) {
  const reasons = [];
  const fab = fabricatedTerms(say, teacherText);
  if (fab.length) reasons.push({ kind: 'fabricated-term', detail: fab });
  const fp = falsePremises(say, teacherText);
  if (fp.length) reasons.push({ kind: 'false-premise', detail: fp });
  const drop = droppedExponents(say, teacherText);
  if (drop.length) reasons.push({ kind: 'dropped-exponent', detail: drop });
  return { faithful: reasons.length === 0, reasons };
}

module.exports = {
  norm, attributionSpans, fabricatedTerms, falsePremises, droppedExponents,
  clipAtBoundary, checkFidelity, grounded, STRONG_TERMS,
  stripPunct, stripPrefixPunct, dedupeCatch, stripBeggingTail,
};
