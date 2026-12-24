#!/usr/bin/env node
/**
 * 灵境 · 智能学伴 —— MCP stdio server（零依赖、手写 JSON-RPC 2.0）
 *
 * 工具：
 *   lingjing_next    取下一课（到期复习优先，其次 Thompson 采样选新课）
 *   lingjing_explain 提交「讲给学伴听」的复述，返回盲区报告并更新 BKT/FSRS
 *   lingjing_report  学习者总报告
 *
 * 用法：node mcp/lingjing-classroom-mcp.js   （或配置到 Claude/Cursor/WorkBuddy 的 MCP 里）
 */

import readline from "node:readline";
import {
  loadContent,
  publicLesson,
  pickNext,
  submitExplanation,
  overallReport,
} from "../core/engine.mjs";
import { loadState, saveState, sanitizeLearnerId } from "../core/store.mjs";

const VERSION = "2.9.1";

const TOOLS = [
  {
    name: "lingjing_next",
    description:
      "灵境·智能学伴：取下一课。优先返回 FSRS 到期复习；否则在满足先修条件的新课中按 Thompson 采样选一课。返回课程正文（不含要点答案）。",
    inputSchema: {
      type: "object",
      properties: {
        learner_id: { type: "string", description: "学习者 ID，默认 default" },
      },
    },
  },
  {
    name: "lingjing_explain",
    description:
      "灵境·智能学伴：学习者把刚学的内容用自己的话讲一遍。提交后返回盲区报告（讲到了/没讲到/追问/复习时间），并更新 BKT 掌握度与 FSRS 复习计划。",
    inputSchema: {
      type: "object",
      properties: {
        learner_id: { type: "string" },
        lesson_id: { type: "string", description: "课程 ID，如 01-guahao" },
        explanation: { type: "string", description: "学习者自己的复述" },
        confidence: { type: "number", description: "自评把握 1=没底 2=有点明白 3=很有把握" },
      },
      required: ["lesson_id", "explanation"],
    },
  },
  {
    name: "lingjing_report",
    description: "灵境·智能学伴：学习者总报告（学了几课、掌握度、到期复习、薄弱课）。",
    inputSchema: {
      type: "object",
      properties: { learner_id: { type: "string" } },
    },
  },
];

function textResult(obj) {
  return { content: [{ type: "text", text: JSON.stringify(obj, null, 2) }] };
}

function handleTool(name, args = {}) {
  const learner = sanitizeLearnerId(args.learner_id || "default");
  const lessons = loadContent();
  const now = new Date();
  const state = loadState(learner);

  if (name === "lingjing_next") {
    const picked = pickNext(state, lessons, now);
    if (!picked.lesson) return textResult({ learner_id: learner, reason: "empty" });
    return textResult({
      learner_id: learner,
      reason: picked.reason,
      lesson: publicLesson(picked.lesson, lessons),
      overall: overallReport(state, lessons, now),
    });
  }

  if (name === "lingjing_explain") {
    const lesson = lessons.find((l) => l.id === args.lesson_id);
    if (!lesson) return { content: [{ type: "text", text: "没有这一课：" + args.lesson_id }], isError: true };
    const text = typeof args.explanation === "string" ? args.explanation.trim() : "";
    if (text.length < 2) {
      return { content: [{ type: "text", text: "讲解太短了，先用自己的话讲两句。" }], isError: true };
    }
    const result = submitExplanation(state, lesson, text, args.confidence, now);
    saveState(state);
    return textResult({ ...result, overall: overallReport(state, lessons, now) });
  }

  if (name === "lingjing_report") {
    return textResult(overallReport(state, lessons, now));
  }

  return { content: [{ type: "text", text: "未知工具：" + name }], isError: true };
}

function respond(id, result) {
  if (id === undefined || id === null) return;
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}

function respondError(id, code, message) {
  if (id === undefined || id === null) return;
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) + "\n");
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on("line", (line) => {
  const raw = line.trim();
  if (!raw) return;
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    respondError(null, -32700, "Parse error");
    return;
  }
  const { id, method, params } = msg;

  try {
    if (method === "initialize") {
      respond(id, {
        protocolVersion: params?.protocolVersion || "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "lingjing-learning-companion", version: VERSION },
      });
      return;
    }
    if (method === "notifications/initialized" || method === "initialized") return;
    if (method === "ping") {
      respond(id, {});
      return;
    }
    if (method === "tools/list") {
      respond(id, { tools: TOOLS });
      return;
    }
    if (method === "tools/call") {
      const name = params?.name;
      if (!TOOLS.some((t) => t.name === name)) {
        respondError(id, -32602, "Unknown tool: " + name);
        return;
      }
      respond(id, handleTool(name, params?.arguments || {}));
      return;
    }
    respondError(id, -32601, "Method not found: " + method);
  } catch (err) {
    respondError(id, -32603, err?.message || "Internal error");
  }
});