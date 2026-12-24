# 灵境 · 智能学伴（LingJing Learning Companion）

> **给 50+ 中国老人的 AI 学伴：不是给答案，而是让他们把学到的东西讲给 AI 听。**
>
> 学一点 → 讲一遍 → 被追问 → 拿盲区报告 → 按遗忘曲线再回来。

[![Node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen)](package.json)
[![Deps](https://img.shields.io/badge/dependencies-0-brightgreen)](package.json)
[![Tests](https://img.shields.io/badge/tests-6%20passing-green)](tests/core.test.mjs)
[![Policy](https://img.shields.io/badge/%E5%8D%81%E4%BA%94%E4%BA%94-%E6%99%BA%E8%83%BD%E5%AD%A6%E4%BC%B4%20%2F%20%E9%93%B6%E5%8F%91%E7%BB%8F%E6%B5%8E-blue)](docs/00-最高水平规划.md)

> 2026-12-24 起，本仓库从旧版「AI 课室」（人给 AI 上课）**整体重构**为「智能学伴」：面向 50+ 的 AI 学习闭环。
> 十五五纲要专栏 10 明确写着「创新智能学伴、智能教师等教学模式，深化精准教学、个性化学习、智能辅导等应用」——这个仓库就是把它做成一个具体产品。

---

## 30 秒跑起来（零依赖，Node 20+）

```bash
node server.js          # → http://127.0.0.1:8080
```

浏览器打开后：看今天的课 → 点「学完了，我来讲给学伴听」→ 用自己的话讲（可语音）→ 收盲区报告 → 按 FSRS 计划复习。

不用 `npm install`，不用 API key，不用联网，不上传任何数据（学习档案在 `data/learners/`）。

```bash
npm test                # 核心引擎 + 内容完整性测试（6 个测试）
npm run demo            # 命令行走一遍完整学习闭环
npm run mcp             # MCP stdio server（给 Claude/Cursor/WorkBuddy 等调用）
```

---

## 它是什么 / 不是什么

| | 说明 |
|---|---|
| **是** | 50+ 的「学-讲-问-报-复」闭环：7 天体验营（挂号、缴费、防骗、拍视频、问医生、查养老金、让 AI 写东西）+ 7 节以后继续扩的 100 节课 |
| **是** | 一个可解释的掌握度 + 复习调度引擎：BKT 掌握度、FSRS 复习、Thompson 采样选课、确定性盲区评分 |
| **是** | 一个本地网页 + 一个 MCP server（`lingjing_next` / `lingjing_explain` / `lingjing_report`） |
| **不是** | 答疑机器人、通用聊天陪伴、K12 提分工具、医疗/投资建议 |
| **不是** | 大模型打分器：**不用第二个大模型当裁判**；评分由确定性 rubric 给出，可复现、可审计 |

---

## 学习闭环

```
学（3–5 分钟，一课一个动作）
  ↓
讲（不背原文、不露要点答案；文字或语音，用自己的话）
  ↓
问（学伴按没讲到的要点给 3 个追问）
  ↓
报（讲到了什么 / 还差什么 / 误区 / 掌握度估计 / 下一次复习日期）
  ↓
复（FSRS 按遗忘曲线排期；到期先复习，再学新课）
```

---

## 用了哪些成熟算法（组合，不原创）

| 模块 | 算法 | 来源 | 代码 |
|---|---|---|---|
| 掌握度 | Bayesian Knowledge Tracing（BKT） | Corbett & Anderson, 1995 | `core/bkt.mjs` |
| 复习调度 | FSRS-5 简化实现（稳定度/难度/可提取性） | open-spaced-repetition / FSRS | `core/fsrs.mjs` |
| 选下一课 | Thompson 采样（Beta-Bernoulli 后验） | Thompson, 1933 | `core/bandit.mjs` |
| 盲区评分 | 要点覆盖 + 复述充分度 + 结构词 − 误区 | 确定性 rubric | `core/rubric.mjs` |
| 先修图 | DAG + 阈值 0.6 | 图算法 | `core/engine.mjs` |
| 自校准/难度校准 | Brier 分数、Elo/IRT | 公开文献 | 路线图 Phase 1/2 |

详细公式与参数：[docs/01-数学模型与算法.md](docs/01-数学模型与算法.md)

---

## 目录

```
.
├── server.js                 # 零依赖本地网页服务（127.0.0.1:8080）
├── core/
│   ├── bkt.mjs               # BKT 掌握度
│   ├── fsrs.mjs              # FSRS-lite 复习调度
│   ├── bandit.mjs            # Thompson 采样
│   ├── rubric.mjs            # 盲区评估（确定性）
│   ├── engine.mjs            # 选课 / 提交讲解 / 总报告
│   └── store.mjs             # 本地 JSON 学习档案
├── content/lessons/*.json    # 7 天体验营课程（可继续加课）
├── public/                   # 50+ 适老大字网页（index/app/style）
├── mcp/                      # MCP stdio server
├── scripts/demo.mjs          # 命令行演示
├── tests/core.test.mjs       # node:test 单元测试
└── docs/
    ├── 00-最高水平规划.md     # 产品、市场、政策、架构、路线图
    ├── 01-数学模型与算法.md   # BKT / FSRS / Thompson / rubric 公式
    └── 02-内容体系.md         # 课程 JSON schema + 100 节地图
```

---

## MCP（给 Agent 用）

```bash
node mcp/lingjing-classroom-mcp.js
```

工具：

- `lingjing_next`：取下一课（到期复习优先，否则 Thompson 采样选新课；不提前泄露要点）
- `lingjing_explain`：提交复述 → 盲区报告 + 更新 BKT/FSRS
- `lingjing_report`：学习者总报告

详见 [mcp/README.md](mcp/README.md)。

---

## 怎么加课

在 `content/lessons/` 放一个新的 JSON（格式见 [docs/02-内容体系.md](docs/02-内容体系.md)）→ `npm test` → 自动出现在选课里，无需改代码。

## 路线图

- **Phase 0（本仓库 v2.0.0）**：引擎 + 7 课 + 大字网页 + MCP + 测试 + 规划。
- **Phase 1（1–4 周）**：30 人 7 天体验营；Brier 自校准；学习报告图片导出；21 课。
- **Phase 2（2–3 月）**：100 课；微信小程序/分享；老年大学与社区班白标 + 教师端；接入灵数。
- **Phase 3（6–12 月）**：10 个合作点、1000+ 学员；开放课程格式；发布银发 AI 学伴数据白皮书。

详见 [docs/00-最高水平规划.md](docs/00-最高水平规划.md)。

---

## 许可

见 [LICENSE](LICENSE)。非商业免费；商业使用须书面授权。