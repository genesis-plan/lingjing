/**
 * 灵境 · 智能学伴 —— 技能广场（人传人微课）
 *
 * 别人没有、大厂也做不到的一点：
 *   你讲给学伴听留下的一张技能卡，可以直接变成别人能学的微课；
 *   不用服务器、不用账号——一张「技能卡口令」(LJ1-...) 发给朋友，他粘贴就能学，学完还能被你追问。
 *
 * 本模块只做三件事（全部确定性规则，不调大模型）：
 *   1. cardToLesson(record)  把技能卡转成一节可学、可复述、可评分的微课
 *   2. encodeShareCode / decodeShareCode  技能卡口令的编码与校验
 *   3. extractKeywords  从原话里切出关键词，用于复述评分（不编造内容）
 */

const PUNCT = /[\s，。！？、；：,.!?;:""''（）()【】\[\]《》<>—\-…·]/g;
const STOP_CHARS = new Set(
  "的了把将就是也还再要会能别不没很最更被让给对为以及等个这那其之与并且但所以如若则即可应需得着过首先然后接着最后之后之前注意千万比如例如适合因为如果什么是做在里上下中".split(""),
);

/** 从一句话里切出 2 字关键词（去掉虚词/连接词开头的二元组），最多 max 个 */
export function extractKeywords(text, max = 16) {
  const cleaned = String(text || "").replace(PUNCT, " ");
  const out = [];
  for (const chunk of cleaned.split(" ")) {
    const cjk = chunk.replace(/[^\u4e00-\u9fff0-9A-Za-z]/g, "");
    if (cjk.length < 2) continue;
    for (let i = 0; i < cjk.length - 1 && out.length < max; i += 1) {
      const bg = cjk.slice(i, i + 2);
      if (STOP_CHARS.has(bg[0]) || STOP_CHARS.has(bg[1])) continue;
      if (/^\d+$/.test(bg)) continue;
      if (!out.includes(bg)) out.push(bg);
    }
  }
  return out.length ? out : [String(text || "").slice(0, 6)];
}

/** 把一条传授记录（state.taught / state.imported 里的元素）转成一节可学的微课 */
export function cardToLesson(record) {
  const card = record.card || {};
  const steps = (card.steps || []).filter(Boolean).slice(0, 6);
  const pitfalls = (card.pitfalls || []).filter(Boolean).slice(0, 4);
  const oneLine = card.oneLine || "";
  const example = card.example || "";

  const keyPoints = [];
  if (oneLine) {
    keyPoints.push({ id: "what", text: oneLine, hint: "先用一句话说清它是什么", keywords: extractKeywords(oneLine) });
  }
  steps.slice(0, 5).forEach((s, i) => {
    keyPoints.push({ id: `step-${i + 1}`, text: s, hint: "这一步别漏", keywords: extractKeywords(s) });
  });
  pitfalls.slice(0, 2).forEach((s, i) => {
    keyPoints.push({ id: `pit-${i + 1}`, text: s, hint: "提醒一下容易错的地方", keywords: extractKeywords(s) });
  });
  if (example) {
    keyPoints.push({ id: "example", text: example, hint: "举一个具体例子", keywords: extractKeywords(example) });
  }

  const teach = [];
  if (oneLine) teach.push({ h: "一句话", p: oneLine });
  if (steps.length) teach.push({ h: "关键步骤", p: steps.map((s, i) => `${i + 1}. ${s}`).join("\n") });
  if (pitfalls.length) teach.push({ h: "避坑提醒", p: pitfalls.join("\n") });
  if (example) teach.push({ h: "场景 / 例子", p: example });

  return {
    id: "card:" + record.id,
    day: 0,
    minutes: 2,
    title: record.title,
    hook: oneLine || "一张人传授的技能卡",
    goal: "能用自己的话把这张技能卡讲给学伴听",
    teach,
    practice: "合上讲义，试着把这张卡讲给一个完全没基础的新手听。",
    keyPoints,
    misconceptions: [],
    probes: [
      `把「${record.title}」讲给一个完全没基础的新手，第一步你会先说什么？`,
      `做「${record.title}」最容易错的地方是什么？`,
      `能举一个你自己用「${record.title}」的例子吗？`,
    ],
  };
}

/** 传授记录 → 技能卡口令（LJ1- 开头，可复制发给朋友） */
export function encodeShareCode(record) {
  const payload = {
    v: 1,
    t: record.title,
    c: {
      oneLine: record.card?.oneLine || "",
      steps: record.card?.steps || [],
      pitfalls: record.card?.pitfalls || [],
      example: record.card?.example || "",
    },
  };
  return "LJ1-" + Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

/** 技能卡口令 → 安全的卡片对象（校验格式，不信任外部输入） */
export function decodeShareCode(code) {
  const raw = String(code || "").trim().replace(/\s+/g, "");
  const m = raw.match(/^LJ1-([A-Za-z0-9_-]+)$/);
  if (!m) throw new Error("口令格式不对：应该是一段以 LJ1- 开头的文字");
  let obj;
  try {
    obj = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8"));
  } catch {
    throw new Error("这段口令损坏了，请让对方重新复制");
  }
  if (!obj || obj.v !== 1 || typeof obj.t !== "string" || !obj.c || typeof obj.c !== "object") {
    throw new Error("这段口令损坏了，请让对方重新复制");
  }
  const title = obj.t.trim().slice(0, 40);
  if (title.length < 2) throw new Error("口令里的技能名不对");
  const strArr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()).slice(0, 12).map((x) => x.slice(0, 300)) : []);
  const card = {
    oneLine: String(obj.c.oneLine || "").slice(0, 200),
    steps: strArr(obj.c.steps),
    pitfalls: strArr(obj.c.pitfalls),
    example: String(obj.c.example || "").slice(0, 400),
  };
  if (!card.oneLine && card.steps.length === 0 && card.pitfalls.length === 0 && !card.example) {
    throw new Error("这张技能卡是空的");
  }
  const dims = [card.oneLine, card.steps.length >= 2 ? "steps" : "", card.pitfalls.length ? "pitfalls" : "", card.example].filter(Boolean).length;
  return { title, card, completeness: Math.round((dims / 4) * 100) / 100 };
}

/** 汇总当前学习者的技能广场：自己传授的 + 导入的别人技能卡 */
export function marketCards(state) {
  const mine = (state.taught || []).map((t) => ({
    id: t.id,
    title: t.title,
    author: t.author || "我",
    mine: true,
    at: t.at,
    completeness: t.completeness ?? 0,
    stepCount: t.card?.steps?.length || 0,
    card: t.card || {},
  }));
  const imported = (state.imported || []).map((t) => ({
    id: t.id,
    title: t.title,
    author: t.author || "朋友",
    mine: false,
    at: t.at,
    completeness: t.completeness ?? 0,
    stepCount: t.card?.steps?.length || 0,
    card: t.card || {},
  }));
  return [...imported.slice().reverse(), ...mine.slice().reverse()];
}

/** 当前学习者的全部可学课程：内置 7 课 + 技能广场的技能卡（用于总报告与手动学卡） */
export function marketLessons(state) {
  const all = [...(state.taught || []), ...(state.imported || [])];
  return all.map((r) => cardToLesson(r));
}