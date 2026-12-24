/**
 * 灵境 · 智能学伴 —— 本机学习记忆（Local-first Learner Memory）
 *
 * 目标：让学伴"记得这个学习者"——教练点拨、追问时能参考他过去的复述与传授，
 * 但所有记忆只落在本机 data/memory/<学习者>.sqlite，不上传、不跨学习者共享。
 *
 * 技术组合（零第三方依赖）：
 *   1) SQLite FTS5：BM25 关键词检索（Node 22.5+ 内置 node:sqlite；不可用时退化 JSON 文件）
 *   2) 本地字符 n-gram 哈希向量：中文字符 bigram/trigram 特征哈希到定长向量，余弦相似度
 *   3) RRF（Reciprocal Rank Fusion）融合两路排名：1/(60+rank_lex) + 1/(60+rank_vec)
 *
 * 说明：这里的向量是确定性的字符 n-gram 向量（不调用外部 embedding API），
 * 对中文术语、课程标题、同义改写有召回价值；它不等同于神经网络语义向量，胜在零费用、离线、可复现。
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { sanitizeLearnerId } from "./store.mjs";

const ROOT_DIR = fileURLToPath(new URL("..", import.meta.url));
const VEC_DIM = 160;
const MAX_EVENTS_PER_LEARNER = 500;

let sqliteTried = false;
let sqliteCtor = null;

async function loadSqlite() {
  if (!sqliteTried) {
    sqliteTried = true;
    try {
      const mod = await import("node:sqlite");
      sqliteCtor = mod?.DatabaseSync || null;
    } catch {
      sqliteCtor = null;
    }
  }
  return sqliteCtor;
}

export function memoryDir() {
  return process.env.LINGJING_MEMORY_DIR || path.join(ROOT_DIR, "data", "memory");
}

export function memoryDbFile(learner) {
  return path.join(memoryDir(), `${sanitizeLearnerId(learner)}.sqlite`);
}

export function memoryJsonFile(learner) {
  return path.join(memoryDir(), `${sanitizeLearnerId(learner)}.json`);
}

export async function memoryBackendName() {
  return (await loadSqlite()) ? "sqlite-fts5" : "json-fallback";
}

/* ===== 文本处理：FTS 分词 + 本地字符 n-gram 向量 ===== */

function normalizeText(s) {
  return String(s ?? "").replace(/\s+/g, " ").trim();
}

function snippetOf(text, max = 160) {
  const t = normalizeText(text);
  return t.length > max ? t.slice(0, max) + "…" : t;
}

/** 中文取 bigram、英文数字取词；用于 FTS 索引与查询 */
export function tokenizeForFts(text) {
  const s = normalizeText(text).toLowerCase();
  const out = new Set();
  for (const m of s.match(/[a-z0-9_]{2,}/g) || []) out.add(m.slice(0, 40));
  for (const run of s.match(/[\u3400-\u9fff]+/g) || []) {
    if (run.length === 1) out.add(run);
    else {
      for (let i = 0; i < run.length - 1; i += 1) out.add(run.slice(i, i + 2));
    }
  }
  return [...out].slice(0, 240);
}

function fnv1a(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 确定性字符 n-gram 哈希向量（已 L2 归一化） */
export function textVector(text) {
  const s = normalizeText(text).toLowerCase();
  const vec = new Float32Array(VEC_DIM);
  const add = (feature, weight) => {
    const h = fnv1a(feature);
    const idx = h % VEC_DIM;
    const sign = h & 0x80000000 ? -1 : 1;
    vec[idx] += sign * weight;
  };
  for (const m of s.match(/[a-z0-9_]{2,}/g) || []) add(`w:${m}`, 1.2);
  for (const run of s.match(/[\u3400-\u9fff]+/g) || []) {
    if (run.length === 1) add(`u:${run}`, 1);
    for (let i = 0; i < run.length - 1; i += 1) add(`b:${run.slice(i, i + 2)}`, 1);
    for (let i = 0; i < run.length - 2; i += 1) add(`t:${run.slice(i, i + 3)}`, 0.7);
  }
  let norm = 0;
  for (let i = 0; i < VEC_DIM; i += 1) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < VEC_DIM; i += 1) vec[i] = Math.round((vec[i] / norm) * 1e5) / 1e5;
  return Array.from(vec);
}

function cosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i += 1) dot += a[i] * b[i];
  return dot;
}

function parseVec(raw) {
  if (Array.isArray(raw)) return raw;
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/* ===== 事件规范化 ===== */

function normalizeEvent(learner, event = {}) {
  const text = normalizeText(event.text).slice(0, 3000);
  const title = normalizeText(event.title).slice(0, 100) || "学习记录";
  const kind = normalizeText(event.kind).slice(0, 30) || "explain";
  const lessonId = normalizeText(event.lessonId).slice(0, 120);
  const at = event.at ? new Date(event.at).toISOString() : new Date().toISOString();
  const score = Number.isFinite(Number(event.score)) ? Number(event.score) : null;
  const meta = event.meta && typeof event.meta === "object" ? event.meta : {};
  const uid =
    normalizeText(event.uid).slice(0, 120) ||
    crypto
      .createHash("sha1")
      .update(`${kind}|${lessonId}|${title}|${text}|${at}`)
      .digest("hex")
      .slice(0, 20);
  return {
    learnerId: sanitizeLearnerId(learner),
    uid,
    at,
    kind,
    lessonId,
    title,
    text,
    snippet: snippetOf(text || title),
    score,
    meta,
    vec: textVector(`${title} ${text}`),
  };
}

/* ===== SQLite 后端 ===== */

function openSqliteDb(DatabaseSync, learner) {
  fs.mkdirSync(memoryDir(), { recursive: true });
  const db = new DatabaseSync(memoryDbFile(learner));
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uid TEXT NOT NULL UNIQUE,
      at TEXT NOT NULL,
      kind TEXT NOT NULL,
      lesson_id TEXT,
      title TEXT,
      text TEXT,
      snippet TEXT,
      score REAL,
      meta TEXT,
      vec TEXT
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS events_fts USING fts5(title, tokens, tokenize='unicode61');
  `);
  return db;
}

function rowToItem(row) {
  let meta = {};
  try {
    meta = row.meta ? JSON.parse(row.meta) : {};
  } catch {}
  return {
    id: Number(row.id),
    uid: row.uid,
    at: row.at,
    kind: row.kind,
    lessonId: row.lesson_id || "",
    title: row.title || "",
    text: row.text || "",
    snippet: row.snippet || snippetOf(row.text || row.title || ""),
    score: row.score === null || row.score === undefined ? null : Number(row.score),
    meta,
  };
}

async function indexSqlite(DatabaseSync, learner, ev) {
  const db = openSqliteDb(DatabaseSync, learner);
  try {
    const existing = db.prepare("SELECT id FROM events WHERE uid = ?").get(ev.uid);
    let id;
    if (existing) {
      id = Number(existing.id);
      db.prepare(
        "UPDATE events SET at=?, kind=?, lesson_id=?, title=?, text=?, snippet=?, score=?, meta=?, vec=? WHERE id=?",
      ).run(ev.at, ev.kind, ev.lessonId, ev.title, ev.text, ev.snippet, ev.score, JSON.stringify(ev.meta), JSON.stringify(ev.vec), id);
      db.prepare("DELETE FROM events_fts WHERE rowid = ?").run(id);
    } else {
      const r = db
        .prepare(
          "INSERT INTO events (uid, at, kind, lesson_id, title, text, snippet, score, meta, vec) VALUES (?,?,?,?,?,?,?,?,?,?)",
        )
        .run(ev.uid, ev.at, ev.kind, ev.lessonId, ev.title, ev.text, ev.snippet, ev.score, JSON.stringify(ev.meta), JSON.stringify(ev.vec));
      id = Number(r.lastInsertRowid);
    }
    const tokens = tokenizeForFts(`${ev.title} ${ev.text}`).join(" ");
    db.prepare("INSERT INTO events_fts (rowid, title, tokens) VALUES (?,?,?)").run(id, ev.title, tokens);
    // 只保留最近 N 条，避免本机文件无限增长
    db.prepare(
      "DELETE FROM events WHERE id NOT IN (SELECT id FROM events ORDER BY id DESC LIMIT ?)",
    ).run(MAX_EVENTS_PER_LEARNER);
    db.exec("DELETE FROM events_fts WHERE rowid NOT IN (SELECT id FROM events)");
    return { id, uid: ev.uid };
  } finally {
    db.close();
  }
}

async function searchSqlite(DatabaseSync, learner, query, limit) {
  const qTokens = tokenizeForFts(query).slice(0, 24);
  const qVec = textVector(query);
  const db = openSqliteDb(DatabaseSync, learner);
  try {
    let ftsRows = [];
    if (qTokens.length) {
      const fq = qTokens
        .slice(0, 16)
        .map((t) => `"${t.replace(/"/g, '""')}"`)
        .join(" OR ");
      try {
        ftsRows = db
          .prepare("SELECT rowid AS id, bm25(events_fts) AS rank FROM events_fts WHERE events_fts MATCH ? ORDER BY rank LIMIT 60")
          .all(fq);
      } catch {
        ftsRows = [];
      }
    }
    const lexRank = new Map();
    ftsRows.forEach((r, i) => lexRank.set(Number(r.id), i + 1));

    const recentRows = db.prepare("SELECT * FROM events ORDER BY id DESC LIMIT 400").all();
    const byId = new Map(recentRows.map((r) => [Number(r.id), r]));
    const missingIds = [...lexRank.keys()].filter((id) => !byId.has(id));
    if (missingIds.length) {
      const placeholders = missingIds.map(() => "?").join(",");
      const extra = db.prepare(`SELECT * FROM events WHERE id IN (${placeholders})`).all(...missingIds);
      for (const r of extra) byId.set(Number(r.id), r);
    }

    const vecScores = [];
    for (const [id, row] of byId) {
      const sim = cosine(qVec, parseVec(row.vec));
      if (sim > 0.02) vecScores.push([id, sim]);
    }
    vecScores.sort((a, b) => b[1] - a[1]);
    const vecRank = new Map(vecScores.slice(0, 80).map(([id], i) => [id, i + 1]));

    const ids = new Set([...lexRank.keys(), ...vecRank.keys()]);
    const fused = [];
    for (const id of ids) {
      const lr = lexRank.get(id);
      const vr = vecRank.get(id);
      const rrf = (lr ? 1 / (60 + lr) : 0) + (vr ? 1 / (60 + vr) : 0);
      fused.push({ id, rrf, lr, vr });
    }
    fused.sort((a, b) => b.rrf - a.rrf || b.id - a.id);
    return fused.slice(0, limit).map(({ id, rrf, lr, vr }) => {
      const row = byId.get(id);
      if (!row) return null;
      return { ...rowToItem(row), score: Math.round(rrf * 1e5) / 1e5, match: { lexical: Boolean(lr), vector: Boolean(vr) } };
    }).filter(Boolean);
  } finally {
    db.close();
  }
}

async function recentSqlite(DatabaseSync, learner, limit) {
  const db = openSqliteDb(DatabaseSync, learner);
  try {
    return db.prepare("SELECT * FROM events ORDER BY at DESC, id DESC LIMIT ?").all(limit).map(rowToItem);
  } finally {
    db.close();
  }
}

async function statsSqlite(DatabaseSync, learner) {
  const db = openSqliteDb(DatabaseSync, learner);
  try {
    const r = db.prepare("SELECT COUNT(*) AS c, MAX(at) AS latest FROM events").get();
    return { count: Number(r?.c || 0), latestAt: r?.latest || null };
  } finally {
    db.close();
  }
}

/* ===== JSON 降级后端（Node < 22.5 或环境没有 node:sqlite 时） ===== */

function readJsonEvents(learner) {
  const file = memoryJsonFile(learner);
  if (!fs.existsSync(file)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(raw?.events) ? raw.events : [];
  } catch {
    return [];
  }
}

function writeJsonEvents(learner, events) {
  fs.mkdirSync(memoryDir(), { recursive: true });
  const file = memoryJsonFile(learner);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, events: events.slice(-MAX_EVENTS_PER_LEARNER) }, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, file);
}

function publicJsonItem(e) {
  const { vec, learnerId, ...rest } = e || {};
  return { ...rest, id: rest.uid };
}

function indexJson(learner, ev) {
  const events = readJsonEvents(learner);
  const idx = events.findIndex((e) => e.uid === ev.uid);
  if (idx >= 0) events[idx] = ev;
  else events.push(ev);
  writeJsonEvents(learner, events);
  return { id: ev.uid, uid: ev.uid };
}

function searchJson(learner, query, limit) {
  const qTokens = tokenizeForFts(query).slice(0, 24);
  const qSet = new Set(qTokens);
  const qVec = textVector(query);
  const events = readJsonEvents(learner);
  const lex = events
    .map((e) => {
      const toks = new Set(tokenizeForFts(`${e.title} ${e.text}`));
      let hit = 0;
      for (const t of qSet) if (toks.has(t)) hit += 1;
      return { e, hit };
    })
    .filter((x) => x.hit > 0)
    .sort((a, b) => b.hit - a.hit || String(b.e.at).localeCompare(String(a.e.at)));
  const lexRank = new Map(lex.slice(0, 60).map((x, i) => [x.e.uid, i + 1]));
  const vec = events
    .map((e) => ({ e, sim: cosine(qVec, parseVec(e.vec)) }))
    .filter((x) => x.sim > 0.02)
    .sort((a, b) => b.sim - a.sim);
  const vecRank = new Map(vec.slice(0, 80).map((x, i) => [x.e.uid, i + 1]));
  const byUid = new Map(events.map((e) => [e.uid, e]));
  const ids = new Set([...lexRank.keys(), ...vecRank.keys()]);
  const fused = [];
  for (const uid of ids) {
    const lr = lexRank.get(uid);
    const vr = vecRank.get(uid);
    fused.push({ uid, rrf: (lr ? 1 / (60 + lr) : 0) + (vr ? 1 / (60 + vr) : 0), lr, vr });
  }
  fused.sort((a, b) => b.rrf - a.rrf);
  return fused.slice(0, limit).map(({ uid, rrf, lr, vr }) => ({
    ...publicJsonItem(byUid.get(uid)),
    score: Math.round(rrf * 1e5) / 1e5,
    match: { lexical: Boolean(lr), vector: Boolean(vr) },
  }));
}

/* ===== 对外 API ===== */

export async function indexMemoryEvent(learner, event) {
  const ev = normalizeEvent(learner, event);
  const DatabaseSync = await loadSqlite();
  if (!DatabaseSync) return indexJson(learner, ev);
  return indexSqlite(DatabaseSync, learner, ev);
}

export async function searchMemory(learner, query, { limit = 5 } = {}) {
  const q = normalizeText(query);
  const lim = Math.max(1, Math.min(20, Number(limit) || 5));
  if (!q) return recentMemory(learner, lim);
  const DatabaseSync = await loadSqlite();
  if (!DatabaseSync) return searchJson(learner, q, lim);
  return searchSqlite(DatabaseSync, learner, q, lim);
}

export async function recentMemory(learner, limit = 20) {
  const lim = Math.max(1, Math.min(100, Number(limit) || 20));
  const DatabaseSync = await loadSqlite();
  if (!DatabaseSync) return readJsonEvents(learner).slice().sort((a, b) => String(b.at || "").localeCompare(String(a.at || ""))).slice(0, lim).map(publicJsonItem);
  return recentSqlite(DatabaseSync, learner, lim);
}

export async function memoryStats(learner) {
  const DatabaseSync = await loadSqlite();
  if (!DatabaseSync) {
    const events = readJsonEvents(learner);
    const latest = events.reduce((m, e) => (String(e.at || "") > String(m || "") ? e.at : m), null);
    return { count: events.length, latestAt: latest || null };
  }
  return statsSqlite(DatabaseSync, learner);
}

export async function clearLearnerMemory(learner) {
  let removed = false;
  const dbFile = memoryDbFile(learner);
  const jsonFile = memoryJsonFile(learner);
  for (const file of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`, jsonFile, `${jsonFile}.tmp`]) {
    try {
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
        removed = true;
      }
    } catch {}
  }
  return removed;
}

function cardText(card) {
  const c = card && typeof card === "object" ? card : {};
  return [
    c.oneLine || "",
    ...(Array.isArray(c.steps) ? c.steps : []),
    ...(Array.isArray(c.pitfalls) ? c.pitfalls : []),
    c.example || "",
    c.rawText || "",
  ]
    .filter(Boolean)
    .join("；")
    .slice(0, 3000);
}

/**
 * 把已有学习档案（复述历史、传授记录、导入技能卡）同步进记忆库。
 * 幂等：uid 固定的记录重复同步只会更新同一条。
 */
export async function syncMemoryFromState(learner, state, titleMap = new Map()) {
  if (!state || typeof state !== "object") return { indexed: 0 };
  let indexed = 0;
  const push = async (event) => {
    try {
      await indexMemoryEvent(learner, event);
      indexed += 1;
    } catch {}
  };

  for (const t of (state.taught || []).slice(-120)) {
    await push({
      uid: `taught:${t.id}`,
      kind: "teach",
      lessonId: `teach:${t.title || ""}`,
      title: t.title || "我传授的技能",
      text: `${t.text || ""} ${cardText(t.card)}`.trim(),
      score: t.completeness,
      at: t.at,
    });
  }
  for (const r of (state.imported || []).slice(-120)) {
    await push({
      uid: `import:${r.id}`,
      kind: "import",
      lessonId: `card:${r.title || ""}`,
      title: r.title || "导入的技能卡",
      text: cardText(r.card),
      score: r.completeness,
      at: r.at,
    });
  }
  for (const h of (state.history || []).slice(-120)) {
    if (h.kind === "teach" || String(h.lessonId || "").startsWith("teach:")) continue;
    const title = titleMap.get(h.lessonId) || h.lessonId || "学习记录";
    await push({
      uid: `hist:${h.at}:${h.lessonId}`,
      kind: "explain",
      lessonId: h.lessonId || "",
      title,
      text: `复述《${title}》，得分 ${Math.round((Number(h.score) || 0) * 100)}%。`,
      score: h.score,
      at: h.at,
      meta: { grade: h.grade, confidence: h.confidence },
    });
  }
  return { indexed };
}

/** 给大模型提示词用的精简记忆（不暴露内部字段） */
export function memoryForPrompt(items) {
  return (Array.isArray(items) ? items : []).slice(0, 5).map((m) => ({
    at: m.at,
    kind: m.kind,
    title: m.title,
    snippet: m.snippet || snippetOf(m.text || "", 140),
  }));
}