# 灵境 · 智能学伴 MCP

MCP stdio server，零依赖、本地运行。给任何支持 MCP 的 Agent / 编排器一个「学伴」：

- 学：`lingjing_next` 取下一课（到期复习优先；否则 Thompson 采样选新课）
- 讲：`lingjing_explain` 学习者用自己的话复述 → 返回盲区报告，并更新 BKT 掌握度 + FSRS 复习计划
- 报：`lingjing_report` 学习者总报告

## 启动

```bash
node mcp/lingjing-classroom-mcp.js
```

在 MCP 客户端里配置（stdio）即可；数据默认落在 `data/learners/<learner_id>.json`，可用 `LINGJING_DATA_DIR` 改目录。

## 工具

### `lingjing_next`
```json
{ "learner_id": "default" }
```
返回：`{ reason, lesson: { id, day, title, hook, goal, minutes, teach, practice }, overall }`

### `lingjing_explain`
```json
{
  "learner_id": "default",
  "lesson_id": "01-guahao",
  "explanation": "挂号要先选对科室，拿不准就问导诊台；要带身份证或医保卡……",
  "confidence": 2
}
```
返回：`score / covered / missing / probes / misconceptions / mastery / nextReviewInDays / summary`

### `lingjing_report`
```json
{ "learner_id": "default" }
```

## 设计

- **BKT**：`pKnown` 掌握度（Corbett & Anderson, 1995）
- **FSRS**：`stability / difficulty / due` 复习调度（FSRS-5 默认权重的简化实现）
- **Thompson 采样**：Beta-Bernoulli 后验，选下一门新课
- **确定性盲区评估**：要点覆盖 + 复述充分度 + 结构化连接词，不依赖第二个大模型
- **零外发**：不配 LLM 也能完整跑；学习记录只在本地