/**
 * 灵境 · 智能学伴 —— 技能库（众人共建，同一技能越教越完善）
 *
 * 和「分享口令」不同，这里不靠一对一传递，而是把所有传授者教同一个技能的技能卡汇聚起来：
 *   第 1 个人教 → 建条目 v1
 *   第 2、3、N 个人教 → 和技能库里的「主卡」逐条对比：
 *       重复的步骤/避坑并进去，新讲的步骤/避坑/例子补进来 → 主卡升级 v2、v3……
 *   学的人 → 学的是所有人合起来的最完善版本。
 *
 * 对比与合并默认用确定性规则（零依赖、零费用、可复现）。
 * 如果配置了 OpenAI 兼容的大模型（如本地 Ollama / 任意兼容网关），可启用大模型对比合并：
 *   LINGJING_LLM_BASE_URL=http://127.0.0.1:11434/v1
 *   LINGJING_LLM_MODEL=qwen2.5:7b
 *   LINGJING_LLM_API_KEY=（可空）
 * 大模型调用失败或没配置时，自动退回确定性对比，不影响使用。
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cardToLesson } from "./market.mjs";

const ROOT_DIR = fileURLToPath(new URL("..", import.meta.url));

export function libraryFile() {
  return process.env.LINGJING_LIBRARY_FILE || path.join(ROOT_DIR, "data", "library", "skills.json");
}

export function normTitle(t) {
  return String(t || "")
    .toLowerCase()
    .replace(/[\s，。！？、；：,.!?;:""''（）()【】\[\]《》<>—\-…·]/g, "");
}

function normStep(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[\s，。！？、；：,.!?;:""''（）()【】\[\]《》<>—\-…·]/g, "")
    .replace(/^(首先|然后|接着|最后|第一|第二|第三步?|先|再)/, "");
}

function bigrams(s) {
  const out = new Set();
  for (let i = 0; i < s.length - 1; i += 1) out.add(s.slice(i, i + 2));
  return out;
}

/** 两句话说的是不是同一件事：去标点后相同 / 一方包含另一方 / 二元组 Jaccard ≥ 0.5 */
export function similarText(a, b) {
  const na = normStep(a);
  const nb = normStep(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 4 && nb.length >= 4 && (na.includes(nb) || nb.includes(na))) return true;
  const A = bigrams(na);
  const B = bigrams(nb);
  if (A.size < 2 || B.size < 2) return false;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter += 1;
  const union = A.size + B.size - inter;
  return union > 0 && inter / union >= 0.5;
}

function dedupeMerge(existing, incoming) {
  const merged = [...existing];
  const added = [];
  for (const item of incoming || []) {
    const text = String(item || "").trim();
    if (text.length < 2) continue;
    if (merged.some((m) => similarText(m, text))) continue;
    merged.push(text);
    added.push(text);
  }
  return { merged, added };
}

export function emptyLibrary() {
  return { skills: {} };
}

export function loadLibrary(file = libraryFile()) {
  try {
    if (!fs.existsSync(file)) return emptyLibrary();
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object" || !raw.skills || typeof raw.skills !== "object") return emptyLibrary();
    return raw;
  } catch {
    return emptyLibrary();
  }
}

export function saveLibrary(lib, file = libraryFile()) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(lib, null, 2), "utf8");
  fs.renameSync(tmp, file);
}

/** 确定性对比：拿新教的卡和技能库里的主卡逐条比，产出合并后的主卡 + 这次新增了什么 */
export function compareContribution(entry, card) {
  const master = entry?.card || { oneLine: "", steps: [], pitfalls: [], example: "" };
  const masterSteps = master.steps || [];
  const masterPitfalls = master.pitfalls || [];
  const masterOne = master.oneLine || "";
  const masterExample = master.example || "";

  const steps = dedupeMerge(masterSteps, card.steps || []);
  const pitfalls = dedupeMerge(masterPitfalls, card.pitfalls || []);

  const inOne = (card.oneLine || "").trim();
  let oneLine = masterOne;
  let oneLineAdded = "";
  if (!masterOne && inOne) {
    oneLine = inOne;
    oneLineAdded = inOne;
  } else if (inOne && inOne.length > masterOne.length + 4 && !similarText(inOne, masterOne)) {
    oneLine = inOne; // 新的一句话更具体，采用更完整的那句
    oneLineAdded = inOne;
  }

  const inExample = (card.example || "").trim();
  let example = masterExample;
  let exampleAdded = "";
  if (!masterExample && inExample) {
    example = inExample;
    exampleAdded = inExample;
  } else if (inExample && inExample.length > masterExample.length + 6 && !similarText(inExample, masterExample)) {
    example = inExample;
    exampleAdded = inExample;
  }

  const mergedCard = {
    oneLine,
    steps: steps.merged.slice(0, 10),
    pitfalls: pitfalls.merged.slice(0, 8),
    example,
  };
  const changed =
    oneLine !== masterOne ||
    example !== masterExample ||
    steps.added.length > 0 ||
    pitfalls.added.length > 0;

  return {
    card: mergedCard,
    changed,
    added: {
      oneLine: oneLineAdded ? [oneLineAdded] : [],
      steps: steps.added,
      pitfalls: pitfalls.added,
      example: exampleAdded ? [exampleAdded] : [],
    },
  };
}

function describeAdded(added) {
  const parts = [];
  if (added.oneLine?.length) parts.push("一句话");
  if (added.steps?.length) parts.push(`步骤 ${added.steps.length} 条`);
  if (added.pitfalls?.length) parts.push(`避坑 ${added.pitfalls.length} 条`);
  if (added.example?.length) parts.push("例子");
  return parts.join("、");
}

/** 纯函数：把一次传授合并进技能库对象（方便测试；文件读写在 contributeToLibrary） */
export function mergeEntry(lib, { title, card, author = "匿名同学", at = new Date().toISOString(), mergedBy = "rules", llmNote = "" }) {
  const key = normTitle(title) || `skill-${Date.now()}`;
  const displayTitle = String(title || "").trim().slice(0, 40) || "未命名技能";
  const prev = lib.skills[key];
  const cleanCard = {
    oneLine: String(card.oneLine || "").trim(),
    steps: (card.steps || []).map((s) => String(s).trim()).filter(Boolean),
    pitfalls: (card.pitfalls || []).map((s) => String(s).trim()).filter(Boolean),
    example: String(card.example || "").trim(),
  };

  if (!prev) {
    const entry = {
      key,
      title: displayTitle,
      version: 1,
      contributors: [author],
      contributions: 1,
      createdAt: at,
      updatedAt: at,
      card: cleanCard,
      history: [
        {
          version: 1,
          at,
          by: author,
          kind: "create",
          mergedBy,
          added: {
            oneLine: cleanCard.oneLine ? [cleanCard.oneLine] : [],
            steps: cleanCard.steps,
            pitfalls: cleanCard.pitfalls,
            example: cleanCard.example ? [cleanCard.example] : [],
          },
          note: `${author} 创建了这个技能（第 1 版）`,
        },
      ],
    };
    lib.skills[key] = entry;
    return { entry, isNew: true, changed: true, added: entry.history[0].added, note: entry.history[0].note };
  }

  const diff = compareContribution(prev, cleanCard);
  if (!prev.contributors.includes(author)) prev.contributors.push(author);
  prev.contributions = (prev.contributions || 1) + 1;
  prev.updatedAt = at;

  if (!diff.changed) {
    const note = `${author} 也讲了一遍，技能库里已有这些内容，没有新增`;
    prev.history.push({
      version: prev.version,
      at,
      by: author,
      kind: "same",
      mergedBy,
      added: { oneLine: [], steps: [], pitfalls: [], example: [] },
      note,
    });
    return { entry: prev, isNew: false, changed: false, added: diff.added, note };
  }

  prev.version = (prev.version || 1) + 1;
  prev.card = diff.card;
  const what = describeAdded(diff.added) || "让表达更完整";
  const prefix = mergedBy === "llm" ? "大模型对比后，" : "";
  const note = `${prefix}${author} 补上了：${what}${llmNote ? `（${llmNote}）` : ""}`;
  prev.history.push({
    version: prev.version,
    at,
    by: author,
    kind: "merge",
    mergedBy,
    added: diff.added,
    note,
  });
  if (prev.history.length > 100) prev.history = prev.history.slice(-100);
  return { entry: prev, isNew: false, changed: true, added: diff.added, note };
}

/* ===== 可选：OpenAI 兼容大模型对比合并（未配置/失败时走确定性对比） ===== */

export function llmConfig() {
  const base = process.env.LINGJING_LLM_BASE_URL;
  const model = process.env.LINGJING_LLM_MODEL;
  if (!base || !model) return null;
  return { base: base.replace(/\/$/, ""), model, key: process.env.LINGJING_LLM_API_KEY || "" };
}

export async function llmMergeCard({ title, master, incoming, cfg, timeoutMs = 8000 }) {
  try {
    const system =
      "你是技能库的编辑。给你同一个技能的【主卡】和【新卡】，请对比并合并成一张更完善的技能卡：" +
      "重复的只留一条（保留更清楚的说法），新卡里主卡没有的步骤、避坑、例子要补进来，不要编造两张卡都没有的内容。" +
      "只输出 JSON：{\"oneLine\":\"一句话\",\"steps\":[\"...\"],\"pitfalls\":[\"...\"],\"example\":\"...\",\"note\":\"一句话说明这次补了什么\"}";
    const user = JSON.stringify({ title, master, incoming });
    const res = await fetch(`${cfg.base}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(cfg.key ? { Authorization: `Bearer ${cfg.key}` } : {}) },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content || "";
    const m = text.match(/\{[\s\S]*\}/);
    const obj = JSON.parse(m ? m[0] : text);
    const arr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim().slice(0, 300)).slice(0, 10) : []);
    const card = {
      oneLine: String(obj.oneLine || "").trim().slice(0, 200),
      steps: arr(obj.steps),
      pitfalls: arr(obj.pitfalls),
      example: String(obj.example || "").trim().slice(0, 400),
    };
    if (!card.oneLine && card.steps.length === 0) return null;
    return { card, note: String(obj.note || "").trim().slice(0, 80) };
  } catch {
    return null;
  }
}

/** 把一次传授合并进技能库文件（有配置时先请大模型对比，失败自动退回确定性对比） */
export async function contributeToLibrary({ title, card, author = "匿名同学", at = new Date().toISOString(), useLLM = true }) {
  const lib = loadLibrary();
  const key = normTitle(title);
  const prev = lib.skills[key];
  let incoming = card;
  let mergedBy = "rules";
  let llmNote = "";
  const cfg = useLLM ? llmConfig() : null;
  if (prev && cfg) {
    const llm = await llmMergeCard({ title, master: prev.card, incoming: card, cfg });
    if (llm) {
      incoming = llm.card;
      mergedBy = "llm";
      llmNote = llm.note;
    }
  }
  const result = mergeEntry(lib, { title, card: incoming, author, at, mergedBy, llmNote });
  if (result.isNew || result.changed || result.entry.contributions > 1) saveLibrary(lib);
  return result;
}

/** 技能库列表（不含正文，给列表页用） */
export function libraryList(lib = loadLibrary()) {
  return Object.values(lib.skills || {})
    .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))
    .map((e) => ({
      key: e.key,
      title: e.title,
      version: e.version || 1,
      contributors: (e.contributors || []).length,
      contributions: e.contributions || 1,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
      stepCount: e.card?.steps?.length || 0,
      pitfallCount: e.card?.pitfalls?.length || 0,
      oneLine: e.card?.oneLine || "",
    }));
}

export function libraryEntry(key, lib = loadLibrary()) {
  return (lib.skills || {})[key] || null;
}

/** 技能库里每个主卡都是一节可学微课（id 固定为 card:lib:<key>，学完计入我的学习） */
export function libraryLessons(lib = loadLibrary()) {
  return Object.values(lib.skills || {}).map((e) =>
    cardToLesson({ id: "lib:" + e.key, title: e.title, card: e.card }),
  );
}