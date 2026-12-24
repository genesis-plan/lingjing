# 第三方组件与模型许可说明（Third-Party Notices）

灵境 · 智能学伴（LingJing Learning Companion）的仓库代码采用自定义非商业许可（见 `LICENSE`）。为了在本地离线运行可选的大模型增强功能，用户可自行安装以下第三方模型与推理运行时。**本仓库不打包、不分发这些模型权重或二进制文件**；它们由用户自行下载并遵守各自的许可。

| 组件 | 用途 | 许可 | 来源 | 说明 |
|---|---|---|---|---|
| Qwen2.5-3B-Instruct（GGUF，如 `qwen2.5-3b-instruct-q4_k_m.gguf`） | 当前实测推荐的本地大模型（追问 / 点拨 / 语义合并 / 质检） | Apache License 2.0 | https://huggingface.co/Qwen/Qwen2.5-3B-Instruct | 模型版权归其作者所有；使用与再分发请遵守 Apache-2.0 及模型卡条款 |
| Qwen2.5-1.5B-Instruct（GGUF） | 曾测试、因质量不足已弃用 | Apache License 2.0 | https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct | 同上；不推荐用于生产 |
| llama.cpp（含 `llama-server`） | 本地 CPU 推理运行时 | MIT License | https://github.com/ggerganov/llama.cpp | 可执行文件由用户自行下载或编译，许可文本以其仓库为准 |
| Ollama（可选替代运行时） | 本地模型管理 / OpenAI 兼容接口 | MIT License | https://github.com/ollama/ollama | 可选，不随仓库分发 |

## 使用边界提示

- 若改用其他开源/商用模型或云端 API，请自行核对其许可（尤其商用条款、署名要求、数据使用条款）及当地监管对生成式 AI 服务的要求。
- 本产品通过 OpenAI 兼容的 `/chat/completions` 调用模型；默认只访问本机 `127.0.0.1`，外部接口必须 `https`、经用户显式同意并由用户自带 API Key（BYOK）直连厂商。各模型厂商的服务条款、价格与数据处理规则以厂商官网为准，本软件不经手费用、不转售 API。
- 第三方模型生成内容可能不准确；所有 AI 辅助内容在产品界面标注「AI 辅助生成 · 仅供参考」，评分与复习排期由确定性引擎计算，不依赖模型。

最后更新：2026-12-24（v2.9.2）