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
import { loadState, saveState, sanitizeLearnerId } from "./core/store.mjs";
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
import { publicLlmStatus, saveLlmConfig, testLlmConnection, getLlmConfig, modelDisplayName } from "./core/llm.mjs";
import { llmTeachProbes, llmCoachHint, llmQualityCheck } from "./core/agents.mjs";
import { evaluateExplanation } from "./core/rubric.mjs";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const PUBLIC_DIR = path.join(ROOT, "public");
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "127.0.0.1";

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
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > 1024 * 1024) {
        reject(new Error("请求太大"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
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

function learnerFrom(url, body) {
  return sanitizeLearnerId(body?.learner || url.searchParams.get("learner") || "default");
}

/** 内置课 + 技能库主卡（同一技能众人共建后的最完整版本） */
function allLessons(state) {
  return [...loadContent(), ...libraryLessons()];
}

function findCardRecord(state, cardId) {
  return [...(state.taught || []), ...(state.imported || [])].find((r) => r.id === cardId);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  try {
    if (req.method === "GET" && url.pathname === "/api/health") {
      return sendJson(res, 200, { ok: true, name: "lingjing-learning-companion" });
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
      const now = new Date();
      const state = loadState(learner);
      const result = submitExplanation(state, lesson, body.text, body.confidence, now);
      saveState(state);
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
      if (text.length < 8) return sendJson(res, 400, { error: "再多讲两句吧：它是什么、怎么做、要注意什么" });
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
      return sendJson(res, 200, { skill: entry });
    }

    // ===== 大模型接入（可选增强：本地 Ollama 或任意 OpenAI 兼容接口） =====
    if (req.method === "GET" && url.pathname === "/api/llm") {
      return sendJson(res, 200, await publicLlmStatus());
    }

    if (req.method === "POST" && url.pathname === "/api/llm/config") {
      const body = await readBody(req);
      saveLlmConfig({
        enabled: body.enabled !== false,
        baseUrl: typeof body.baseUrl === "string" ? body.baseUrl : "",
        model: typeof body.model === "string" ? body.model : "",
        apiKey: typeof body.apiKey === "string" ? body.apiKey : "",
        keepKeyIfEmpty: body.clearKey !== true,
      });
      const status = await publicLlmStatus();
      let test = null;
      if (status.enabled) {
        const cfg = await getLlmConfig();
        if (cfg.enabled) test = await testLlmConnection(cfg, 25000);
      }
      return sendJson(res, 200, { status, test });
    }

    if (req.method === "POST" && url.pathname === "/api/llm/test") {
      const cfg = await getLlmConfig();
      if (!cfg.enabled) return sendJson(res, 200, { ok: false, error: "还没有接入模型：先保存接口地址和模型名，或启动本地 Ollama" });
      const test = await testLlmConnection(cfg, 25000);
      return sendJson(res, 200, { ...test, model: cfg.model, modelLabel: modelDisplayName(cfg.model), source: cfg.source });
    }

    // 传授追问教练：针对没讲到的维度，结合原话生成 3 个具体追问
    if (req.method === "POST" && url.pathname === "/api/teach/probes") {
      const body = await readBody(req);
      if (typeof body.title !== "string" || !body.title.trim()) return sendJson(res, 400, { error: "缺少技能名称" });
      const result = await llmTeachProbes({
        title: body.title.trim(),
        text: typeof body.text === "string" ? body.text : "",
        card: body.card && typeof body.card === "object" ? body.card : {},
        missing: Array.isArray(body.missing) ? body.missing : [],
      });
      if (!result) return sendJson(res, 200, { probes: null, usedLLM: false });
      return sendJson(res, 200, { probes: result.probes, usedLLM: true, model: result.model, modelLabel: result.modelLabel });
    }

    // 学伴教练：复述报告后，针对没讲到的要点给启发式点拨（不改分）
    if (req.method === "POST" && url.pathname === "/api/coach") {
      const body = await readBody(req);
      const learner = learnerFrom(url, body);
      const state = loadState(learner);
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (text.length < 2) return sendJson(res, 400, { error: "先讲两句再来问教练" });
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
      const result = await llmCoachHint({
        lessonTitle: lesson.title,
        keyPoints: (lesson.keyPoints || []).map((k) => k.text),
        missing: report.missing.map((m) => m.text),
        userText: text,
      });
      if (!result) return sendJson(res, 200, { hint: null, usedLLM: false });
      return sendJson(res, 200, { hint: result.hint, usedLLM: true, model: result.model, modelLabel: result.modelLabel, missingCount: report.missing.length });
    }

    // 技能库质检员：检查隐私、广告、高风险断言、前后矛盾（不改写内容）
    if (req.method === "POST" && url.pathname === "/api/library/qc") {
      const body = await readBody(req);
      const key = typeof body.key === "string" ? body.key : "";
      const entry = libraryEntry(key);
      if (!entry) return sendJson(res, 404, { error: "技能库里没有这个技能" });
      const qc = await llmQualityCheck({ title: entry.title, card: entry.card });
      if (!qc) return sendJson(res, 200, { qc: null, usedLLM: false });
      const lib = loadLibrary();
      if (lib.skills[key]) {
        lib.skills[key].qc = qc;
        saveLibrary(lib);
      }
      return sendJson(res, 200, { qc, usedLLM: true });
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
      res.writeHead(200, { "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    res.writeHead(405);
    res.end("Method Not Allowed");
  } catch (err) {
    sendJson(res, 400, { error: err?.message || "出错了" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`灵境 · 智能学伴：http://${HOST}:${PORT}`);
});