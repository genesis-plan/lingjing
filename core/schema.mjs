/**
 * 灵境 · 智能学伴 —— 结构化输出（JSON Schema + 本地校验）
 *
 * 为什么不用"让模型输出 JSON"口头约定：
 * 1) 本地 llama.cpp 与多数 OpenAI 兼容接口支持 response_format=json_schema，
 *    会在解码阶段约束输出，格式合法率接近 100%；
 * 2) 即使服务商不支持，也可降级到 json_object 或普通文本；
 * 3) 最终仍在本机用 validateSchema 二次校验，校验不过就退回确定性规则。
 *
 * 零依赖，纯 ESM。
 */

function stripThinkingInternal(text) {
  return String(text || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();
}

export function stripThinking(text) {
  return stripThinkingInternal(text);
}

/** 从模型回复里尽力抠出 JSON 对象（容忍 ```json 围栏与前后闲聊） */
export function parseJsonLoose(text) {
  const s = stripThinkingInternal(text).replace(/```(?:json)?/gi, "").trim();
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

function typeOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (Number.isInteger(value)) return "integer";
  return typeof value;
}

function matchesType(value, expected) {
  if (Array.isArray(expected)) return expected.some((t) => matchesType(value, t));
  const actual = typeOf(value);
  if (expected === "number") return actual === "number" || actual === "integer";
  return actual === expected;
}

/**
 * 轻量 JSON Schema 校验器（只覆盖本项目用到的关键字，足够校验结构化输出）。
 * 返回 { ok, errors }。
 */
export function validateSchema(value, schema, path = "$") {
  const errors = [];
  if (!schema || typeof schema !== "object") return { ok: true, errors };
  if (schema.type && !matchesType(value, schema.type)) {
    errors.push(`${path}: 期望 ${String(schema.type)}，实际 ${typeOf(value)}`);
    return { ok: false, errors };
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    errors.push(`${path}: 不在允许值内`);
  }
  if (typeof value === "string") {
    if (Number.isFinite(schema.minLength) && value.length < schema.minLength) {
      errors.push(`${path}: 长度小于 ${schema.minLength}`);
    }
    if (Number.isFinite(schema.maxLength) && value.length > schema.maxLength) {
      errors.push(`${path}: 长度大于 ${schema.maxLength}`);
    }
  }
  if (typeof value === "number") {
    if (Number.isFinite(schema.minimum) && value < schema.minimum) errors.push(`${path}: 小于 ${schema.minimum}`);
    if (Number.isFinite(schema.maximum) && value > schema.maximum) errors.push(`${path}: 大于 ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (Number.isFinite(schema.minItems) && value.length < schema.minItems) {
      errors.push(`${path}: 元素少于 ${schema.minItems}`);
    }
    if (Number.isFinite(schema.maxItems) && value.length > schema.maxItems) {
      errors.push(`${path}: 元素多于 ${schema.maxItems}`);
    }
    if (schema.items) {
      value.forEach((item, i) => {
        const sub = validateSchema(item, schema.items, `${path}[${i}]`);
        if (!sub.ok) errors.push(...sub.errors);
      });
    }
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!(key in value)) errors.push(`${path}.${key}: 缺少必填字段`);
      }
    }
    const props = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
    for (const [key, subSchema] of Object.entries(props)) {
      if (key in value) {
        const sub = validateSchema(value[key], subSchema, `${path}.${key}`);
        if (!sub.ok) errors.push(...sub.errors);
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in props)) errors.push(`${path}.${key}: 不允许的额外字段`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

/** 解析并校验；失败返回 { ok:false, value:null, errors } */
export function parseStructured(text, schema) {
  const value = parseJsonLoose(text);
  if (value === null || value === undefined) {
    return { ok: false, value: null, errors: ["无法解析为 JSON"] };
  }
  const check = validateSchema(value, schema);
  if (!check.ok) return { ok: false, value: null, errors: check.errors };
  return { ok: true, value, errors: [] };
}

/* ===== 本项目用到的严格 JSON Schema（所有字段 required，便于严格模式约束解码） ===== */

/** 传授追问教练：3 个追问 */
export const PROBES_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["probes"],
  properties: {
    probes: {
      type: "array",
      items: { type: "string" },
    },
  },
};

/** 学伴教练：一句/几句启发式点拨 */
export const COACH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["hint"],
  properties: {
    hint: { type: "string" },
  },
};

/** 技能库质检员：只报告明确问题 */
export const QC_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["ok", "flags", "summary"],
  properties: {
    ok: { type: "boolean" },
    flags: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["type", "message"],
        properties: {
          type: { type: "string" },
          message: { type: "string" },
        },
      },
    },
    summary: { type: "string" },
  },
};

/** 技能库编辑：对比合并主卡与新卡 */
export const MERGE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["oneLine", "steps", "pitfalls", "example", "conflicts", "note"],
  properties: {
    oneLine: { type: "string" },
    steps: { type: "array", items: { type: "string" } },
    pitfalls: { type: "array", items: { type: "string" } },
    example: { type: "string" },
    conflicts: { type: "array", items: { type: "string" } },
    note: { type: "string" },
  },
};

export const SCHEMAS = {
  probes: PROBES_SCHEMA,
  coach: COACH_SCHEMA,
  qc: QC_SCHEMA,
  merge: MERGE_SCHEMA,
};