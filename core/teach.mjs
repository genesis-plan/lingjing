/**
 * 灵境 · 智能学伴 —— 「传授你的技能」评估器（确定性规则，不依赖大模型）
 * 用户把自己会的技能讲给学伴听 → 学伴检查 5 个维度 → 追问缺口 → 生成一张可保存/可转述的技能卡。
 * 对应旧灵境「人给 AI 上课」的原始精神，接口化后与「学习技能」并列成两个入口。
 */

const DIMENSIONS = [
  {
    id: "what",
    label: "是什么",
    question: "用一句话说清：这门技能到底是什么？",
    patterns: [/就是/, /是指/, /叫做/, /是一种/, /说白了/, /简单说/, /意思就是/, /本质/, /定义/, /指的是/],
  },
  {
    id: "steps",
    label: "怎么做",
    question: "按顺序说：第一步做什么，然后呢，最后呢？",
    patterns: [/首先|先/, /然后|接着|再/, /最后|第二步|第三步|之后/],
    need: 2,
  },
  {
    id: "pitfalls",
    label: "容易错的地方",
    question: "新手最容易在哪儿出错？怎么躲开？",
    patterns: [/注意/, /别/, /不要/, /不能/, /容易错|容易出|容易翻车|误区/, /坑/, /小心/, /千万/, /切记/],
  },
  {
    id: "why",
    label: "为什么",
    question: "为什么要这么做？背后的道理是什么？",
    patterns: [/因为/, /为什么/, /原理/, /原因/, /好处/, /是为了/, /否则/, /要不然/],
  },
  {
    id: "example",
    label: "举个例子 / 适合谁",
    question: "能举个真实的例子吗？或者说什么场景下最适合用？",
    patterns: [/比如|例如|比方/, /举个例子/, /适合/, /场景/, /上次|有一次|我当时|之前|记得/, /就像/],
  },
];

function splitSentences(text) {
  return String(text)
    .split(/(?<=[。！？!?；;\n])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);
}

function clip(s, n) {
  const str = String(s).trim();
  return str.length > n ? str.slice(0, n) + "…" : str;
}

function countMatches(text, patterns) {
  let n = 0;
  for (const p of patterns) {
    if (p.test(text)) n += 1;
  }
  return n;
}

const GRADE_LABELS = {
  5: "一张完整的技能卡",
  4: "很扎实的技能卡",
  3: "基本成型，还能再补一块",
  2: "有雏形了，再讲一遍更清楚",
  1: "刚开了个头，接着讲",
  0: "刚开了个头，接着讲",
};

/**
 * 评估一次「传授技能」的讲解，返回追问与技能卡。
 * @param {{title:string, text:string}} input
 */
export function evaluateTeach({ title, text }) {
  const cleanTitle = String(title || "").trim().slice(0, 40) || "我的技能";
  const body = String(text || "").trim();
  const sentences = splitSentences(body);

  const covered = [];
  const missing = [];
  for (const d of DIMENSIONS) {
    const hits = countMatches(body, d.patterns);
    const ok = hits >= (d.need || 1);
    (ok ? covered : missing).push(d);
  }
  const completeness = Number((covered.length / DIMENSIONS.length).toFixed(2));
  const gradeLabel = GRADE_LABELS[covered.length] || GRADE_LABELS[0];

  // 追问：先问缺口（最多 3 个），不够 3 个用通用深挖问题补齐
  const probes = missing.slice(0, 3).map((d) => d.question);
  const deepeners = [
    `如果要把「${cleanTitle}」教给一个完全没基础的新手，你会先让他做什么？`,
    `做「${cleanTitle}」的时候，有没有哪种情况其实不适合用你的方法？`,
    `回想一次你做得最顺手的「${cleanTitle}」，当时你按什么顺序做的？`,
  ];
  for (const q of deepeners) {
    if (probes.length >= 3) break;
    probes.push(q);
  }

  // 技能卡字段：全部从用户原话里摘，不编造
  const seqRe = /首先|先|第一|然后|接着|再|最后|之后|第二步|第三步/;
  const pitRe = /注意|别|不要|不能|容易错|容易出|容易翻车|容易坏|坑|小心|千万|切记|误区/;
  const exRe = /比如|例如|适合|场景|上次|有一次|我当时|就像/;
  const stripLead = (s) => String(s || "").trim().replace(/^(还有|另外|注意|记住|对了)[，,：:\s]*/u, "").trim();

  // 定义句（是什么）只进「一句话」，不重复算成步骤；举例子的话只进「例子」
  const defSentence = sentences.find((s) => DIMENSIONS[0].patterns.some((p) => p.test(s))) || "";
  const exampleSentence = sentences.find((s) => s !== defSentence && exRe.test(s)) || "";
  const bodySentences = sentences.filter((s) => s !== defSentence && s !== exampleSentence);
  // 整句都是提醒（每一小句都在提醒、且没有步骤词）→ 只当避坑，不再混进步骤；夹在步骤里的提醒只摘提醒小句
  const splitClauses = (s) => String(s || "").split(/[，,；;]/).map(stripLead).filter((c) => c.length >= 2);
  const isWarningOnly = (s) => {
    if (!pitRe.test(s) || seqRe.test(s)) return false;
    const cls = splitClauses(s);
    return cls.length > 0 && cls.every((c) => pitRe.test(c) || c.length < 3);
  };
  const stepCandidates = bodySentences.filter((s) => !isWarningOnly(s));
  if (stepCandidates.length === 0 && bodySentences.length > 0) stepCandidates.push(bodySentences[0]); // 只有一句话时至少留一条步骤
  const seqSteps = stepCandidates.filter((s) => seqRe.test(s));
  const steps = (seqSteps.length >= 2 ? seqSteps : stepCandidates).slice(0, 6).map((s) => clip(stripLead(s), 90));

  // 避坑：整句提醒直接用；步骤句里夹着的提醒，只摘出那个提醒小句，避免和步骤整句重复
  const pitfalls = [];
  const pushPit = (c) => {
    const t = clip(stripLead(c), 90);
    if (t.length >= 3 && !pitfalls.includes(t)) pitfalls.push(t);
  };
  for (const s of sentences) {
    if (s === defSentence || !pitRe.test(s)) continue;
    if (isWarningOnly(s)) {
      pushPit(s);
      continue;
    }
    const clauses = splitClauses(s).filter((c) => pitRe.test(c));
    if (clauses.length) clauses.forEach(pushPit);
  }
  const pitfallList = pitfalls.slice(0, 4);
  const example = exampleSentence;
  const oneLine = clip(defSentence || sentences[0] || body, 60);

  const summary =
    missing.length === 0
      ? "五个维度都讲到了，这张技能卡已经可以拿给新手看。"
      : `还差 ${missing.length} 个维度没讲到（${missing.map((m) => m.label).join("、")}），按学伴的问题补几句，技能卡会更完整。`;

  return {
    title: cleanTitle,
    at: new Date().toISOString(),
    completeness,
    gradeLabel,
    covered: covered.map((d) => ({ id: d.id, label: d.label })),
    missing: missing.map((d) => ({ id: d.id, label: d.label, question: d.question })),
    probes,
    summary,
    card: {
      oneLine,
      steps,
      pitfalls: pitfallList,
      example,
      rawText: body,
    },
  };
}

export { DIMENSIONS as TEACH_DIMENSIONS };