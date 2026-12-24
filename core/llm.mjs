/**
 * 灵境 · 智能学伴 —— 大模型接入层（可选增强，没配也能完整用）
 *
 * 支持两种“求稳”的接入方式：
 *   1. 本地模型：Ollama / llama.cpp（默认自动探测 http://127.0.0.1:11434/v1，零费用、离线、数据不出本机）
 *   2. 自带 API Key（BYOK）：用户选择国内厂商，填写自己的 API Key 直连官方接口；
 *      本软件不经手费用、不代收、不转售 API，Key 只保存在本机 data/config/llm.json。
 *
 * 配置优先级：环境变量 > data/config/llm.json > 自动探测本地 Ollama。
 * 任何调用失败都返回 null，由上层退回确定性规则，不阻塞产品功能。
 * 每次成功调用只在本机记录 token 用量与估算费用（不保存对话内容），方便用户知道花了多少钱。
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AI_LABEL,
  isLocalBaseUrl,
  validateLlmBaseUrl,
  maskMessages,
} from "./compliance.mjs";
import { parseJsonLoose, stripThinking } from "./schema.mjs";

export { parseJsonLoose, stripThinking };

const ROOT_DIR = fileURLToPath(new URL("..", import.meta.url));
const LOCAL_TAGS_URL = "http://127.0.0.1:11434/api/tags";
const LOCAL_BASE_URL = "http://127.0.0.1:11434/v1";

/**
 * 国内厂商预设：只提供“入口地址示例 + 参考单价（元/百万 tokens）”。
 * 模型名与单价都可能随厂商调整，界面里全部可改；最终以厂商官网/控制台为准。
 */
export const LLM_PROVIDERS = [
  {
    id: "local",
    name: "本机模型（Ollama / llama.cpp）",
    baseUrl: LOCAL_BASE_URL,
    defaultModel: "",
    needsKey: false,
    priceIn: 0,
    priceOut: 0,
    priceNote: "本机模型免费、离线，数据不出这台电脑。",
    consoleUrl: "",
  },
  {
    id: "volcano",
    name: "火山方舟（豆包）",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    defaultModel: "doubao-seed-2.1-lite",
    needsKey: true,
    priceIn: 0.8,
    priceOut: 12,
    priceNote: "参考价：Doubao-Seed-2.1-lite 输入 0.80 / 输出 12.00 元/百万 tokens（以火山方舟官网实时价为准，可自行修改）。",
    consoleUrl: "https://console.volcengine.com/ark",
  },
  {
    id: "aliyun",
    name: "阿里云百炼（通义千问）",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultModel: "qwen3.5-35b-a3b",
    needsKey: true,
    priceIn: 0.4,
    priceOut: 3.2,
    priceNote: "参考价：qwen3.5-35b-a3b（0–128K）输入 0.4 / 输出 3.2 元/百万 tokens（以阿里云百炼官网实时价为准，可自行修改）。",
    consoleUrl: "https://bailian.console.aliyun.com/",
  },
  {
    id: "siliconflow",
    name: "硅基流动 SiliconFlow",
    baseUrl: "https://api.siliconflow.cn/v1",
    defaultModel: "deepseek-ai/DeepSeek-V4.1-Flash",
    needsKey: true,
    priceIn: 2,
    priceOut: 8,
    priceNote: "参考价：DeepSeek-V4.1-Flash 白天 2 / 8、凌晨 1 / 4 元/百万 tokens（以硅基流动官网实时价为准，可自行修改）。",
    consoleUrl: "https://cloud.siliconflow.cn/account/ak",
  },
  {
    id: "deepseek",
    name: "DeepSeek 开放平台",
    baseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    needsKey: true,
    priceIn: null,
    priceOut: null,
    priceNote: "DeepSeek 官方按量价格以控制台为准；可在下方填入官网单价，用于本机估算费用。",
    consoleUrl: "https://platform.deepseek.com/api_keys",
  },
  {
    id: "custom",
    name: "自定义 OpenAI 兼容接口",
    baseUrl: "",
    defaultModel: "",
    needsKey: true,
    priceIn: null,
    priceOut: null,
    priceNote: "自带 API Key 的任意 OpenAI 兼容 https 接口；费用由服务商直接向你收取，本软件不经手。",
    consoleUrl: "",
  },
];

export function getProvider(id) {
  return LLM_PROVIDERS.find((p) => p.id === id) || null;
}

export function inferProviderId(baseUrl) {
  const url = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!url) return "local";
  if (isLocalBaseUrl(url)) return "local";
  const exact = LLM_PROVIDERS.find((p) => p.baseUrl && p.baseUrl.replace(/\/+$/, "") === url);
  if (exact) return exact.id;
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes("volces.com") || host.includes("volcengine")) return "volcano";
    if (host.includes("dashscope") || host.includes("aliyuncs")) return "aliyun";
    if (host.includes("siliconflow")) return "siliconflow";
    if (host.includes("deepseek")) return "deepseek";
  } catch {}
  return "custom";
}

export function publicProviders() {
  return LLM_PROVIDERS.map((p) => ({
    id: p.id,
    name: p.name,
    baseUrl: p.baseUrl,
    defaultModel: p.defaultModel,
    needsKey: p.needsKey,
    priceIn: p.priceIn,
    priceOut: p.priceOut,
    priceNote: p.priceNote,
    consoleUrl: p.consoleUrl,
  }));
}

export function llmConfigFile() {
  return process.env.LINGJING_LLM_CONFIG || path.join(ROOT_DIR, "data", "config", "llm.json");
}

export function llmUsageFile() {
  return process.env.LINGJING_LLM_USAGE_FILE || path.join(ROOT_DIR, "data", "config", "llm-usage.json");
}

export function readSavedConfig() {
  try {
    const file = llmConfigFile();
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object") return null;
    const baseUrl = String(raw.baseUrl || "").trim();
    const providerId = getProvider(raw.provider) ? raw.provider : inferProviderId(baseUrl);
    const prov = getProvider(providerId);
    const hasNum = (v) => typeof v === "number" && Number.isFinite(v);
    return {
      enabled: raw.enabled !== false,
      provider: providerId,
      baseUrl,
      model: String(raw.model || "").trim(),
      apiKey: String(raw.apiKey || "").trim(),
      priceIn: hasNum(raw.priceIn) ? raw.priceIn : (prov?.priceIn ?? null),
      priceOut: hasNum(raw.priceOut) ? raw.priceOut : (prov?.priceOut ?? null),
      updatedAt: raw.updatedAt || "",
      externalAckAt: raw.externalAckAt || "",
      externalAckHost: raw.externalAckHost || "",
    };
  } catch {
    return null;
  }
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

function normalizePrice(v, label) {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100000) {
    const err = new Error(`${label}单价要是 0–100000 之间的数字（单位：元/百万 tokens）`);
    err.code = "INVALID_PRICE";
    throw err;
  }
  return Math.round(n * 10000) / 10000;
}

export function saveLlmConfig({
  enabled,
  baseUrl,
  model,
  apiKey,
  provider,
  priceIn,
  priceOut,
  keepKeyIfEmpty = true,
  confirmExternal = false,
}) {
  const prev = readSavedConfig() || {};
  const check = validateLlmBaseUrl(baseUrl);
  if (!check.ok) {
    const err = new Error(check.error);
    err.code = "INVALID_BASE_URL";
    throw err;
  }
  const nextEnabled = enabled !== false;
  const nextBaseUrl = check.url || "";
  const external = Boolean(nextBaseUrl) && !check.isLocal;
  const host = external ? hostOf(nextBaseUrl) : "";
  const alreadyAcked = Boolean(external && prev.externalAckHost === host && prev.externalAckAt);
  if (external && nextEnabled && !confirmExternal && !alreadyAcked) {
    const err = new Error(
      "使用外部接口会把技能卡、复述文本等发送给外部服务商，请先勾选「我已知晓并同意使用外部接口」再保存",
    );
    err.code = "NEED_EXTERNAL_CONSENT";
    throw err;
  }

  // 换到另一家服务商（host 变化）时不沿用旧 Key，避免把 A 厂商的 Key 发给 B 厂商
  const sameHost = Boolean(external && host && prev.externalAckHost === host);
  const previousKey = sameHost ? String(prev.apiKey || "") : "";
  const nextKey = external
    ? String(apiKey || "").trim() || (keepKeyIfEmpty ? previousKey : "")
    : "";
  if (external && nextEnabled && !nextKey) {
    const err = new Error("外部接口必须填写你自己的 API Key（自带 Key，费用直付厂商；本软件不经手）");
    err.code = "NEED_API_KEY";
    throw err;
  }

  let providerId = "local";
  if (external) {
    if (provider && getProvider(provider) && provider !== "local") providerId = provider;
    else providerId = inferProviderId(nextBaseUrl);
  }
  const prov = getProvider(providerId);
  let nextPriceIn = 0;
  let nextPriceOut = 0;
  if (external) {
    const sameProvider = prev.provider === providerId && sameHost;
    const prevIn = sameProvider && typeof prev.priceIn === "number" ? prev.priceIn : null;
    const prevOut = sameProvider && typeof prev.priceOut === "number" ? prev.priceOut : null;
    const fallbackIn = prevIn !== null ? prevIn : (prov?.priceIn ?? null);
    const fallbackOut = prevOut !== null ? prevOut : (prov?.priceOut ?? null);
    nextPriceIn = normalizePrice(priceIn, "输入");
    nextPriceOut = normalizePrice(priceOut, "输出");
    if (nextPriceIn === null) nextPriceIn = fallbackIn;
    if (nextPriceOut === null) nextPriceOut = fallbackOut;
  }

  const next = {
    enabled: nextEnabled,
    provider: providerId,
    baseUrl: nextBaseUrl,
    model: String(model || "").trim().slice(0, 160),
    apiKey: nextKey,
    priceIn: nextPriceIn,
    priceOut: nextPriceOut,
    updatedAt: new Date().toISOString(),
    externalAckAt: external && nextEnabled ? new Date().toISOString() : external ? prev.externalAckAt || "" : "",
    externalAckHost: external ? (confirmExternal || !alreadyAcked ? host : prev.externalAckHost) : "",
  };
  const file = llmConfigFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {}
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
    const baseUrl = envBase.replace(/\/+$/, "");
    const providerId = inferProviderId(baseUrl);
    const prov = getProvider(providerId);
    return {
      enabled: true,
      source: "env",
      provider: providerId,
      baseUrl,
      model: envModel,
      apiKey: envKey,
      priceIn: prov?.priceIn ?? (isLocalBaseUrl(baseUrl) ? 0 : null),
      priceOut: prov?.priceOut ?? (isLocalBaseUrl(baseUrl) ? 0 : null),
      isLocal: isLocalBaseUrl(baseUrl),
    };
  }

  const saved = readSavedConfig();
  if (saved) {
    const isLocal = isLocalBaseUrl(saved.baseUrl);
    if (!saved.enabled) {
      return {
        enabled: false,
        source: "config-off",
        provider: saved.provider,
        baseUrl: saved.baseUrl,
        model: saved.model,
        apiKey: saved.apiKey,
        priceIn: saved.priceIn,
        priceOut: saved.priceOut,
        isLocal,
      };
    }
    if (saved.baseUrl && saved.model) {
      return {
        enabled: true,
        source: "config",
        provider: saved.provider,
        baseUrl: saved.baseUrl,
        model: saved.model,
        apiKey: saved.apiKey,
        priceIn: saved.priceIn,
        priceOut: saved.priceOut,
        isLocal,
      };
    }
  }

  if (autoDetect) {
    const local = await detectLocalOllama();
    if (local.available) {
      return {
        enabled: true,
        source: "local",
        provider: "local",
        baseUrl: local.baseUrl,
        model: local.model,
        apiKey: "",
        priceIn: 0,
        priceOut: 0,
        isLocal: true,
      };
    }
  }
  return { enabled: false, source: "none", provider: "local", baseUrl: "", model: "", apiKey: "", priceIn: 0, priceOut: 0, isLocal: true };
}

/** 把本地模型的文件路径变成好读的名字（只用于界面展示，调用时仍传原始 model id） */
export function modelDisplayName(m) {
  const s = String(m || "");
  if (!s) return "";
  const base = s.split(/[\\/]/).pop() || s;
  return base.replace(/\.gguf$/i, "").slice(0, 60);
}

/* ===== 本机用量与估算费用（只存 token 数，不存对话内容） ===== */

function dayKey(date = new Date()) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(date);
  } catch {
    return new Date(date.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  }
}

function emptyTotals() {
  return { calls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, cost: 0, unpricedCalls: 0 };
}

function addToTotals(t, rec) {
  t.calls += 1;
  t.promptTokens += rec.promptTokens;
  t.completionTokens += rec.completionTokens;
  t.totalTokens += rec.totalTokens;
  if (rec.cost === null || rec.cost === undefined) t.unpricedCalls += 1;
  else t.cost = Math.round((t.cost + rec.cost) * 1e6) / 1e6;
}

function readUsageStore() {
  try {
    const file = llmUsageFile();
    if (!fs.existsSync(file)) return { version: 1, totals: emptyTotals(), days: {}, recent: [] };
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object") return { version: 1, totals: emptyTotals(), days: {}, recent: [] };
    return {
      version: 1,
      totals: { ...emptyTotals(), ...(raw.totals || {}) },
      days: raw.days && typeof raw.days === "object" ? raw.days : {},
      recent: Array.isArray(raw.recent) ? raw.recent : [],
    };
  } catch {
    return { version: 1, totals: emptyTotals(), days: {}, recent: [] };
  }
}

function writeUsageStore(store) {
  const file = llmUsageFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {}
}

export function estimateTokens(text) {
  const s = String(text || "");
  if (!s) return 0;
  const cjk = (s.match(/[\u3400-\u9fff]/g) || []).length;
  const rest = s.length - cjk;
  return Math.max(1, Math.ceil(cjk + rest / 4));
}

function messagesText(messages) {
  const arr = Array.isArray(messages) ? messages : [];
  return arr
    .map((m) => `${m?.role || ""}:${typeof m?.content === "string" ? m.content : JSON.stringify(m?.content || "")}`)
    .join("\n");
}

export function computeCost(promptTokens, completionTokens, priceIn, priceOut) {
  if (!Number.isFinite(priceIn) || !Number.isFinite(priceOut)) return null;
  const cost = (Number(promptTokens || 0) * priceIn + Number(completionTokens || 0) * priceOut) / 1e6;
  return Math.round(cost * 1e6) / 1e6;
}

export function recordLlmUsage({ cfg, messages, replyText, apiUsage }) {
  try {
    const u = apiUsage && typeof apiUsage === "object" ? apiUsage : {};
    let promptTokens = Number(u.prompt_tokens ?? u.input_tokens);
    let completionTokens = Number(u.completion_tokens ?? u.output_tokens);
    let estimated = false;
    if (!Number.isFinite(promptTokens) || promptTokens < 0) {
      promptTokens = estimateTokens(messagesText(messages));
      estimated = true;
    }
    if (!Number.isFinite(completionTokens) || completionTokens < 0) {
      completionTokens = estimateTokens(replyText);
      estimated = true;
    }
    promptTokens = Math.round(promptTokens);
    completionTokens = Math.round(completionTokens);
    const totalTokens = promptTokens + completionTokens;
    const priceIn = Number.isFinite(cfg?.priceIn) ? cfg.priceIn : null;
    const priceOut = Number.isFinite(cfg?.priceOut) ? cfg.priceOut : null;
    const cost = computeCost(promptTokens, completionTokens, priceIn, priceOut);
    const rec = {
      at: new Date().toISOString(),
      day: dayKey(),
      provider: cfg?.provider || inferProviderId(cfg?.baseUrl),
      model: String(cfg?.model || "").slice(0, 120),
      promptTokens,
      completionTokens,
      totalTokens,
      cost,
      estimated,
    };
    const store = readUsageStore();
    addToTotals(store.totals, rec);
    if (!store.days[rec.day]) store.days[rec.day] = emptyTotals();
    addToTotals(store.days[rec.day], rec);
    store.recent.push(rec);
    if (store.recent.length > 30) store.recent = store.recent.slice(-30);
    const dayKeys = Object.keys(store.days).sort();
    while (dayKeys.length > 62) delete store.days[dayKeys.shift()];
    writeUsageStore(store);
    return rec;
  } catch {
    return null;
  }
}

export function getUsageSummary() {
  const store = readUsageStore();
  return {
    currency: "CNY",
    totals: store.totals,
    today: store.days[dayKey()] || emptyTotals(),
    recent: store.recent.slice(-8).reverse(),
    note: "只在本机记录调用时间、模型、token 数与估算费用，不保存对话内容；以厂商账单为准。",
  };
}

export function clearLlmUsage() {
  try {
    const file = llmUsageFile();
    if (fs.existsSync(file)) fs.unlinkSync(file);
    return true;
  } catch {
    return false;
  }
}

/** 给界面看的状态（永远不返回完整 API Key） */
export async function publicLlmStatus() {
  const cfg = await getLlmConfig();
  const saved = readSavedConfig();
  const local = await detectLocalOllama();
  const key = cfg.apiKey || "";
  const shownBase = cfg.baseUrl || (saved?.baseUrl ?? "");
  const external = Boolean(shownBase) && !isLocalBaseUrl(shownBase);
  const providerId = cfg.provider || saved?.provider || inferProviderId(shownBase);
  const prov = getProvider(providerId) || getProvider("custom");
  const priceIn = Number.isFinite(cfg.priceIn) ? cfg.priceIn : external ? prov?.priceIn ?? null : 0;
  const priceOut = Number.isFinite(cfg.priceOut) ? cfg.priceOut : external ? prov?.priceOut ?? null : 0;
  return {
    enabled: cfg.enabled,
    source: cfg.source,
    sourceLabel:
      cfg.source === "local"
        ? "本地模型（免费离线）"
        : cfg.source === "env"
          ? "环境变量"
          : cfg.source === "config"
            ? "自带 API Key"
            : cfg.source === "config-off"
              ? "已手动关闭"
              : "未接入",
    provider: providerId,
    providerName: prov?.name || providerId,
    baseUrl: shownBase,
    model: cfg.model || (saved?.model ?? ""),
    modelLabel: modelDisplayName(cfg.model || (saved?.model ?? "")),
    hasKey: Boolean(key),
    keyMasked: key ? `${key.slice(0, 3)}••••${key.slice(-4)}` : "",
    savedEnabled: saved ? saved.enabled : null,
    isLocal: !external,
    external,
    byok: external,
    billingMode: external ? "byok" : "local-free",
    billingLabel: external
      ? "自带 API Key · 直连服务商，费用由厂商按量收取，本软件不经手"
      : "本机模型 · 免费离线",
    priceIn,
    priceOut,
    priceNote: prov?.priceNote || "",
    consoleUrl: prov?.consoleUrl || "",
    dataLeavesDevice: Boolean(cfg.enabled && external),
    externalAck: Boolean(saved?.externalAckAt && saved?.externalAckHost === hostOf(shownBase)),
    aiLabel: AI_LABEL,
    localAvailable: local.available,
    localModel: local.model || "",
    localModelLabel: modelDisplayName(local.model || ""),
    localModels: local.models || [],
    providers: publicProviders(),
    usage: getUsageSummary(),
  };
}

/* ===== 调用（OpenAI 兼容 /chat/completions） ===== */

function schemaResponseFormat(schema, schemaName) {
  if (!schema) return null;
  return {
    type: "json_schema",
    json_schema: {
      name: String(schemaName || "lingjing_result").replace(/[^\w-]/g, "_").slice(0, 48),
      strict: true,
      schema,
    },
  };
}

/**
 * 调用模型。
 * - json: 需要 JSON 输出；若提供 schema，优先 response_format=json_schema（约束解码），
 *   服务商返回 400/422 时依次降级为 json_object、普通文本，最大化兼容性。
 * - 返回纯文本（已去掉 <think>）；解析与 schema 校验由调用方用 parseStructured 完成。
 */
export async function llmChat(
  messages,
  { json = false, schema = null, schemaName = "", timeoutMs = 45000, temperature = 0, maxTokens = 700, config = null } = {},
) {
  const cfg = config || (await getLlmConfig());
  if (!cfg.enabled || !cfg.baseUrl || !cfg.model) return null;
  const urlCheck = validateLlmBaseUrl(cfg.baseUrl);
  if (!urlCheck.ok) return null;
  const external = !urlCheck.isLocal;
  // 外部接口：发送前对手机号 / 身份证 / 银行卡 / 邮箱脱敏，尽量降低个人信息外泄风险
  const safeMessages = external ? maskMessages(messages) : messages;
  const url = `${cfg.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const baseBody = { model: cfg.model, temperature, messages: safeMessages, max_tokens: maxTokens, stream: false };

  const call = async (responseFormat) => {
    const body = responseFormat ? { ...baseBody, response_format: responseFormat } : baseBody;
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
      const strictFormat = schemaResponseFormat(schema, schemaName);
      const formats = [];
      if (strictFormat) formats.push(strictFormat);
      formats.push({ type: "json_object" }, null);
      let lastError = null;
      for (let i = 0; i < formats.length; i += 1) {
        const fmt = formats[i];
        try {
          data = await call(fmt);
          lastError = null;
          break;
        } catch (err) {
          lastError = err;
          const retryable = err?.status === 400 || err?.status === 422;
          if (!retryable || i === formats.length - 1) throw err;
        }
      }
      if (lastError) throw lastError;
    } else {
      data = await call(null);
    }
    const text = data?.choices?.[0]?.message?.content ?? data?.message?.content ?? "";
    const clean = stripThinking(text);
    // 只记 token 数与估算费用，不落盘任何对话内容
    try {
      recordLlmUsage({ cfg, messages: safeMessages, replyText: clean || String(text || ""), apiUsage: data?.usage || null });
    } catch {}
    return clean || null;
  } catch {
    return null;
  }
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
  if (!reply) return { ok: false, error: "连不上或超时，请检查地址、模型名、API Key 和网络", ms };
  return { ok: true, reply: reply.slice(0, 40), ms };
}