# 灵境 LingJing

[![License](https://img.shields.io/badge/license-非商业免费%20%2F%20商业须书面授权-blue)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522-brightgreen)](docs/02-使用指南.md)
[![Deps](https://img.shields.io/badge/dependencies-0-brightgreen)](docs/04-技术参考.md)
[![Core](https://img.shields.io/badge/core-%E7%A1%AE%E5%AE%9A%E6%80%A7%20%2F%20%E9%9D%9E%20LLM%E5%86%B3%E7%AD%96-green)](docs/03-设计思想.md)

> **一间虚拟课室：人类给 AI 上课，AI 当一面镜子。**
> 人讲 → AI 多角追问 → 人答 → **人自判** → 带走你的思考、盲区与总结。

**English web version (no install, BYO-key):** <https://github.com/genesis-plan/lingjing/lingjing-en/> — three personal uses: self-learner comprehension checks, a private knowledge library, your own experience made queryable. No signup; your API key stays in your browser and is never sent to any server ([BYO-key app](https://github.com/genesis-plan/lingjing/lingjing-en/llm-byo.html)). Works with free models (OpenRouter free tier).

**角色契约**：人类是体验者（也是传授者），AI 是激发者；**AI 不学习、不评分、不判定，判定权永远归人。**
这不是产品态度，是**架构不变量**——世界模型 `World = ⟨S, R, M, T⟩` 里根本不存在「学生 → 分数」这条边。

| | 说明 |
|---|---|
| **是** | 一间可以本机跑起来的虚拟课室；一名 AI 学生（**一面镜子** · 小明）按七类探测追着你问；课后给你「他问的 / 你答的」逐条并排清单 |
| **不是** | 答疑机器人（它不答问）、评分 / 考核工具、知识库检索、情感陪伴产品，也不是公网可用的多租户服务 |

---

## 30 秒上手

**① 跑起来（零依赖，Node 22+）**

```bash
git clone https://github.com/genesis-plan/lingjing.git
cd lingjing
node server.js          # → http://localhost:8080
```

浏览器打开 <http://localhost:8080>（2D 课室）或 <http://localhost:8080/classroom3d.html>（3D 课室，Three.js 已本地化，离线可用）。
再点 **`/`** 上的输入框，讲一段你熟悉的东西——课就开始。

> **不配任何密钥也能跑**：走确定性兜底语料，流程完整、体验降级、**全程零外发**。

**② 想让 AI 学生说人话（可选，须自带 key）**

```bash
# 默认硅基流动（国内，数据不出境）；须自带 key
LINGJING_LLM_PROVIDER=siliconflow LINGJING_SILICONFLOW_KEY=xxx node server.js

# 或换其他境内提供商
LINGJING_LLM_PROVIDER=zhipu LINGJING_ZHIPU_KEY=xxx node server.js

# 仅当你明确要用境外 OpenRouter 时才指定（课堂文本将出境，须自担合规）
LINGJING_LLM_PROVIDER=openrouter LINGJING_OR_KEY=sk-or-v1-xxx node server.js

# 或换境内提供商（数据不出境）
LINGJING_LLM_PROVIDER=zhipu       LINGJING_ZHIPU_KEY=xxx       node server.js
LINGJING_LLM_PROVIDER=siliconflow LINGJING_SILICONFLOW_KEY=xxx node server.js
LINGJING_LLM_PROVIDER=deepseek    LINGJING_DEEPSEEK_KEY=xxx    node server.js
```

**③ 看真实测试基线**

```bash
node tools/test_questioning.mjs     # 提问引擎（确定性提问规格）
node tools/test_reflection.mjs      # 双稿制反思引擎
node tools/test_weakpoint.mjs       # 薄弱点定位层（跨场景必不同）
node tools/test_p0_wiring.mjs       # 盲区环端到端接线
```

完整 23 个测试的分类、依赖与真实通过数见 [02 · 使用指南](docs/02-使用指南.md#五测试与真实基线)。

---

## 能力边界（诚实声明）

| 维度 | 说明 |
|---|---|
| **判定** | 不做。任何"你答到了没有 / 学生懂没懂"的自动判定都**已被主动删除**（曾经实装过，标定发现是噪声） |
| **学生的"理解度"** | 不存在这个量。我们不知道一个 AI 学生有没有"悟"（它没有脑子），所以从不声称知道 |
| **AI 学生人数** | **1 名**（一面镜子）。2026-09-18 由"5 名学生分角色"改为一名——要的是照出缝的镜子，不是一群角色 |
| **提问由谁决定** | **确定性层**决定"问什么、钉哪个口子"（薄弱点定位 + 提问规格）；LLM 只当"嗓音"负责把它说出口 |
| **依赖** | 零第三方依赖（只用 Node 内置模块与浏览器标准 API） |
| **数据** | 不留账号、不留手机号；课堂世界落 `sessions/`（已 gitignore）；配了 LLM 才外发文本，可切境内提供商或完全不配 |
| **部署** | 自托管（本机 / 内网）。**无账号、无鉴权、无公网服务**；公网运营前须过合规清单（见 [06](docs/06-许可与合规.md)） |
| **验证** | `tools/` 下 23 个自动化测试；**无 CI**（改动无自动守护，见 [07](docs/07-版本管理.md)） |

**不承诺**：AI 学生问出的话一定切中要害；任何"教育效果"。研究引用是我们的**设计依据**，不是"已达到该效果"的证据。

---

## 灵境 MCP · 给 AI Agent 的课室

灵境除了本机网页课室，现已打包成 **MCP stdio server**（`lingjing-classroom-mcp`）——让任何支持 MCP 的 AI Agent / 编排器直接调用这间"课室"：人（或 Agent）讲授，灵境当学生追问，返回盲区与总结。

**特性**：确定性引擎，**无需 LLM、无需联网、可离线复现**；fail-closed（无效会话直接报错）。与网页课室共享同一套"七类认知盲区"判定逻辑，但**不经过 LLM 嗓音层**，纯本地可复现。

**一键接入（agents `npx` 即用）**

```bash
npx lingjing-classroom-mcp
```

单网关工具 `lingjing`：`action` ∈ `start_session`（开课）→ `teach`（讲授 + 苏格拉底追问）→ `reflect`（七维盲区 + 总结 + 卡片）→ `close_session`（收尾并清理）。完整用法见 [`mcp/README.md`](mcp/README.md)。

**发现 / 分发**

| 渠道 | 状态 |
|---|---|
| 官方 MCP Registry | `io.github.genesis-plan/lingjing` v1.0.2（active · isLatest） |
| npm | [`lingjing-classroom-mcp`](https://www.npmjs.com/package/lingjing-classroom-mcp) @1.0.2 |
| Glama / HiMCP / LobeHub | 待自动收录（本仓已含 `server.json`，目录爬到即显） |

> 包源码在 [`mcp/`](mcp/)；Registry 条目与 npm 包版本一致。许可同本仓 UNLICENSED（商用须书面授权）。

---

## 文档

| 文档 | 内容 |
|---|---|
| [01 · 产品作用](docs/01-产品作用.md) | 它是什么、给谁用、为什么不评分、能力与边界、对外口径红线 |
| [02 · 使用指南](docs/02-使用指南.md) | 自托管上手、HTTP 接口、环境变量、LLM 配置、测试真实基线、常见问题 |
| [03 · 设计思想](docs/03-设计思想.md) | 角色契约、盲区照见反思环、理论依据、**试过并删掉的东西**、防漂移红线 |
| [04 · 技术参考](docs/04-技术参考.md) | 模块表、薄弱点定位层、提问引擎、双稿制反思、世界模型、LLM 接入、测试体系、已知问题 |
| [05 · 应用场景](docs/05-应用场景.md) | 七类场景（经验萃取 / 费曼自测 / 团队交接 / 教学训练 / 专家访谈 / 研究对照 / 部署形态）与误用清单 |
| [06 · 许可与合规](docs/06-许可与合规.md) | 授权现状（UNLICENSED）、数据实践与出境提示、公网运营前必须补的清单 |
| [07 · 版本管理](docs/07-版本管理.md) | 当前无版本号体系的原因、建议约定、发布一致性清单、兼容性承诺 |
| [08 · 项目历史](docs/08-项目历史.md) | 从物理定律学习到虚拟课室的完整沿革，含被推翻的方向与被删除的功能 |
| [09 · 数学框架](docs/09-数学框架.md) | 设计期统一数学框架（灵境照见代数）——归档文档，实现以 04 为准 |
| [10 · 方法论基座](docs/10-方法论基座.md) | 盲区照见反思环的方法论展开与证据基座——归档文档，实现以 04 为准 |

---

## 结构

```
server.js            极简 HTTP 服务（SSE 流式课堂 + 静态资源 + 安全护栏）
teacher.js           课堂编排：探针调度（薄弱点定向优先 + 轮转兜底）、纪要、finalize
teaching.js          纯数学模型：薄弱点定位层 detectWeakPoints + 七类探测策略库
questioning.js       TCMQ 确定性提问引擎（只产出"问句规格"，不产出文字）
llm.js               LLM 连接器：多提供商 + 降级链 + 按功能组合管线
world.js             世界模型 ⟨S,R,M,T⟩（公理3：人类＝外部输入；无"学生→分数"边）
retention.js         匿名留存埋点（只给离线脚本读，绝不进用户屏幕）
public/              课室前端（2D/3D）、双稿制反思、课后总结、跨课知识库、课前生产性失败
tools/               23 个自动化测试 + 辅助脚本
docs/                主题文档（本表）
mcp/                 灵境 MCP stdio 包源码（给 AI Agent 的课室，见上）
server.json          官方 MCP Registry 清单（目录/Glama/HiMCP 自动发现用）
```

---

## 许可（摘要）

**非商业免费 + 商业须书面授权**（详见 [LICENSE](LICENSE)，**不是开源协议**）：

- **非商业用途免费**：个人学习 / 研究 / 教学 / 评测；非营利组织与教育机构内部使用；年营收 ≤ 100 万元的团队内部评估（同时运行实例 ≤ 3 个）。**clone 到本地、用自己的模型密钥自托管运行，属于这一条**，不需要申请。须保留版权与许可声明。
- **商业用途须事先取得书面授权**：以营利为目的的产品 / 服务 / 业务；以本软件对外提供付费培训、企业内训；通过 SaaS / 云 / API 对外提供能力（无论是否收费）；集成嵌入商业发行物；再分发 / 转授权 / 对外托管。
- 「灵境 / LingJing」为版权方商标，本许可不授予商标使用权。

完整条款见 [LICENSE](LICENSE)。

---

## 商业授权怎么申请

个人学习、研究、教学、评测，非营利组织与教育机构内部使用，以及年营收 ≤ 100 万元团队仅限内部评估（实例 ≤ 3 个），均属免费范围，不用走下面的流程。

需要商用（用于营利产品、对外提供能力、嵌入商业发行物、再分发或托管）时：

1. 发邮件到 **553420544@qq.com**（或在本仓库开 issue），说明公司或产品名称、使用场景、部署方式（托管 / 私有化）、预计用户量或调用量、是否对外分发。
2. 我们回复对应档位（团队版 / 企业版 / 旗舰版）、授权范围与书面报价。
3. 确认后签署《商业授权合同》（支持电子签），对公转账，开具「软件授权费 / 技术服务费」发票。

收款只走对公账户，不使用个人收款码。

---

## 联系

- 授权 / 反馈：553420544@qq.com（亦可用仓库 Issues）
- 版权方：广州红尘灵境（太白 / 邓其聪）
