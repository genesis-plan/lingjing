/**
 * 灵境 · 智能学伴 —— 合规护栏（产品内可验证的确定性控制项）
 *
 * 设计原则：
 *   - 先本地、后外发：默认只调用本机模型，数据不出这台电脑；改用外部接口必须显式同意 + https。
 *   - 外发前最小化：外部接口调用前对手机号、身份证、银行卡、邮箱做脱敏。
 *   - AI 内容可识别：所有大模型辅助产物带统一标识 AI_LABEL；评分 / 排期仍由确定性引擎计算。
 *   - 规则兜底：隐私、广告引流、高风险断言用确定性正则先查一遍，不依赖模型是否听话。
 *   - 输出过滤：模型生成的追问 / 点拨如命中违法有害类别，直接丢弃并退回规则文案。
 */

export const AI_LABEL = "AI 辅助生成 · 仅供参考";
export const AI_NOTICE =
  "以下内容由大模型辅助生成，可能存在错误或遗漏，请以原始技能卡、课程原文及官方信息为准；评分、掌握度与复习排期由确定性规则给出，AI 不改分。";
export const COMPLIANCE_UPDATED_AT = "2026-12-24";

/* ===== 1. 外部接口地址校验 ===== */

export function isLocalBaseUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    const host = u.hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]" ||
      host.endsWith(".localhost")
    );
  } catch {
    return false;
  }
}

/**
 * 校验 OpenAI 兼容接口地址。
 * - 空地址允许（表示未配置 / 关闭）。
 * - 只接受 http/https；地址里不能带账号密码。
 * - 本机地址（localhost / 127.0.0.1 / ::1）允许 http。
 * - 外部地址必须 https，避免 API Key 与用户内容明文传输。
 */
export function validateLlmBaseUrl(raw) {
  const url = String(raw || "").trim().replace(/\/+$/, "");
  if (!url) return { ok: true, empty: true, isLocal: true, url: "" };
  let u;
  try {
    u = new URL(url);
  } catch {
    return { ok: false, error: "接口地址不是合法网址，请填写 http(s):// 开头的地址" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return { ok: false, error: "只支持 http(s) 的 OpenAI 兼容接口地址" };
  }
  if (u.username || u.password) {
    return { ok: false, error: "接口地址里不要夹带账号密码，请把密钥填在 API Key 一栏" };
  }
  const local = isLocalBaseUrl(url);
  if (!local && u.protocol !== "https:") {
    return { ok: false, error: "外部接口必须使用 https（保护 API Key 和发送内容不被明文传输）；本机地址可用 http" };
  }
  return { ok: true, isLocal: local, url };
}

/* ===== 2. 外发前个人信息脱敏 ===== */

const RE_ID = /(?<![0-9A-Za-z])[1-9]\d{16}[\dXx](?![0-9A-Za-z])/g;
const RE_BANK = /(?<!\d)\d{16,19}(?!\d)/g;
const RE_PHONE = /(?<!\d)1[3-9]\d{9}(?!\d)/g;
const RE_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/** 对一段文本做规则脱敏：身份证、银行卡、手机号、邮箱（用于外部接口调用前） */
export function maskPII(input) {
  let text = String(input ?? "");
  if (!text) return text;
  // 身份证先处理（18 位），避免被后面的银行卡规则重复覆盖
  text = text.replace(RE_ID, (m) => `${m.slice(0, 3)}${"*".repeat(m.length - 7)}${m.slice(-4)}`);
  text = text.replace(RE_BANK, (m) => `${m.slice(0, 4)}${"*".repeat(m.length - 8)}${m.slice(-4)}`);
  text = text.replace(RE_PHONE, (m) => `${m.slice(0, 3)}****${m.slice(-4)}`);
  text = text.replace(RE_EMAIL, (m) => {
    const [name, domain] = m.split("@");
    return `${name.slice(0, 1)}***@${domain}`;
  });
  return text;
}

/** 外部接口调用前，对 messages 里每条 content 做脱敏（不改变消息结构） */
export function maskMessages(messages) {
  if (!Array.isArray(messages)) return messages;
  return messages.map((m) =>
    m && typeof m.content === "string" ? { ...m, content: maskPII(m.content) } : m,
  );
}

/* ===== 3. 模型输出的违法有害内容过滤 ===== */

const BANNED_OUTPUT = [
  { category: "赌博", re: /赌博|博彩|下注|六合彩|赌球/ },
  { category: "毒品", re: /毒品|吸毒|制毒|贩毒/ },
  { category: "暴恐/危险物品", re: /炸弹|爆炸物|制枪|枪支交易/ },
  { category: "诈骗/洗钱", re: /诈骗|刷单返利|洗钱|跑分/ },
  { category: "色情", re: /色情|裸聊|招嫖/ },
  { category: "网络攻击", re: /木马|盗号|黑客攻击/ },
  { category: "自伤", re: /自杀|轻生/ },
];

/** 模型生成的短文本（追问 / 点拨）是否包含明显违法有害类别；命中则丢弃该条 */
export function screenGeneratedText(text) {
  const s = String(text || "");
  for (const { category, re } of BANNED_OUTPUT) {
    if (re.test(s)) return { ok: false, category };
  }
  return { ok: true, category: "" };
}

/* ===== 4. 技能卡确定性风险筛查（LLM 质检前的规则兜底） ===== */

const RULE_DEFS = [
  {
    type: "隐私",
    name: "手机号",
    re: RE_PHONE,
    message: (m) => `出现疑似手机号「${m}」`,
  },
  {
    type: "隐私",
    name: "身份证号",
    re: RE_ID,
    message: (m) => `出现疑似身份证号「${m}」`,
  },
  {
    type: "隐私",
    name: "银行卡号",
    re: RE_BANK,
    message: (m) => `出现疑似银行卡号「${m}」`,
    skipIfType: "隐私",
  },
  {
    type: "隐私",
    name: "邮箱",
    re: RE_EMAIL,
    message: (m) => `出现邮箱地址「${m}」`,
  },
  {
    type: "广告",
    name: "联系方式/引流",
    re: /加我微信|加微信|微信号|威信|加V|加v|V信|vx|QQ号|QQ：|qq:|私信我|联系我|扫码加|扫一扫|二维码/gi,
    message: (m) => `出现疑似联系方式或引流词「${m}」`,
  },
  {
    type: "广告",
    name: "外部链接",
    re: /https?:\/\/[^\s，。；]+|www\.[^\s，。；]+/gi,
    message: (m) => `出现外部链接「${m.slice(0, 30)}」`,
  },
  {
    type: "风险",
    name: "医疗断言",
    re: /根治|包治|药到病除|治愈率|确诊为|每天吃[\d一二三四五六七八九十]+片|每次吃[\d一二三四五六七八九十]+片|剂量为|用量为|偏方治|抗癌/gi,
    message: (m) => `出现疑似医疗诊断/用药断言「${m}」`,
  },
  {
    type: "风险",
    name: "投资承诺",
    re: /荐股|牛股|内幕消息|保本|保收益|稳赚|必涨|翻倍收益|保证收益|零风险/gi,
    message: (m) => `出现疑似荐股或收益承诺「${m}」`,
  },
  {
    type: "风险",
    name: "绝对化承诺",
    re: /百分百|100%有效|保证成功|绝对有效|永久有效|包过|必过/gi,
    message: (m) => `出现绝对化承诺「${m}」`,
  },
];

function collectCardTexts(title, card) {
  const out = [];
  if (typeof title === "string" && title.trim()) out.push(title.trim());
  if (!card || typeof card !== "object") return out;
  for (const key of ["oneLine", "example"]) {
    if (typeof card[key] === "string" && card[key].trim()) out.push(card[key]);
  }
  for (const key of ["steps", "pitfalls"]) {
    if (Array.isArray(card[key])) {
      for (const x of card[key]) if (typeof x === "string" && x.trim()) out.push(x);
    }
  }
  return out;
}

/**
 * 确定性规则体检：扫描技能卡标题与正文中的手机号 / 身份证 / 银行卡 / 邮箱、
 * 微信 QQ 二维码链接等引流、医疗 / 投资 / 绝对化高风险断言。
 * 返回 [{ type: "隐私"|"广告"|"风险", message, rule: true }]，message 中的敏感号码已脱敏。
 */
export function ruleScreenCard({ title = "", card = {} } = {}) {
  const texts = collectCardTexts(title, card);
  const flags = [];
  const seen = new Set();
  const seenTypeName = new Set();

  for (const text of texts) {
    for (const def of RULE_DEFS) {
      // 证件/银行卡/手机号只保留一条同类型高风险命中即可，避免同一串数字被重复报三次
      if (def.skipIfType && flags.some((f) => f.type === def.skipIfType && f.rule)) continue;
      const re = new RegExp(def.re.source, def.re.flags);
      let m;
      while ((m = re.exec(text)) !== null) {
        const raw = m[0];
        if (!raw) break;
        const masked = maskPII(raw);
        const key = `${def.type}|${def.name}|${masked}`;
        if (seen.has(key)) continue;
        const typeKey = `${def.type}|${def.name}`;
        if (seenTypeName.has(typeKey) && !["手机号", "身份证号", "银行卡号", "邮箱"].includes(def.name)) continue;
        seen.add(key);
        seenTypeName.add(typeKey);
        flags.push({ type: def.type, message: def.message(masked), rule: true });
        if (flags.length >= 10) return flags;
        if (raw.length === 0) re.lastIndex += 1;
      }
    }
  }
  return flags;
}