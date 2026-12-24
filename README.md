# 灵境 · 智能学伴（LingJing Learning Companion）

> **给 18 岁以上每一个想学真东西的人的 AI 学伴：不是给答案，而是让你把学到的东西讲给 AI 听；你会的，也可以反过来教给学伴。**
>
> 两个入口，同一件事——用自己的话讲清楚：
> **学习技能**：看一课 → 讲一遍 → 被追问 → 拿盲区报告 → 按遗忘曲线再回来。
> **传授你的技能**：把你会的讲给学伴听 → 它检查五个维度、追问缺口 → 从你的原话里摘出一张技能卡。
> **技能广场（人传人）**：你的技能卡能变成别人可学的微课——一段 `LJ1-` 口令发给朋友，他粘贴就能学、学完讲一遍照样拿盲区报告。

[![Node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen)](package.json)
[![Deps](https://img.shields.io/badge/dependencies-0-brightgreen)](package.json)
[![Tests](https://img.shields.io/badge/tests-8%20passing-green)](tests/core.test.mjs)
[![Policy](https://img.shields.io/badge/%E5%8D%81%E4%BA%94%E4%BA%94-%E6%99%BA%E8%83%BD%E5%AD%A6%E4%BC%B4%20%2F%20%E7%BB%88%E8%BA%AB%E5%AD%A6%E4%B9%A0-blue)](docs/00-最高水平规划.md)

> 2026-12-24 起，本仓库从旧版「AI 课室」（人给 AI 上课）**整体重构**为「智能学伴」：面向 **18 岁以上成年人**的 AI 学习闭环。
> 十五五纲要专栏 10 明确写着「创新智能学伴、智能教师等教学模式，深化精准教学、个性化学习、智能辅导等应用」——这个仓库就是把它做成一个具体产品。

---

## 30 秒跑起来（零依赖，Node 20+）

```bash
node server.js          # → http://127.0.0.1:8080
```

浏览器打开后先选一条路：

- **学习技能**：看今天的课 → 点「学完了，我来讲给学伴听」→ 用自己的话讲（可语音）→ 收盲区报告 → 按 FSRS 计划复习。
- **传授你的技能**：给技能起个名 → 用自己的话讲给学伴听（可语音）→ 学伴按五个维度打分、追问缺口、从原话摘出技能卡 → 存在「我的学习」里。
- **技能广场**：把一张技能卡生成 `LJ1-` 口令发给朋友 → 朋友粘贴导入 → 点「学这张卡」看讲义 → 讲给学伴听 → 同样拿盲区报告、按 FSRS 排复习（学的是别人的原话，不经过任何服务器）。

不用 `npm install`，不用 API key，不用联网，不上传任何数据（学习档案在 `data/learners/`）。

```bash
npm test                # 核心引擎 + 内容完整性 + 传授评估 + 技能广场测试（8 个测试）
npm run demo            # 命令行走一遍完整学习闭环
npm run mcp             # MCP stdio server（给 Claude/Cursor/WorkBuddy 等调用）
```

---

## 给谁用

| 人群（18+，不设上限） | 典型问题 |
|---|---|
| 大学生 / 应届生 | 课听了、视频刷了，合上就忘；面试、写邮件、做表没人教 |
| 职场新人（1–5 年） | 学了不会用，用的时候讲不出来；怕被 AI 替代 |
| 转行者 / 新市民 / 灵活就业者 | 社保、公积金、租房合同、个税——没人系统讲 |
| 40+ 再学习者、银发人群 | 想学 AI 不掉队，需要大字、慢节奏、不嫌你笨的学伴 |

> 本产品只面向 18 岁及以上成年人；不做 K12、不做未成年人。

---

## 它是什么 / 不是什么

| | 说明 |
|---|---|
| **是** | 18+ 的「学-讲-问-报-复」闭环：7 天成年人生存课（挂号、缴费、防骗、拍视频、问医生、查社保、让 AI 写东西）+ 向 100 节扩的课程 |
| **是** | 另一条路「传授你的技能」：把你会的讲给学伴听，它按是什么 / 怎么做 / 容易错 / 为什么 / 举例五个维度评估、追问缺口，从你的原话摘出一张技能卡（`core/teach.mjs` + `POST /api/teach`） |
| **是** | 一个可解释的掌握度 + 复习调度引擎：BKT 掌握度、FSRS 复习、Thompson 采样选课、确定性盲区评分 |
| **是** | 一个本地网页 + 一个 MCP server（`lingjing_next` / `lingjing_explain` / `lingjing_report`） |
| **不是** | 答疑机器人、泛聊天陪伴、K12 提分工具、医疗/投资建议 |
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

## 两个入口

| 入口 | 你做什么 | 学伴做什么 | 接口 |
|---|---|---|---|
| **学习技能** | 看 3–5 分钟一课 → 用自己的话讲 | 按课程要点评盲区、更新 BKT / FSRS、排下一次复习 | `POST /api/explain` |
| **传授你的技能** | 给技能起名 → 把自己会的讲给学伴听 | 五个维度查缺口、给追问、从原话摘出「一句话 / 关键步骤 / 避坑提醒 / 例子」技能卡 | `POST /api/teach` |
| **技能广场** | 分享 / 导入一张技能卡，学别人的卡再讲一遍 | 技能卡 → 微课（要点从原话切关键词）；复述照样算 BKT / FSRS / 盲区报告；口令本地编解码、不经服务器 | `GET /api/market` · `POST /api/market/import` · `GET /api/market/share` · `POST /api/market/explain` |

传授技能同样是确定性规则评估（不调大模型、可复现）：步骤、避坑、例子都从用户原话里摘，不编造；传授记录计入连续学习天数，显示在「我的学习」里。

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
│   ├── teach.mjs             # 传授技能评估（五维 + 追问 + 技能卡）
│   ├── market.mjs            # 技能广场：技能卡→微课、LJ1- 分享口令、关键词切分
│   ├── engine.mjs            # 选课 / 提交讲解 / 总报告
│   └── store.mjs             # 本地 JSON 学习档案
├── content/lessons/*.json    # 7 天成年人生存课（可继续加课）
├── public/                   # 大字低门槛网页（index/app/style）
├── mcp/                      # MCP stdio server
├── scripts/demo.mjs          # 命令行演示
├── tests/core.test.mjs       # node:test 单元测试
└── docs/
    ├── 00-最高水平规划.md     # 产品、市场、政策、架构、路线图
    ├── 01-数学模型与算法.md   # BKT / FSRS / Thompson / rubric 公式
    ├── 02-内容体系.md         # 课程 JSON schema + 100 节地图
    └── 03-产品形态与合规边界.md # 纯本地工具 / 小程序 / 网站等形态与备案边界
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

- **Phase 0（本仓库 v2.3.0）**：引擎 + 7 课 + 大字网页双入口（学习技能 / 传授你的技能）+ 技能广场（人传人微课、LJ1- 分享口令）+ 顶部返回键 + MCP + 测试 + 规划。
- **Phase 1（1–4 周）**：30 人 7 天体验营；Brier 自校准；学习报告图片导出；21 课（加简历/面试、Excel、写邮件、租房合同、公积金）。
- **Phase 2（2–3 月）**：100 课；微信小程序/分享；高校、职校、企业班级版 + 教师端；接入灵数。
- **Phase 3（6–12 月）**：10 个合作点、1000+ 学员；开放课程格式；发布「18+ 成人学习盲区」数据白皮书。

详见 [docs/00-最高水平规划.md](docs/00-最高水平规划.md)。

---

## 许可

见 [LICENSE](LICENSE)。非商业免费；商业使用须书面授权。