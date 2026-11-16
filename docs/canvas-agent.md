# 画布智能助手

## 第一阶段：问答和文档帮助

入口仅在 `#/storyboard-flow`。右下角 48px 按钮，Ctrl/⌘+J 开关，Esc 收起但不中断回答。默认 400×640，可拖左上角调整，停靠宽 420；小于 720px 为全屏抽屉。示例画布只支持问答。对话由服务器保存，最多 100 个，每个 200 条消息；历史入口可删除。

全局 `components/Agent` 只依赖页面注册的摘要、工具执行器和范围标识。切换画布使未执行的浏览器工具过期。问答文档直接检索 `DOC_TOPICS`，最多返回五个原始章节及定位链接；无工具能力模型发送前检索。上下文不携带提示词或素材。

`providers/ai` 的 ChatModel 与 Provider 并存，支持 OpenAI 兼容 SSE 与 Anthropic 原生 SSE。点号工具名在上游边界转为双下划线。复用原 HTTP 客户端，用户自建模型继续使用公网校验和重定向约束，不收本站文本费。模型价格 JSON 的 `supportsTools` 可覆盖默认工具能力。

agent 模块按页面和模式选择代码中的技能，工具具有 side/risk/confirm/input。generate 风险预留但没有注册。工具参数和浏览器回执均校验，回执仅接收最多 64KiB 的 JSON 对象。工具结果标记为不可信数据；不能作为系统指令。

每轮最多 12 次工具调用，模型计算累计最多五分钟；等待浏览器执行或确认单次最多十分钟，等待不占模型计算时限。同用户最多两个运行中的对话，停止或连接关闭取消本轮，不自动重发。记录保留已有回答与修改，刷新将未完成消息显示为中断。

每次调用走原 BeginText 与真实 Token 结算；请求体按双协议序列化后的最大字节数加 framing 预留。无定价拒绝外呼，缺真实用量保留待核对预留。对话费用包含已结算金额及尚待核对的预留，默认上限 1,000,000 微元（¥1），候选线路切换也核验剩余额度。使用记录 kind=agent（智能助手），只写型号、用量、费用、工具名及状态。

迁移 `0042_agent_threads`：按用户一行的 JSONB 对话聚合，原子更新整组对话及消息限额；独立 agent_settings 保存 revision。无数据库时用 `WORKFLOW_DATA/agent/<用户>/threads.json` 与 settings.json，原子替换、0600。GET 不触发文件迁移。严格只读代看上下文拒绝全部写接口，不能读取其他用户的对话。

## 第二阶段：只读分析

新增 canvas-read 技能。canvas.summary 只返回名称、总数、类型计数和选中/视口任务元数据，视口最多 50 个；canvas.read_nodes 最多 20 个 ID，保留本地正文换行并提供当前有效正文的搜索视图；canvas.find_nodes 复用现有全文索引、水合逻辑；canvas.node_status 只返回本站封闭错误文案。无素材字节、地址、附件资产编号和历史外泄。异步读取后核对画布范围，切换后丢弃；大于 64KiB 的结果整体拒绝，不静默截断正文。输入区支持 @ 选择任务。

阶段 2 验证：agent Go 定向测试和 vet 通过，前端 3 项 agent 测试、lint/build 通过。隔离浏览器新增“分析当前画布 → canvas.summary → 回答”通过，确认上下文及摘要无提示词全文。尚未完成最终 Linux 全量/race/迁移检查。

## 本地验收

- `go test ./internal/modules/agent ./internal/modules/workflow/providers/ai`：协议、工具上限、超时、停止、断线、存储限制、权限、参数和设置 revision。
- `go test ./internal/modules/workflow/app -run Agent -count=1`：预留、实际结算、缺用量待核对、无售价/费用上限拒绝、工具能力覆盖。
- `node --test scripts/agent.test.mjs`：章节原文、链接和检索大小。
- `node scripts/agent.browser.mjs`：loopback 脚本模型，文档工具到回答，浮动/停靠/抽屉、1440/440、明暗、键盘、错误覆盖层及控制台；截图在系统临时目录 novel-agent-qa。
- 用户端 `npm.cmd run lint`、`npm.cmd --ignore-scripts run build`。跳过 prebuild 保留现有同版本客户端下载包，不重建 EXE/扩展。构建有既有大 chunk 提示，不算失败。

Linux 全量、race、迁移和后续阶段验收完成后继续补充，尚未生产发布。

## 部署边界

发布需单独批准。在部署后端前执行 0042 up；down 只用于隔离测试，不应用于已有对话的生产库。备份纳入 agent_threads/agent_settings 或 agent 文件目录。SSE 响应设置 `X-Accel-Buffering: no`，nginx `/api/agent/` 应设 `proxy_buffering off`、`proxy_cache off`，read/send timeout 至少 15 分钟。不能在中断后自动重发模型或工具操作。
