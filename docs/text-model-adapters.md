# 文本模型接入：系列、协议与网关

2026-11-18 01:03（UTC+8）已随 `releases/20261118-agent-update` 更新助手提示词缓存接入：OpenAI 标准网关按对话发送 `prompt_cache_key`，Messages 在多轮请求中标注缓存断点，普通单次请求保持原行为。四份新增缓存回归测试纳入最终 Linux/Windows 检查；真实上游命中、计价与节省未验证，不能据此承诺费用降低。实现提交 `2095af3`，发布与条件跳过见 [部署回执](deployment-aivideo.md)。

## 后台模型目录查询（2026-11-17 已发布）

新增 `POST /api/admin/text-providers/models`，请求为 providerId（可省略）、base、key、protocol、gateway，返回 models（id/name）、truncated、notice。HTTP 层严格解码，应用层校验管理员与代看边界、地址和旧密钥复用规则，`providers/ai/catalog.go` 只读取目录。采用 [OpenAI Models API](https://developers.openai.com/api/reference/resources/models/methods/list) 的 Bearer `GET /v1/models` 和 [Anthropic Models API](https://platform.claude.com/docs/en/api/typescript/models/list) 的 `after_id` / `has_more` 分页；Messages 复用既有 x-api-key、anthropic-version，Sub2API 复用既有 Bearer 规则，不探测另一种协议，也不发推理请求。

默认客户端沿用公网 HTTPS 与 IP/重定向校验，单次 HTTP 20 秒、总计 30 秒，每页最多读取 2MiB、最多 50 页/5000 个有效去重型号。重复游标、分页上限或数量上限返回 truncated=true 与提示；无效目录、鉴权与网络错误返回可操作的固定说明，不返回原响应或 Key。空 data 数组正常返回。编辑旧连接只对完全相同的原根地址复用服务器 Key；换地址需要重新填写。请求取消后不再翻页，浏览器在换配置、收起或退出页面后丢弃过期目录回执。

接入界面可手动补充型号，不把目录缺失当作型号不可用，也不按系列名伪造全部模型。列表能访问不等于所有型号都支持所选推理协议；执行仍使用各型号的有效配置和原有能力校验。后台三步接入与价格工作台详见 [admin-model-pricing.md](admin-model-pricing.md)。

后台查询最初随 `releases/20261117-provider-setup` 发布，当次采用 1009 件后端冻结源码，没有包含随后新增的个人目录功能。后续共用目录、transport 与个人目录入口，现已于 2026-11-18 随 `releases/20261117-latest-full` 统一发布三端，冻结内容版本为 `c9117c2c98252216862dcfcafdeb01977c2ba129fc3bd326320763161075397a`。本人只读接口 `POST /api/workflows/models/catalog` 限本人同连接同地址复用 Key，不计本站费，不放宽网络安全拦截。准确范围和本轮 Linux/隔离浏览器结果见 [deployment-aivideo.md](deployment-aivideo.md)。

本文说明文本及带图对话模型的接入结构、配置方式和续轮状态处理，覆盖文本节点、辅助请求和画布智能助手。图片生成、视频、语音和 Realtime 等专用接口仍使用各自的驱动，不经过这里。

协议和参数依据 2026-11 查阅的官方文档：[OpenAI 最新模型](https://developers.openai.com/api/docs/guides/latest-model)、[迁移到 Responses](https://developers.openai.com/api/docs/guides/migrate-to-responses)、[函数调用](https://developers.openai.com/api/docs/guides/function-calling)、[Claude 模型概览](https://platform.claude.com/docs/en/models/overview)、[Claude 思考](https://platform.claude.com/docs/en/build-with-claude/thinking)、[Effort](https://platform.claude.com/docs/en/build-with-claude/effort)、[DeepSeek 思考模式](https://api-docs.deepseek.com/guides/thinking_mode/)、[New API 接口](https://docs.newapi.ai/en/docs/guide/feature-guide/user/api)、[Sub2API](https://github.com/Wei-Shaw/sub2api)。上游变更后，只需更新对应系列模块里的型号配置表。

## 模块职责

代码位于 `backend/internal/modules/workflow/providers/ai/`，都是 workflow 模块内部的子包，没有新增与 workflow 并列的业务模块。

| 目录 | 职责 |
|---|---|
| `contract/` | 共享契约：系列、协议、网关、`Settings`（可选配置）、`Endpoint`、单次调用 `Call`、续轮状态 `State`、编解码器与系列适配器接口、工具名往返与上限 |
| `transport/` | 共用网络能力：平台和用户两类客户端、超时、用户地址逐次公网校验与同主机 HTTPS 重定向、鉴权头、HTTP 状态归类（明确拒绝的状态上报为不计费）、SSE 读取 |
| `protocol/chatcompletions/` | OpenAI Chat Completions：普通与流式调用、工具往返、`reasoning_content` 续轮回传 |
| `protocol/responses/` | OpenAI Responses：`store:false` 加 `include: reasoning.encrypted_content`；保存上一轮全部输出项，下一轮原样回传，并附上 `function_call_output` |
| `protocol/messages/` | Anthropic Messages：content blocks、`tool_use` / `tool_result`；`thinking` / `redacted_thinking` 块连同 `signature` 原样保存和回传 |
| `deepseek/` | 思考开关与强度（`none/low/high/max`，兼容 `minimal/medium/xhigh`）；Chat Completions 下回传 `reasoning_content`；默认不开图片输入 |
| `openai/` | 按型号校验思考强度：Astra、6.1 Sol 不支持 `none`。Astra、6.1 Sol、6.1 Terra 在 Chat Completions 下不开放工具，需改用 Responses；GPT-6 Sol、Luna 在 Chat 下只有 `none` 时可调用工具。6.1 Sol 在 Responses 下带 `reasoning.context=all_turns` |
| `anthropic/` | 按型号区分可用的 `thinking.type`（adaptive / disabled / between_tools / enabled）与 effort 档位，并校验关闭思考时的强度限制；在 Messages 下写入 `thinking` 与 `output_config.effort` |
| `generic/` | 暂无专用适配的模型：保持原有默认能力，只发送明确配置的强度与思考字段 |
| `registry.go` | 注册表通过构造注入适配器、编解码器和客户端，按配置选出系列与协议；没有可变全局状态，也不在 `init()` 中做注册 |

各系列模块相互独立。网络与协议实现只有一份，官方接口和中转站共用。新型号沿用既有协议时，只在系列模块的型号表中加一行；新增系列时，实现 `contract.Adapter` 并在构造注册表时传入，智能助手的运行逻辑不需要任何改动。

原有门面保持不变：`Provider`（`Generate` / `GenerateWithImages`）、`ChatFromProvider`、`NewHTTPProvider`、`NewUserHTTPProvider`、`WireRequest`、`ai.OpenAIProvider` / `ai.AnthropicProvider`（现为同一执行器的别名）。

## 配置：来源、系列与协议分开

协议由配置决定，不按域名或型号名称推断。

- **上游来源**：API 地址、API Key、模型 ID。
- **系列**：DeepSeek、OpenAI、Anthropic 或通用，决定型号参数、能力和特殊兼容处理。
- **协议**：Chat Completions、Responses 或 Anthropic Messages，必须按上游实际提供的接口选择。
- **网关预设**：标准、New API、Sub2API。目前唯一的差异是 Messages 的鉴权头：Sub2API 用 `Authorization: Bearer`，其余用 `x-api-key`。
- **能力与参数**：工具、图片输入的开关覆盖，思考强度，思考模式，以及旧版 Claude 用的思考预算。

管理员服务商（`platform_text_providers` 的 JSON 配置）新增 `settings`（服务商默认值）和 `modelSettings`（按型号覆盖），都是可选字段。

本人模型沿用 `user_models` 记录，每个模型一条：

- 新增 `connectionId`、`connectionName`、`settings`（PostgreSQL 迁移 `0043_user_model_settings` 增加三列并带默认值，文件模式直接写 JSON）。
- 同一连接内的地址、Key 和网关会同步；系列、协议、能力按模型单独设置。
- 模型引用仍是 `user:<id>`，已保存画布的引用不受影响。

例如一家中转站用同一个地址和 Key，可以同时配置 `gpt-6-astra`（OpenAI · Responses）和 `claude-opus-5-5`（Anthropic · Chat Completions）。后者按 Chat Completions 编解码，不会因为型号名含 claude 就改走 Messages。

未配置时保持原有行为：

- 协议：Anthropic 官方地址走 Messages，其余走 Chat Completions。
- 系列：Anthropic 官方地址视为 Anthropic，其余视为通用。
- 能力：工具和图片都视为开启。

模型列表可以手填，不假定上游提供完整目录或能力信息，也不发付费请求去探测协议。配置无效（例如给 OpenAI 系列选 Messages，或给 Opus 5.5 关闭思考）时，在发出请求前就拒绝，不会退回其他协议。

## 续轮状态

当前 DeepSeek 专用适配支持 Chat Completions 与 Messages，Responses 组合会在外呼前明确拒绝；通用适配可以使用 Responses，但不提供 DeepSeek 专属参数规则。新增系列除了实现适配器并注册，还需声明契约中的系列枚举和配置选项，智能助手运行时无需新增系列分支。

协议要求的续接信息作为 `State` 随助手消息保存在服务器（智能助手对话的 `messages[].state`），包括：

- DeepSeek 的 `reasoning_content`；
- Responses 的输出项，含加密推理内容；
- Messages 的完整内容块，含思考签名。

处理规则：

- **只对同一协议、同一型号原样回传**。切换型号或协议后，这部分状态不回传，改按正文和工具调用重建历史；Claude 不同型号之间也不混用思考块。
- **不对外返回**。对话读取接口、结束事件都会清除状态，界面上不显示，也不写进诊断信息。
- **大小受限**。单条最多 512KB，单个对话最多 4MB，只保留最近六个用户轮次的状态。
- **旧后端兼容**。旧后端读到 `state` 字段会忽略。

## 用量与计费

- **用量不重复相加**：
  - Chat Completions 与 Responses 的输入用量已包含缓存命中部分，输出用量已包含推理 Token，不再另加；
  - DeepSeek 的 `prompt_tokens` 等于缓存命中与未命中之和；
  - Messages 的 `input_tokens` 不含缓存部分，所以输入合计为 `input + cache_creation + cache_read`；
  - 流式统计以最后一次出现的累计值为准。
- **输出上限**：按该型号实际配置的协议确定默认值和可选字段。
  - Messages 未单独设置时为 16000，只能用 `max_tokens`；
  - Chat Completions 可选 `max_tokens` 或 `max_completion_tokens`；
  - Responses 固定发送 `max_output_tokens`。
  - 各家文档都确认思考 Token 计入输出上限，所以报价封顶与实际请求一致。
- **流式结束判断**：Chat Completions 已收到结束原因时，即使缺少 `[DONE]` 也视为正常结束。用量缺失或解析不完整时，仍按原规则转入待核对。

## 上游变化时改哪里

型号表只覆盖“型号和参数范围”这一类变化，不能应对所有上游变化。按变化类型修改对应位置，并补测试：

| 上游变化 | 修改位置 | 必须补的测试 |
|---|---|---|
| 新型号、思考强度或思考模式的取值范围、默认能力变化 | 对应系列适配器（`deepseek/`、`openai/`、`anthropic/`）的型号表与校验 | 系列参数校验、`Check()` 拒绝或接受 |
| 请求体字段、鉴权头、网关差异 | 对应协议编解码器（`protocol/*`）或 `transport/` | 录制响应夹具中的请求断言 |
| 流式事件名称、事件顺序、结束信号、错误事件 | 对应协议的 `DecodeStream` | 在 `testdata/recorded/` 增加夹具，覆盖正常、截断、错误事件 |
| 用量字段含义（是否含缓存、是否含推理）、新增计费维度 | 协议的用量解析与 `meter.TokenUsage` 换算，必要时调整价格结算映射 | 计费回执测试（如 `TestMessagesProtocolBillsCachedInputTokens`）与录制夹具的用量断言 |

改动后都要经本地录制夹具与模拟服务器验证，不能用真实付费请求代替。

## 录制响应夹具

`providers/ai/testdata/recorded/` 下的 20 个夹具，是按各家官方文档的响应格式手工整理的样本（含中转站常见变体），不是真实付费调用的抓包。`recorded_test.go` 逐个检查：

- **Chat Completions**：普通、流式；中转站把用量附在结束块、不发 `[DONE]` 并带 Claude 风格缓存字段（只记录，计费按 `prompt_tokens`）；用量缺失；中途截断；多轮工具调用的参数分片合并与第二轮 `tool_calls` / `tool` 回传。
- **Responses**：普通（推理项保存为续轮状态）；带 `event:` 行的官方流式；只有 `data:` 行并带 `[DONE]` 的中转流式；`response.incomplete` 按实际用量；用量缺失；`response.failed`；未收到完成事件。
- **Messages**：普通（缓存输入计入、思考签名保存）；带 `event:` 行与 `ping` 的官方流式；Sub2API 类中转（Bearer 鉴权、省略 `content_block_stop`、用量在 `message_delta` 中重复给出）；用量缺失；流中 `error` 事件；未收到 `message_stop`。

每个用例都检查：

- 正文；
- 用量：缺失时必须是“未知”，不能按 0 结算；
- 计量回执中的协议与缓存明细；
- 续轮状态；
- 请求路径与鉴权头；
- 异常结束必须报错，且不产生成功回执。

计量回执与钱包扣费新增可选字段 `protocol`、`cacheCreationTokens`、`cacheReadTokens`，作为对账依据；旧记录没有这三项。

## 真实上游验收计划（待授权，未执行）

以下仅为计划。必须等用户另行明确授权后才能执行；未执行前，所有协议与型号组合仍标记为“未经真实上游验证”。

- **范围**：只选用户指定的少量组合，例如：
  - 1 个按 Messages 接入的 Claude 型号；
  - 1 个按 Responses 接入的 OpenAI 型号；
  - 1 个按 Chat Completions 接入的中转线路。

  每个组合写明精确型号 ID、服务商、协议与网关预设。不遍历全部模型或渠道。
- **账号**：使用专门的测试账号，充值不超过计划总额。不使用真实用户账号，也不使用管理员本人账号。
- **请求次数与上限**：
  - 每个组合最多 2 次请求：一次最短文本问答；一次只读工具续轮，用 `docs.search` 并读取一次结果后结束。
  - 输出上限设为 256。
  - 对话费用上限设为该组合两次请求的报价之和；计划总费用上限在执行前由用户确认。
- **失败处理**：任何一次失败都不换协议重发，也不自动重试；只记录状态码、本站使用记录编号和公开错误文案，排查后另行申请授权。
- **逐项核对**：
  - 使用记录中的协议、输入与输出用量、缓存明细；
  - 钱包预留报价、结算金额、可用余额与预留的变化；
  - 按价格快照重算的金额与结算金额是否一致；
  - Messages 有缓存时输入是否包含缓存；
  - 工具续轮的第二轮是否带回思考签名或推理项（只在服务器状态中检查，不导出正文）。
- **不能代替验证的情况**：模型列表查询成功、只做了一次纯文本回答，都不能视为推理或工具调用已验证。

## 测试

实现提交 `3fe7407` 已于 2026-11-17 13:02（UTC+8）发布后端、用户端和后台，版本 `releases/20261117-text-model-adapters`。线上仍用文件存储，0043 仅随包部署；未连接真实付费模型验证。发布核验、测试失败与兼容回退边界见 [deployment-aivideo.md](deployment-aivideo.md)。

提交前补充 `TestOpenAIKnownModelsAcceptMaxEffort`，确认已知 GPT-6 系列在 Responses 中发送 `reasoning.effort=max`，不被本地参数表提前拒绝。旧个人连接编辑继续保留按地址确定的旧协议，显式设置优先；仅打开表单不会改变原连接的调用方式。

- `go test ./internal/modules/workflow/providers/ai/...` 覆盖：
  - 三种协议的普通、流式和多轮工具调用；
  - 思考签名与 `reasoning_content` 的保存和回传；
  - 换型号后不回传其他型号的思考块；
  - 中转站 Chat Completions 承载 Claude 型号；
  - New API、Sub2API 的鉴权头；
  - 未配置协议时的旧规则；
  - 参数不合法时在发出请求前拒绝。
- `go test ./internal/modules/workflow/providers/models` 覆盖连接、所有权、Key 打码与同步、旧记录兼容；设置 `TEST_DATABASE_URL` 时另验证 0043 迁移和 PostgreSQL 读写。
- `internal/modules/workflow/app` 的 `TestMessagesProtocolBillsCachedInputTokens`、`TestModelSettingsChooseProtocolPerModel` 覆盖按型号选择协议后的计费。
- 自动化测试只使用模拟服务器和录制响应，不调用真实付费模型。

## 提示词缓存（2026-11-20）

`chat.Request.CacheKey` 非空时（目前只有智能助手的多轮对话）：Messages 编解码器在系统提示词（或最后一个工具定义）、上一轮末尾和请求末尾加 `cache_control: {"type":"ephemeral"}`，共 3 个断点；Responses 与 Chat Completions 仅在系列为 OpenAI 且网关为标准接口时发送 `prompt_cache_key`。单次请求不设置。缓存读写 Token 的计量与计价不变，见 [canvas-agent.md](canvas-agent.md)「提示词缓存」。
