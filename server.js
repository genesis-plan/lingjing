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
  marketLessons,
  cardToLesson,
  encodeShareCode,
  decodeShareCode,
} from "./core/market.mjs";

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

/** 内置课 + 技能广场技能卡（后者由传授/导入产生，用于总报告与学卡） */
function allLessons(state) {
  return [...loadContent(), ...marketLessons(state)];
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
      return sendJson(res, 200, {
        ...result,
        id: record.id,
        taughtCount: state.taught.length,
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
      const record = findCardRecord(state, String(body.cardId || ""));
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