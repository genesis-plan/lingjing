/**
 * 灵境 · 智能学伴 —— 本地网页服务（零依赖，Node 20+）
 * 启动：node server.js   → http://127.0.0.1:8080
 * 学习档案保存在 data/learners/，不上传。
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadContent,
  publicLesson,
  pickNext,
  submitExplanation,
  overallReport,
} from "./core/engine.mjs";
import { loadState, saveState, deleteState, sanitizeLearnerId } from "./core/store.mjs";
import { evaluateTeach } from "./core/teach.mjs";
import {
  marketCards,
  cardToLesson,
  encodeShareCode,
  decodeShareCode,
} from "./core/market.mjs";
import {
  contributeToLibrary,
  libraryList,
  libraryEntry,
  libraryLessons,
  loadLibrary,
  saveLibrary,
} from "./core/library.mjs";
import {
  publicLlmStatus,
  saveLlmConfig,
  testLlmConnection,
  getLlmConfig,
  modelDisplayName,
  clearLlmUsage,
  getUsageSummary,
} from "./core/llm.mjs";
import { llmTeachProbes, llmCoachHint, llmQualityCheck } from "./core/agents.mjs";
import {
  indexMemoryEvent,
  searchMemory,
  recentMemory,
  memoryStats,
  clearLearnerMemory,
  syncMemoryFromState,
  memoryForPrompt,
  memoryBackendName,
} from "./core/memory.mjs";
import { evaluateExplanation } from "./core/rubric.mjs";
import {
  AI_LABEL,
  AI_NOTICE,
  COMPLIANCE_UPDATED_AT,
  validateLlmBaseUrl,
  ruleScreenCard,
} from "./core/compliance.mjs";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const PUBLIC_DIR = path.join(ROOT, "public");
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "127.0.0.1";
const APP_VERSION = "2.9.2";
const MAX_BODY_BYTES = 256 * 1024;

// 安全响应头：禁止嗅探 / 禁止被第三方页面嵌入 / 只加载本站脚本 / 不泄露来源路径
const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), geolocation=()",
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
};

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (tooLarge) {
        const err = new Error("请求内容太大（上限 256KB）");
        err.statusCode = 413;
        reject(err);
        return;
      }
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("不是合法的 JSON"));
      }
    });
    req.on("error", reject);
  });
}

/** 合并规则体检结果与大模型质检结果：规则命中的同类问题以规则为准，避免重复报 */
function mergeQc(ruleFlags, llmQc, { always = false } = {}) {
  const flags = [...(ruleFlags || [])];
  for (const f of llmQc?.flags || []) {
    if (ruleFlags.some((r) => r.type === f.type)) continue;
    if (flags.some((x) => x.type === f.type && x.message === f.message)) continue;
    flags.push(f);
  }
  if (!flags.length && !llmQc && !always) return null;
  const ok = flags.length === 0;
  const summary = ok
    ? llmQc?.summary || "未发现隐私、广告或高风险表述"
    : ruleFlags.length && !llmQc?.flags?.length
      ? `规则检查发现 ${ruleFlags.length} 处需要留意的地方`
      : llmQc?.summary || "发现需要留意的地方";
  return {
    ok,
    flags,
    summary,
    checkedAt: llmQc?.checkedAt || new Date().toISOString(),
    model: llmQc?.model || "规则检查",
    aiGenerated: Boolean(llmQc?.aiGenerated),
    aiLabel: AI_LABEL,
  };
}

function learnerFrom(url, body) {
  return sanitizeLearnerId(body?.learner || url.searchParams.get("learner") || "default");
}

/** 内置课 + 技能库主卡（同一技能众人共建后的最完整版本） */
function allLessons(state) {
  return [...loadContent(), ...libraryLessons()];
}

async function remember(learner, event) {
  try {
    await indexMemoryEvent(learner, event);
  } catch {}
}

/** 取该学习者与本问题相关的本机记忆；首次使用时自动从学习档案同步 */
async function relevantMemory(learner, query, limit = 3) {
  try {
    let stats = await memoryStats(learner);
    if (!stats.count) {
      const state = loadState(learner);
      const titleMap = new Map(allLessons(state).map((l) => [l.id, l.title]));
      await syncMemoryFromState(learner, state, titleMap);
      stats = await memoryStats(learner);
    }
    if (!stats.count) return [];
    return await searchMemory(learner, query, { limit });
  } catch {
    return [];
  }
}

function findCardRecord(state, cardId) {
  return [...(state.taught || []), ...(state.imported || [])].find((r) => r.id === cardId);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  try {
    if (req.method === "GET" && url.pathname === "/api/health") {
      return sendJson(res, 200, { ok: true, name: "lingjing-learning-companion", version: APP_VERSION });
    }

    // 合规与数据流向说明（界面 / 合规页直接读取，避免文案与代码脱节）
    if (req.method === "GET" && url.pathname === "/api/compliance") {
      const status = await publicLlmStatus();
      return sendJson(res, 200, {
        product: "灵境 · 智能学伴",
        version: APP_VERSION,
        updatedAt: COMPLIANCE_UPDATED_AT,
        aiLabel: AI_LABEL,
        aiNotice: AI_NOTICE,
        positioning: {
          audience: "18 岁以上成人",
          nature: "本地自学工具，不是培训机构，不是 AI 情感陪伴或心理咨询，不提供医疗诊断、用药、法律或投资建议",
        },
        llm: {
          enabled: status.enabled,
          source: status.source,
          sourceLabel: status.sourceLabel,
          modelLabel: status.modelLabel || status.model,
          isLocal: status.isLocal,
          byok: status.byok,
          billingMode: status.billingMode,
          billingLabel: status.billingLabel,
          dataLeavesDevice: status.dataLeavesDevice,
        },
        data: {
          storage: "学习档案、本机学习记忆、技能库、模型配置与调用统计只保存在这台电脑的 data/ 目录",
          memory: {
            enabled: true,
            location: "data/memory/<学习者>.sqlite（本机 SQLite FTS5 + 本地字符 n-gram 向量 + RRF；环境不支持 SQLite 时退化为同名 .json）",
            note: "学习记忆只用于本机教练点拨与检索，不跨学习者共享、不上传；可在「我的学习」中检索或一键清除学习记忆，清除学习数据时一并删除",
          },
          outbound: status.dataLeavesDevice
            ? "当前已启用外部模型接口（自带 API Key）：你输入的文字、复述、技能卡，以及最多 3 条与本次问题相关的本机学习记忆摘要，会直接发送给该服务商；费用由服务商按量向你收取，本软件不经手费用、不代收、不转售 API。发送前会自动脱敏手机号、身份证号、银行卡号、邮箱"
            : "当前只使用本机模型或纯本地规则，输入内容与本机学习记忆都不离开这台电脑",
          deletePath: "设置页「清除我的学习数据」会删除本机学习档案与对应的本机学习记忆；「清除我本机的学习记忆」只删除记忆库；「清除调用统计」只删除本机调用记录；技能库中已收录的公共技能卡需另行在 data/library/skills.json 处理",
        },
        principles: [
          "默认本地离线，零费用；大模型失败自动退回确定性规则",
          "所有 AI 辅助生成内容统一标注「AI 辅助生成 · 仅供参考」",
          "评分、掌握度 BKT、复习排期 FSRS 由确定性引擎计算，AI 不改分",
          "把握校准（Brier）、掌握度可信区间、记忆保持率与最小二乘趋势只在本机计算，用于反馈学习状态，不用于排名或对外提供",
          "技能库质检先跑确定性规则（隐私 / 广告 / 高风险断言），再叠加模型语义检查",
          "外部接口必须 https、自带自己的 API Key 并显式勾选同意；本软件不经手费用、不代收、不转售 API；本机地址允许 http",
          "每次调用只在本机记录 token 数与估算费用，不保存对话内容，以厂商账单为准",
          "大模型输出走 JSON Schema 约束解码 + 本机二次校验，失败即退回确定性规则",
          "模型输出如包含违法有害内容或联系方式会被过滤，退回规则文案",
        ],
      });
    }

    // 个人信息删除：清除当前学习者的本机学习档案与学习记忆
    if (req.method === "POST" && url.pathname === "/api/privacy/clear") {
      const body = await readBody(req);
      const learner = learnerFrom(url, body);
      const cleared = deleteState(learner);
      let memoryCleared = false;
      try {
        memoryCleared = await clearLearnerMemory(learner);
      } catch {}
      return sendJson(res, 200, { ok: true, cleared: cleared || memoryCleared, memoryCleared, learner });
    }

    // ===== 本机学习记忆（SQLite FTS5 + 本地向量 + RRF） =====
    if (req.method === "GET" && url.pathname === "/api/memory") {
      const learner = learnerFrom(url);
      const q = (url.searchParams.get("q") || "").trim().slice(0, 200);
      const limit = Math.max(1, Math.min(20, Number(url.searchParams.get("limit") || (q ? 5 : 20)) || 20));
      let stats = await memoryStats(learner);
      if (!stats.count) {
        try {
          const state = loadState(learner);
          const titleMap = new Map(allLessons(state).map((l) => [l.id, l.title]));
          await syncMemoryFromState(learner, state, titleMap);
          stats = await memoryStats(learner);
        } catch {}
      }
      const items = q ? await searchMemory(learner, q, { limit }) : await recentMemory(learner, limit);
      return sendJson(res, 200, {
        learner,
        backend: await memoryBackendName(),
        query: q,
        stats,
        items: items.map((m) => ({
          at: m.at,
          kind: m.kind,
          lessonId: m.lessonId,
          title: m.title,
          snippet: m.snippet,
          score: m.score,
          match: m.match || null,
        })),
        note: "学习记忆只保存在这台电脑的 data/memory/，不跨学习者共享、不上传；教练会参考与本次问题最相关的少量记录。",
      });
    }

    if (req.method === "POST" && url.pathname === "/api/memory/clear") {
      const body = await readBody(req);
      const learner = learnerFrom(url, body);
      let cleared = false;
      try {
        cleared = await clearLearnerMemory(learner);
      } catch {}
      return sendJson(res, 200, { ok: true, cleared, learner, stats: { count: 0 } });
    }

    if (req.method === "GET" && url.pathname === "/api/next") {
      const learner = learnerFrom(url);
      const lessons = loadContent();
      const now = new Date();
      const state = loadState(learner);
      const picked = pickNext(state, lessons, now);
      if (!picked.lesson) return sendJson(res, 200, { lesson: null, reason: "empty" });
      return sendJson(res, 200, {
        learner,
        reason: picked.reason,
        lesson: publicLesson(picked.lesson, lessons),
        overall: overallReport(state, allLessons(state), now),
      });
    }

    if (req.method === "POST" && url.pathname === "/api/explain") {
      const body = await readBody(req);
      const learner = learnerFrom(url, body);
      const lessons = loadContent();
      const lesson = lessons.find((l) => l.id === body.lessonId);
      if (!lesson) return sendJson(res, 400, { error: "没有这一课" });
      if (typeof body.text !== "string" || body.text.trim().length < 2) {
        return sendJson(res, 400, { error: "先用自己的话讲两句吧" });
      }
      if (body.text.length > 4000) {
        return sendJson(res, 400, { error: "复述内容太长了（上限 4000 字），请精简一下" });
      }
      const now = new Date();
      const state = loadState(learner);
      const result = submitExplanation(state, lesson, body.text, body.confidence, now);
      saveState(state);
      await remember(learner, {
        kind: "explain",
        lessonId: lesson.id,
        title: lesson.title,
        text: body.text,
        score: result.score,
        at: result.at,
        meta: { covered: result.covered.map((k) => k.id), missing: result.missing.map((k) => k.id) },
      });
      return sendJson(res, 200, {
        ...result,
        overall: overallReport(state, allLessons(state), now),
      });
    }

    if (req.method === "POST" && url.pathname === "/api/teach") {
      const body = await readBody(req);
      const learner = learnerFrom(url, body);
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (title.length < 2) return sendJson(res, 400, { error: "先写一下你想传授的技能名称" });
      if (title.length > 40) return sendJson(res, 400, { error: "技能名称最多 40 个字" });
      if (text.length < 8) return sendJson(res, 400, { error: "再多讲两句吧：它是什么、怎么做、要注意什么" });
      if (text.length > 8000) return sendJson(res, 400, { error: "内容太长了（上限 8000 字），请精简一下" });
      const now = new Date();
      const state = loadState(learner);
      const result = evaluateTeach({ title, text });
      const record = {
        id: `t-${now.getTime()}`,
        at: result.at,
        title: result.title,
        text,
        completeness: result.completeness,
        card: result.card,
      };
      state.taught.push(record);
      if (state.taught.length > 200) state.taught = state.taught.slice(-200);
      // 传授技能也算当天的一次学习，计入连续天数
      state.history.push({ at: result.at, lessonId: "teach:" + result.title, score: result.completeness, grade: 0, confidence: 3, kind: "teach" });
      if (state.history.length > 1000) state.history = state.history.slice(-1000);
      saveState(state);
      await remember(learner, {
        kind: "teach",
        lessonId: "teach:" + result.title,
        title: result.title,
        text,
        score: result.completeness,
        at: result.at,
      });
      // 并入技能库：同一个技能不管谁教，都会和主卡逐条对比、合并升级
      const author = typeof body.author === "string" && body.author.trim() ? body.author.trim().slice(0, 20) : learner === "default" ? "我" : learner;
      let libResult = null;
      try {
        libResult = await contributeToLibrary({ title: result.title, card: result.card, author, at: result.at });
      } catch {
        libResult = null;
      }
      const library = libResult
        ? {
            key: libResult.entry.key,
            title: libResult.entry.title,
            version: libResult.entry.version,
            contributors: libResult.entry.contributors.length,
            contributions: libResult.entry.contributions,
            isNew: libResult.isNew,
            changed: libResult.changed,
            added: libResult.added,
            note: libResult.note || "",
            mergedBy: libResult.entry.history?.[libResult.entry.history.length - 1]?.mergedBy || "rules",
          }
        : null;
      return sendJson(res, 200, {
        ...result,
        id: record.id,
        taughtCount: state.taught.length,
        library,
        overall: overallReport(state, allLessons(state), now),
      });
    }

    // ===== 技能广场（人传人微课）=====
    if (req.method === "GET" && url.pathname === "/api/market") {
      const learner = learnerFrom(url);
      const state = loadState(learner);
      return sendJson(res, 200, {
        learner,
        cards: marketCards(state),
        mineCount: (state.taught || []).length,
        importedCount: (state.imported || []).length,
      });
    }

    if (req.method === "POST" && url.pathname === "/api/market/import") {
      const body = await readBody(req);
      const learner = learnerFrom(url, body);
      let decoded;
      try {
        decoded = decodeShareCode(body.code);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
      const state = loadState(learner);
      const now = new Date();
      const dup = (state.imported || []).find(
        (r) => r.title === decoded.title && r.card?.oneLine === decoded.card.oneLine,
      );
      if (dup) {
        return sendJson(res, 200, {
          ok: true,
          duplicate: true,
          id: dup.id,
          cards: marketCards(state),
          message: "这张技能卡你已经导入过了，直接去学吧。",
        });
      }
      const record = {
        id: `imp-${now.getTime()}`,
        at: now.toISOString(),
        title: decoded.title,
        author: typeof body.author === "string" && body.author.trim() ? body.author.trim().slice(0, 20) : "朋友",
        completeness: decoded.completeness,
        card: decoded.card,
      };
      state.imported.push(record);
      if (state.imported.length > 200) state.imported = state.imported.slice(-200);
      saveState(state);
      await remember(learner, {
        uid: `import:${record.id}`,
        kind: "import",
        lessonId: "card:" + record.title,
        title: record.title,
        text: [decoded.card?.oneLine, ...(decoded.card?.steps || []), ...(decoded.card?.pitfalls || []), decoded.card?.example]
          .filter(Boolean)
          .join("；"),
        score: decoded.completeness,
        at: record.at,
      });
      return sendJson(res, 200, {
        ok: true,
        id: record.id,
        cards: marketCards(state),
        message: `已收下「${record.title}」，点「学这张卡」就能学。`,
      });
    }

    if (req.method === "GET" && url.pathname === "/api/market/share") {
      const learner = learnerFrom(url);
      const state = loadState(learner);
      const record = findCardRecord(state, url.searchParams.get("id") || "");
      if (!record) return sendJson(res, 404, { error: "没有这张技能卡" });
      return sendJson(res, 200, { id: record.id, title: record.title, code: encodeShareCode(record) });
    }

    if (req.method === "POST" && url.pathname === "/api/market/explain") {
      const body = await readBody(req);
      const learner = learnerFrom(url, body);
      const state = loadState(learner);
      const cardId = String(body.cardId || "");
      let record;
      if (cardId.startsWith("lib:")) {
        const entry = libraryEntry(cardId.slice(4));
        record = entry ? { id: "lib:" + entry.key, title: entry.title, card: entry.card } : null;
      } else {
        record = findCardRecord(state, cardId);
      }
      if (!record) return sendJson(res, 404, { error: "没有这张技能卡" });
      if (typeof body.text !== "string" || body.text.trim().length < 2) {
        return sendJson(res, 400, { error: "先用自己的话讲两句吧" });
      }
      const now = new Date();
      const lesson = cardToLesson(record);
      const result = submitExplanation(state, lesson, body.text, body.confidence, now);
      saveState(state);
      await remember(learner, {
        kind: "card-explain",
        lessonId: "card:" + record.title,
        title: record.title,
        text: body.text,
        score: result.score,
        at: result.at,
        meta: { covered: result.covered.map((k) => k.id), missing: result.missing.map((k) => k.id) },
      });
      return sendJson(res, 200, {
        ...result,
        cardId: record.id,
        overall: overallReport(state, allLessons(state), now),
      });
    }

    // ===== 技能库（同一技能众人共建、越教越完善）=====
    if (req.method === "GET" && url.pathname === "/api/library") {
      return sendJson(res, 200, { skills: libraryList() });
    }

    if (req.method === "GET" && url.pathname === "/api/library/item") {
      const entry = libraryEntry(url.searchParams.get("key") || "");
      if (!entry) return sendJson(res, 404, { error: "技能库里没有这个技能" });
      const ruleFlags = ruleScreenCard({ title: entry.title, card: entry.card });
      const qc = mergeQc(ruleFlags, entry.qc || null);
      return sendJson(res, 200, { skill: { ...entry, qc } });
    }

    // ===== 大模型接入（可选增强：本地 Ollama 或任意 OpenAI 兼容接口） =====
    if (req.method === "GET" && url.pathname === "/api/llm") {
      return sendJson(res, 200, await publicLlmStatus());
    }

    if (req.method === "POST" && url.pathname === "/api/llm/config") {
      const body = await readBody(req);
      const baseUrl = typeof body.baseUrl === "string" ? body.baseUrl.trim() : "";
      if (baseUrl.length > 300) return sendJson(res, 400, { error: "接口地址太长了（上限 300 字）" });
      const model = typeof body.model === "string" ? body.model.trim() : "";
      if (model.length > 160) return sendJson(res, 400, { error: "模型名太长了（上限 160 字）" });
      const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
      if (apiKey.length > 300) return sendJson(res, 400, { error: "API Key 太长了（上限 300 字）" });
      const provider = typeof body.provider === "string" ? body.provider.trim().slice(0, 40) : "";
      const priceIn = body.priceIn === null || body.priceIn === undefined ? null : body.priceIn;
      const priceOut = body.priceOut === null || body.priceOut === undefined ? null : body.priceOut;
      const check = validateLlmBaseUrl(baseUrl);
      if (!check.ok) return sendJson(res, 400, { error: check.error });
      try {
        saveLlmConfig({
          enabled: body.enabled !== false,
          baseUrl,
          model,
          apiKey,
          provider,
          priceIn,
          priceOut,
          keepKeyIfEmpty: body.clearKey !== true,
          confirmExternal: body.confirmExternal === true,
        });
      } catch (err) {
        if (err?.code === "INVALID_BASE_URL") return sendJson(res, 400, { error: err.message });
        if (err?.code === "NEED_EXTERNAL_CONSENT") return sendJson(res, 400, { error: err.message, needConsent: true });
        if (err?.code === "NEED_API_KEY") return sendJson(res, 400, { error: err.message, needApiKey: true });
        if (err?.code === "INVALID_PRICE") return sendJson(res, 400, { error: err.message });
        throw err;
      }
      const status = await publicLlmStatus();
      let test = null;
      if (status.enabled) {
        const cfg = await getLlmConfig();
        if (cfg.enabled) test = await testLlmConnection(cfg, 25000);
      }
      // 连接测试本身也会记一条极小的用量；测完重新取一次统计，避免界面数字滞后
      const fresh = await publicLlmStatus();
      return sendJson(res, 200, { status: { ...status, usage: fresh.usage }, test });
    }

    if (req.method === "POST" && url.pathname === "/api/llm/test") {
      const cfg = await getLlmConfig();
      if (!cfg.enabled) return sendJson(res, 200, { ok: false, error: "还没有接入模型：先保存接口地址和模型名，或启动本地 Ollama" });
      const test = await testLlmConnection(cfg, 25000);
      return sendJson(res, 200, { ...test, model: cfg.model, modelLabel: modelDisplayName(cfg.model), source: cfg.source, usage: getUsageSummary() });
    }

    if (req.method === "POST" && url.pathname === "/api/llm/usage/clear") {
      clearLlmUsage();
      return sendJson(res, 200, { ok: true, usage: getUsageSummary() });
    }

    // 传授追问教练：针对没讲到的维度，结合原话生成 3 个具体追问
    if (req.method === "POST" && url.pathname === "/api/teach/probes") {
      const body = await readBody(req);
      if (typeof body.title !== "string" || !body.title.trim()) return sendJson(res, 400, { error: "缺少技能名称" });
      if (body.title.length > 40) return sendJson(res, 400, { error: "技能名称最多 40 个字" });
      if (typeof body.text === "string" && body.text.length > 2500) return sendJson(res, 400, { error: "原话太长了，请控制在 2500 字以内" });
      const result = await llmTeachProbes({
        title: body.title.trim(),
        text: typeof body.text === "string" ? body.text : "",
        card: body.card && typeof body.card === "object" ? body.card : {},
        missing: Array.isArray(body.missing) ? body.missing : [],
      });
      if (!result) return sendJson(res, 200, { probes: null, usedLLM: false });
      return sendJson(res, 200, {
        probes: result.probes,
        usedLLM: true,
        model: result.model,
        modelLabel: result.modelLabel,
        aiGenerated: true,
        aiLabel: AI_LABEL,
      });
    }

    // 学伴教练：复述报告后，针对没讲到的要点给启发式点拨（不改分）
    if (req.method === "POST" && url.pathname === "/api/coach") {
      const body = await readBody(req);
      const learner = learnerFrom(url, body);
      const state = loadState(learner);
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (text.length < 2) return sendJson(res, 400, { error: "先讲两句再来问教练" });
      if (text.length > 4000) return sendJson(res, 400, { error: "复述内容太长了（上限 4000 字），请精简一下" });
      let lesson = null;
      if (body.lessonId) {
        lesson = loadContent().find((l) => l.id === body.lessonId) || null;
      } else if (body.cardId) {
        const cardId = String(body.cardId);
        let record = null;
        if (cardId.startsWith("lib:")) {
          const entry = libraryEntry(cardId.slice(4));
          record = entry ? { id: "lib:" + entry.key, title: entry.title, card: entry.card } : null;
        } else {
          record = findCardRecord(state, cardId);
        }
        if (record) lesson = cardToLesson(record);
      }
      if (!lesson) return sendJson(res, 404, { error: "没有这一课或这张技能卡" });
      const report = evaluateExplanation(lesson, text, 2);
      const query = `${lesson.title} ${text} ${report.missing.map((m) => m.text).join(" ")}`;
      const found = await relevantMemory(learner, query, 5);
      // 本次复述刚刚写入记忆，给教练的"过去记录"里去掉它，只留真正过去的学习痕迹
      const memories = found.filter((m) => String(m.text || "").trim() !== text).slice(0, 3);
      const result = await llmCoachHint({
        lessonTitle: lesson.title,
        keyPoints: (lesson.keyPoints || []).map((k) => k.text),
        missing: report.missing.map((m) => m.text),
        userText: text,
        memory: memoryForPrompt(memories),
      });
      if (!result) return sendJson(res, 200, { hint: null, usedLLM: false, memoryCount: 0 });
      return sendJson(res, 200, {
        hint: result.hint,
        usedLLM: true,
        model: result.model,
        modelLabel: result.modelLabel,
        missingCount: report.missing.length,
        memoryCount: memories.length,
        aiGenerated: true,
        aiLabel: AI_LABEL,
      });
    }

    // 技能库质检员：检查隐私、广告、高风险断言、前后矛盾（不改写内容）
    if (req.method === "POST" && url.pathname === "/api/library/qc") {
      const body = await readBody(req);
      const key = typeof body.key === "string" ? body.key : "";
      const entry = libraryEntry(key);
      if (!entry) return sendJson(res, 404, { error: "技能库里没有这个技能" });
      // 规则体检永远先跑（确定性、不依赖模型）；大模型质检作为语义补充
      const ruleFlags = ruleScreenCard({ title: entry.title, card: entry.card });
      const llmQc = await llmQualityCheck({ title: entry.title, card: entry.card });
      const qc = mergeQc(ruleFlags, llmQc, { always: true });
      const lib = loadLibrary();
      if (lib.skills[key]) {
        lib.skills[key].qc = qc;
        saveLibrary(lib);
      }
      return sendJson(res, 200, {
        qc,
        usedLLM: Boolean(llmQc),
        ruleFlagCount: ruleFlags.length,
        aiGenerated: Boolean(llmQc),
        aiLabel: AI_LABEL,
      });
    }

    if (req.method === "GET" && url.pathname === "/api/report") {
      const learner = learnerFrom(url);
      const state = loadState(learner);
      return sendJson(res, 200, overallReport(state, allLessons(state)));
    }

    // 静态文件
    if (req.method === "GET" || req.method === "HEAD") {
      let rel = decodeURIComponent(url.pathname);
      if (rel === "/") rel = "/index.html";
      const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
      if (!filePath.startsWith(path.normalize(PUBLIC_DIR))) {
        res.writeHead(403);
        return res.end("Forbidden");
      }
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("Not found");
      }
      res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    res.writeHead(405, SECURITY_HEADERS);
    res.end("Method Not Allowed");
  } catch (err) {
    sendJson(res, err?.statusCode || 400, { error: err?.message || "出错了" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`灵境 · 智能学伴：http://${HOST}:${PORT}`);
  if (!["127.0.0.1", "localhost", "::1"].includes(HOST)) {
    console.log("⚠ 当前 HOST 不是本机回环地址：局域网/公网可访问会带来个人信息与备案义务，请确认你已了解 docs/04 的边界。");
  }
});