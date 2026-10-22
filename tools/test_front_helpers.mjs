// 前端纯函数单测 —— 从 public/classroom.html（民国课室）里抽出纯函数真跑，不引任何依赖。
// 为什么这样做：课室页面的渲染逻辑（《课堂纪要》Markdown 渲染 / LLM 诚实文案）藏在模块脚本里，
// 一旦改坏，只有人打开浏览器才发现。这里把不依赖 DOM 与 THREE 的函数抽出来直接跑断言。
// 用法：node tools/test_front_helpers.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML = path.join(__dirname, '..', 'public', 'classroom.html');
const src = fs.readFileSync(HTML, 'utf-8');
const m = src.match(/<script type="module">([\s\S]*?)<\/script>/);
if (!m) { console.error('❌ 在 classroom.html 里找不到 <script type="module">'); process.exit(1); }
const code = m[1];

// 按大括号配对抽出一个顶层 function 声明（不依赖 AST，够用且不引依赖）
function cutFn(name) {
  const i = code.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('找不到函数 ' + name);
  let d = 0;
  for (let j = i; j < code.length; j++) {
    if (code[j] === '{') d++;
    else if (code[j] === '}') { d--; if (d === 0) return code.slice(i, j + 1); }
  }
  throw new Error('函数 ' + name + ' 大括号不配对');
}

// ⚠️ 2026-10-19：3D 课室已按用户要求彻底删除。原先测的 llmLine 只长在 3D 页，
//    民国页的等价物是 modeText / modeDetail（同一职责：诚实说明 AI 学生到底通没通）。
const NAMES = ['escapeHtml', 'mdToHtml', 'modeText', 'modeDetail'];
const exported = NAMES.map(cutFn).join('\n');

let fails = 0;
const ok = (c, msg) => { console.log((c ? '  ✅ ' : '  ❌ ') + msg); if (!c) fails++; };

// 在隔离作用域里只注入被抽出的纯函数（不碰 DOM / THREE）
const factory = new Function(exported + '\nreturn { ' + NAMES.join(', ') + ' };');
const { mdToHtml, modeText, modeDetail } = factory();

console.log('【mdToHtml】《课堂纪要》的 Markdown 渲染');
const md = [
  '# 《光合作用》课堂纪要',
  '',
  '## 一、先生讲了什么',
  '- 阳光只是**能量来源**',
  '- 叶子发黄多半是缺水',
  '',
  '## 四、还没弄明白的',
  '- 小明：为什么不能反着来',
  '',
  '> 本纪要由五名学生整理',
].join('\n');
const h = mdToHtml(md);
// ⚠️ 民国页的 mdToHtml 给标题加了 class="kai"（楷体，跟民国课室一个气质），
//    所以别断言精确的 '<h3>'——那是 3D 页的旧形状。断言"渲染成了标题且文字没丢"。
ok(/<h3[^>]*>《光合作用》课堂纪要<\/h3>/.test(h), '一级标题 → h3（带 kai 样式）');
ok(/<h3[^>]*>一、先生讲了什么<\/h3>/.test(h), '二级标题 → h3（带 kai 样式）');
ok((h.match(/<ul>/g) || []).length === 2, '两组列表各自开标签');
ok((h.match(/<\/ul>/g) || []).length === 2, '</ul> 数量匹配（不嵌套错乱）');
ok(h.includes('<li>阳光只是<b>能量来源</b></li>'), '列表项 + 粗体');
ok(h.includes('<blockquote>本纪要由五名学生整理</blockquote>'), '引用块');
ok(mdToHtml('<img src=x onerror=alert(1)>').includes('&lt;img'), 'HTML 实体转义（不注入裸标签）');
ok(mdToHtml('').trim() === '', '空字符串安全');
ok(mdToHtml(null).trim() === '', 'null 安全');
ok(mdToHtml(undefined).trim() === '', 'undefined 安全');

console.log('\n【modeText / modeDetail】AI 学生状态的诚实文案（不许谎称"真 AI 学生在场"）');
ok(modeText({ state: 'verified' }).includes('真 AI 学生在场'), 'verified → 才敢说"真 AI 学生在场"');
ok(!modeText({ state: 'unverified' }).includes('真 AI 学生在场'), 'unverified → 不宣称已就绪');
ok(modeText({ state: 'no-key' }).includes('预演'), 'no-key → 明说是预演模式');
ok(modeText({ state: 'circuit-open' }).includes('预演'), 'circuit-open → 明说是预演模式');
ok(modeText(null).length > 0, 'null 不抛错');
ok(modeText(undefined).length > 0, 'undefined 不抛错');
ok(modeDetail({ state: 'no-key' }).includes('未配置'), 'modeDetail：no-key → 明说没配密钥');
ok(modeDetail({ state: 'circuit-open', reason: '额度用尽' }).includes('额度用尽'), 'modeDetail：circuit-open → 带上真实原因');
ok(modeDetail({ state: 'verified', model: 'X' }).includes('X'), 'modeDetail：verified → 带上模型名');
ok(modeDetail(null).length > 0, 'modeDetail null 不抛错');

console.log('\n' + (fails ? fails + ' 项未通过 ❌' : '全部通过 ✅'));
process.exit(fails ? 1 : 0);
