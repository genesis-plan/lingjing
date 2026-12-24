/**
 * 灵境 · 智能学伴 —— 大模型接入层（可选增强，没配也能完整用）
 *
 * 支持任意 OpenAI 兼容的 /chat/completions 接口：
 *   - 本地 Ollama（默认自动探测 http://127.0.0.1:11434/v1，零费用、离线、数据不出本机）
 *   - 或用户自带的兼容网关（在「模型设置」里填 Base URL / 模型名 / API Key）
 *
 * 配置优先级：环境变量 > data/config/llm.json > 自动探测本地 Ollama。
 * 任何调用失败都返回 null，由上层退回确定性规则，不阻塞产品功能。
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = fileURLToPath(new URL("..", import.meta.url));
const LOCAL_TAGS_URL = "http://127.0.0.1:11434/api/tags";
const LOCAL_BASE_URL = "http://127.0.0.1:11434/v1";

export function llmConfigFile() {
  return process.env.LINGJING_LLM_CONFIG || path.join(ROOT_DIR, "data", "config", "llm.json");
}

export function readSavedConfig() {
  try {
    const file = llmConfigFile();
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object") return null;
    return {
      enabled: raw.enabled !== false,
      baseUrl: String(raw.baseUrl || "").trim(),
      model: String(raw.model || "").trim(),
      apiKey: String(raw.apiKey || "").trim(),
      updatedAt: raw.updatedAt || "",
    };
  } catch {
    return null;
  }
}

export function saveLlmConfig({ enabled, baseUrl, model, apiKey, keepKeyIfEmpty = true }) {
  const prev = readSavedConfig() || {};
  const next = {
    enabled: enabled !== false,
    baseUrl: String(baseUrl || "").trim().replace(/\/+$/, ""),
    model: String(model || "").trim(),
    apiKey: keepKeyIfEmpty && !apiKey ? String(prev.apiKey || "") : String(apiKey || "").trim(),
    updatedAt: new Date().toISOString(),
  };
  const file = llmConfigFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
  fs.renameSync(tmp, file);
  localCache = { at: 0, available: false, model: "", baseUrl: "" };
  return next;
}

/* ===== 本地 Ollama 自动探测（缓存 20 秒） ===== */

let localCache = { at: 0, available: false, model: "", baseUrl: LOCAL_BASE_URL };

export async function detectLocalOllama(force = false) {
  if (!force && Date.now() - localCache.at < 20000) return localCache;
  let names = [];
  // 先按 Ollama 原生接口找模型；找不到再按 OpenAI 兼容的 /v1/models 找（llama.cpp server 等本地运行时）
  try {
    const res = await fetch(LOCAL_TAGS_URL, { signal: AbortSignal.timeout(1200) });
    if (res.ok) {
      const data = await res.json();
      names = (data.models || []).map((m) => String(m.name || "")).filter(Boolean);
    }
  } catch {}
  if (!names.length) {
    try {
      const res = await fetch(`${LOCAL_BASE_URL}/models`, { signal: AbortSignal.timeout(1200) });
      if (res.ok) {
        const data = await res.json();
        names = (data.data || []).map((m) => String(m.id || "")).filter(Boolean);
      }
    } catch {}
  }
  try {
    const usable = names.filter((n) => !/embed|nomic|bge|minilm/i.test(n));
    const pick =
      usable.find((n) => /qwen2\.5:3b/i.test(n)) ||
      usable.find((n) => /qwen2\.5/i.test(n)) ||
      usable.find((n) => /qwen/i.test(n)) ||
      usable.find((n) => /llama3/i.test(n)) ||
      usable[0] ||
      "";
    localCache = { at: Date.now(), available: Boolean(pick), model: pick, baseUrl: LOCAL_BASE_URL, models: usable };
  } catch {
    localCache = { at: Date.now(), available: false, model: "", baseUrl: LOCAL_BASE_URL, models: [] };
  }
  return localCache;
}

/** 当前生效的大模型配置；enabled=false 表示未接入，所有增强自动降级 */
export async function getLlmConfig({ autoDetect = true } = {}) {
  const envBase = process.env.LINGJING_LLM_BASE_URL;
  const envModel = process.env.LINGJING_LLM_MODEL;
  const envKey = process.env.LINGJING_LLM_API_KEY || "";
  if (envBase && envModel) {
    return { enabled: true, source: "env", baseUrl: envBase.replace(/\/+$/, ""), model: envModel, apiKey: envKey };
  }

  const saved = readSavedConfig();
  if (saved) {
    if (!saved.enabled) return { enabled: false, source: "config-off", baseUrl: saved.baseUrl, model: saved.model, apiKey: saved.apiKey };
    if (saved.baseUrl && saved.model) {
      return { enabled: true, source: "config", baseUrl: saved.baseUrl, model: saved.model, apiKey: saved.apiKey };
    }
  }

  if (autoDetect) {
    const local = await detectLocalOllama();
    if (local.available) {
      return { enabled: true, source: "local", baseUrl: local.baseUrl, model: local.model, apiKey: "" };
    }
  }
  return { enabled: false, source: "none", baseUrl: "", model: "", apiKey: "" };
}

/** 把本地模型的文件路径变成好读的名字（只用于界面展示，调用时仍传原始 model id） */
export function modelDisplayName(m) {
  const s = String(m || "");
  if (!s) return "";
  const base = s.split(/[\\/]/).pop() || s;
  return base.replace(/\.gguf$/i, "").slice(0, 60);
}

/** 给界面看的状态（永远不返回完整 API Key） */
export async function publicLlmStatus() {
  const cfg = await getLlmConfig();
  const saved = readSavedConfig();
  const local = await detectLocalOllama();
  const key = cfg.apiKey || "";
  return {
    enabled: cfg.enabled,
    source: cfg.source,
    sourceLabel:
      cfg.source === "local"
        ? "本地模型（免费离线）"
        : cfg.source === "env"
          ? "环境变量"
          : cfg.source === "config"
            ? "自定义接口"
            : cfg.source === "config-off"
              ? "已手动关闭"
              : "未接入",
    baseUrl: cfg.baseUrl || (saved?.baseUrl ?? ""),
    model: cfg.model || (saved?.model ?? ""),
    modelLabel: modelDisplayName(cfg.model || (saved?.model ?? "")),
    hasKey: Boolean(key),
    keyMasked: key ? `${key.slice(0, 3)}••••${key.slice(-4)}` : "",
    savedEnabled: saved ? saved.enabled : null,
    localAvailable: local.available,
    localModel: local.model || "",
    localModelLabel: modelDisplayName(local.model || ""),
    localModels: local.models || [],
  };
}

/* ===== 调用（OpenAI 兼容 /chat/completions） ===== */

export function stripThinking(text) {
  return String(text || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();
}

export async function llmChat(messages, { json = false, timeoutMs = 45000, temperature = 0, maxTokens = 700, config = null } = {}) {
  const cfg = config || (await getLlmConfig());
  if (!cfg.enabled || !cfg.baseUrl || !cfg.model) return null;
  const url = `${cfg.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const baseBody = { model: cfg.model, temperature, messages, max_tokens: maxTokens, stream: false };

  const call = async (withJsonMode) => {
    const body = withJsonMode ? { ...baseBody, response_format: { type: "json_object" } } : baseBody;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  };

  try {
    let data;
    if (json) {
      try {
        data = await call(true);
      } catch (err) {
        // 有些兼容网关不支持 response_format，去掉再试一次
        if (err.status === 400 || err.status === 422) data = await call(false);
        else throw err;
      }
    } else {
      data = await call(false);
    }
    const text = data?.choices?.[0]?.message?.content ?? data?.message?.content ?? "";
    const clean = stripThinking(text);
    return clean || null;
  } catch {
    return null;
  }
}

/** 从模型回复里尽力抠出 JSON 对象（容忍 ```json 围栏与前后闲聊） */
export function parseJsonLoose(text) {
  const s = stripThinking(text).replace(/```(?:json)?/gi, "").trim();
  try {
    return JSON.parse(s);
  } catch {}
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a >= 0 && b > a) {
    try {
      return JSON.parse(s.slice(a, b + 1));
    } catch {}
  }
  return null;
}

/** 连接测试：返回耗时与模型回话，用来在设置页给出明确反馈 */
export async function testLlmConnection(config = null, timeoutMs = 30000) {
  const cfg = config || (await getLlmConfig({ autoDetect: false }));
  if (!cfg.enabled || !cfg.baseUrl || !cfg.model) return { ok: false, error: "还没有配置接口地址和模型名" };
  const t0 = Date.now();
  const reply = await llmChat(
    [
      { role: "system", content: "你是连接测试助手，只回复两个字：正常" },
      { role: "user", content: "测试" },
    ],
    { timeoutMs, maxTokens: 16, config: cfg },
  );
  const ms = Date.now() - t0;
  if (!reply) return { ok: false, error: "连不上或超时，请检查地址、模型名和网络", ms };
  return { ok: true, reply: reply.slice(0, 40), ms };
}