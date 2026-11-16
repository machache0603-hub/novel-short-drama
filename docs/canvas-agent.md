# 画布智能助手

## 第一阶段：问答和文档帮助

入口仅在 `#/storyboard-flow`。右下角 44px 按钮，Ctrl/⌘+J 开关，画布命令窗口（Ctrl/⌘+K）的“智能助手”也可打开（窗口事件 `mojian-agent-open`），Esc 收起但不中断回答。浮动时为 16:9（可改 21:9）横向窗口，默认 880×495，按住标题栏拖动、拖右下角按比例缩放；停靠时覆盖在画布右侧（不挤占画布），默认宽 420，可拖左边缘在 360～560 调整。偏好记在 `mojian-agent-docked`、`mojian-agent-dock-width`、`mojian-agent-float`、`mojian-agent-ratio`。小于 720px 为全屏抽屉。界面结构见下文「界面重构」与「浮动窗口与覆盖式停靠」。示例画布只支持问答。对话由服务器保存，最多 100 个，每个 200 条消息；历史入口可删除。

全局 `components/Agent` 只依赖页面注册的摘要、工具执行器和范围标识。切换画布使未执行的浏览器工具过期。问答文档直接检索 `DOC_TOPICS`，最多返回五个原始章节及定位链接；无工具能力模型发送前检索。上下文不携带提示词或素材。

`providers/ai` 的 ChatModel 与 Provider 并存，支持 OpenAI 兼容 SSE 与 Anthropic 原生 SSE。点号工具名在上游边界转为双下划线。复用原 HTTP 客户端，用户自建模型继续使用公网校验和重定向约束，不收本站文本费。模型价格 JSON 的 `supportsTools` 可覆盖默认工具能力。

agent 模块按页面和模式选择代码中的技能，工具具有 side/risk/confirm/input。generate 风险预留但没有注册。工具参数和浏览器回执均校验，回执仅接收最多 64KiB 的 JSON 对象。工具结果标记为不可信数据；不能作为系统指令。

每轮最多 12 次工具调用，模型计算累计最多五分钟；等待浏览器执行或确认单次最多十分钟，等待不占模型计算时限。同用户最多两个运行中的对话，停止或连接关闭取消本轮，不自动重发。记录保留已有回答与修改，刷新将未完成消息显示为中断。

每次调用走原 BeginText 与真实 Token 结算；请求体按双协议序列化后的最大字节数加 framing 预留。无定价拒绝外呼，缺真实用量保留待核对预留。对话费用包含已结算金额及尚待核对的预留，默认上限 1,000,000 微元（¥1），候选线路切换也核验剩余额度。使用记录 kind=agent（智能助手），只写型号、用量、费用、工具名及状态。

迁移 `0042_agent_threads`：按用户一行的 JSONB 对话聚合，原子更新整组对话及消息限额；独立 agent_settings 保存 revision。无数据库时用 `WORKFLOW_DATA/agent/<用户>/threads.json` 与 settings.json，原子替换、0600。GET 不触发文件迁移。普通只读上下文拒绝写接口。管理员代看按本轮确认的规则使用已验证管理员本人的模型、余额和对话，并强制 ask；被查看用户的数据和账务仍只读。

## 第二阶段：只读分析

新增 canvas-read 技能。canvas.summary 只返回名称、总数、类型计数和选中/视口任务元数据，视口最多 50 个；canvas.read_nodes 最多 20 个 ID，保留本地正文换行并提供当前有效正文的搜索视图；canvas.find_nodes 复用现有全文索引、水合逻辑；canvas.node_status 只返回本站封闭错误文案。无素材字节、地址、附件资产编号和历史外泄。异步读取后核对画布范围，切换后丢弃；大于 64KiB 的结果整体拒绝，不静默截断正文。输入区支持 @ 选择任务。

阶段 2 验证：agent Go 定向测试和 vet 通过，前端检索与只读工具测试、lint/build 通过。隔离浏览器新增“分析当前画布 → canvas.summary → 回答”通过，确认上下文及摘要无提示词全文。最终 Linux 全量/race/迁移结果见下方验收表。

## 第三阶段：预览与编辑

canvas-edit 仅在 operate 注册 canvas.apply_commands（edit / client / always），没有任何 generate 工具。支持 create_node/update_node/connect/disconnect/delete_nodes/group/arrange/focus/select；新任务的临时 id 可供同组后续命令引用。字段白名单禁止素材/凭据/账务字段和未知操作，服务器与浏览器均校验。

命令总线只通过页面宿主调用原有创建、改标题/正文/参数、连线/断线、分组与整理函数。预校验复用 connectCanvasNodes、disconnectReferenceSource、editableInputPatch、videoParameterError 和 imageParameterView。应用前提交编辑器草稿；预览后图或草稿有变化则拒绝，必须重新预览。只读、样式示例、运行/上传阶段和只读展示块禁止修改；超过十个任务的删除需再点确认。较保守地在当前画布有生成时暂停整组修改，避免运行中结构变化。

useWorkflowGraph 新增事务边界：所有同步改动（含整理内部的 view edit）只记录一个带标识的 EditStep，异常整组回退。助手事务额外记录视角及任务/连线选择快照；只执行 focus/select 也可一步撤销和重做，普通手工编辑仍按原规则记历史。卡片撤销只允许回退自己的最近一步，后续用户编辑不被误撤销；保存仍调用原 doSave 队列，失败保留未保存提示。生成和账务不属于编辑历史。

阶段 3 验证：命令校验、预览无副作用、真实历史一步撤销/重做、事务失败回退、编辑器草稿冲突、只读/运行锁、删除二次确认通过；原编辑历史六项回归通过。隔离浏览器实际运行“更新正文和标题＋新建任务＋连接＋分组＋整理 → 预览 → 应用 → 卡片撤销 → 两次自动保存”，整组恢复原图和原正文。类型检查、lint/build、agent Go 定向测试通过。

## 第四阶段：管理设置与代看身份

后台入口 `#/settings/agent`，包含技能启停、模型列表、默认模型和对话费用上限（默认 ¥1，允许大于 0 至 ¥100、最多六位小数）。不选模型表示开放每位用户自己可见的全部文本模型。GET 返回当前设置和未筛掉的可选目录，PUT 携带 revision 防止覆盖；已有 `#/settings` 仍跳转并发设置。

模型价格页的文本输出设置增加工具能力三态：按协议、支持、仅问答，沿用原价格 JSON。使用记录增加“智能助手”类型和筛选，记录不含对话正文。

管理员代看现已按确认实现完整问答：原代看入口和短期代看会话先验证管理员及父会话，再只为 agent 路径注入内部 actor 身份。agent 将对话、模型目录、可用余额、预留、结算和使用记录绑定到该管理员；页面上下文及只读工具仍可分析已授权查看的当前画布。不能从客户端声明身份；服务端强制 ask，伪造 operate/readOnly=false 也会拒绝。只能列出、读取和删除管理员本人的聊天。原用户端/后台 Cookie 仍隔离，用户站只持有原代看能力，不接收管理员 Cookie 或令牌。父会话或代看授权撤销后，正在流式回答的请求在最多五秒内取消。wallet 仅新增只读可用余额门面，没有改预留、结算和退款逻辑。

原 @ 菜单视图提升为 `components/ReferenceMentionMenu`，画布编辑器和助手共同使用。原 AI 助手的原生文本模型选择视图抽为 `components/TextModelSelect`，两处复用，保留原下拉框的值、占位、禁用状态和回调；智能助手补充售价与工具能力标签。上下文条同时显示画布和选中任务，可移除。

助手头部“···”可隐藏/恢复浮动按钮，隐藏后快捷键仍可打开；偏好存 `mojian-agent-launcher-hidden`。预览使用中文字段和任务名称，不把命令枚举或临时编号当操作说明。停止立即作废未执行卡片；创建对话期间停止或切换画布也阻止后续模型请求。修改应用后若回传失败，保留已应用状态和撤销入口，提示核对，不发送虚假的“未应用”回执或重复应用。切换画布在布局阶段更新作用域，并在过渡、提交、生成和上传时拒绝应用。

## 界面重构（2026-11-16）

只改用户端视图与样式，对话、工具、确认、撤销、计费和接口均不变。

已随 `d01339c` 于 2026-11-16 23:09（UTC+8）仅发布用户端静态，版本 `releases/20261116-canvas-chrome`。本次按用户明确要求只运行本地 `npm.cmd --ignore-scripts run build`，没有重跑 lint、单测或浏览器验收；下列验收结果是交接报告，不作为本次重新执行的结果。后端、管理后台、EXE/扩展及数据格式保持，发布回执见 `deployment-aivideo.md`。

- 面板分三段：头部、对话区、输入区。头部标题即“对话历史”入口（下拉列表，可删除、可新建），右侧为新对话、停靠/浮动、“···”、收起四个图标按钮。（2026-11-17 起浮动窗口改为横向两栏，标题下拉只在停靠和手机上出现，见下节。）
- 输入区把页面上下文标签、输入框和“问答 / 操作画布、模型、发送/停止”合在一个框内；模型仍是原生 select（透明覆盖在模型名上），保留无障碍名称“助手模型”。上下文移除后可点“附带当前页面”恢复。
- 回答支持段落、列表、标题、代码块、加粗与行内代码（`logic/text.ts`），只把站内 `#/docs?...` 渲染为链接。读取类工具显示为一行步骤标签；修改预览按新增 / 修改 / 删除分色计数（`logic/preview.ts`），应用后收成“已应用到画布 · 撤销”。
- 配色读取画布浮层令牌 `--chrome-*`，不在画布页时回落到全局 `--surface`/`--ink`；主按钮为墨色底，跟随明暗主题。
- 编辑栏或结果查看器打开时（`registration.raised`），悬浮按钮收成右侧边缘的小把手，不再上移到页面中部。
- 步骤标签可展开（`logic/steps.ts`）：参数换成中文说明，任务编号换成任务名称（只为展开的那一项读取名称）；读取结果只保留一句摘要（如“找到 5 个文档章节：…”），原始结果不在界面展示。历史消息只有参数，没有结果摘要。
- 修改预览带 `nodeIds`（命令总线记录涉及的已有任务，不含新建和整体整理）。鼠标停在预览卡或聚焦其中按钮时，画布通过 `logic/agent/canvasHighlight.ts` 写一段全局样式描边这些任务（选中任务也覆盖），不触发画布重渲染；离开、关闭面板、新一轮发送、切换画布或离开页面时清除。“在画布上定位”调用 `registration.locate`，只按这些任务的边界适配视图，不改选中、分组折叠和画布内容，也不触发保存。概览（栅格）模式下没有描边。
- 空对话示例由 `agentExamples(mode, selectionCount)` 生成：有选中任务时第一条改为“分析选中的 N 个任务”或“把选中的 N 个任务整理并分组”；点击示例只填入输入框。
- 验收：`node scripts/agent.browser.mjs` 全部通过（浮动 400×640、拖动调大、停靠 420×900、440×860 抽屉、窄屏焦点循环从模型选择回到“对话历史”、步骤展开、预览悬停描边前后对比、缩小后“在画布上定位”回到 100% 且任务水平居中、定位不保存不改内容）；`node scripts/canvas-chrome.browser.mjs` 覆盖示例随选中变化；`node --test scripts/canvas-chrome.test.mjs` 覆盖正文排版、预览分类、步骤摘要与示例；`scripts/agent.test.mjs` 新增命令预览 `nodeIds`。

三项补充已随 `e466d08` 于 2026-11-17 05:07（UTC+8）仅用户端静态发布到 `releases/20261117-agent-ui-additions`。本轮只执行本地 `npm.cmd --ignore-scripts run build`，不重跑测试套件；交接的 lint、353/330/23 工作流结果、agent 10/10、canvas-chrome 7/7 和两套浏览器通过记录不算本次重新执行。后端、管理后台、客户端下载包和生产任务均未改动，回执见 `deployment-aivideo.md`。

## 浮动窗口与覆盖式停靠（2026-11-17）

只改用户端视图、样式和“在画布上定位”的视图计算；对话、工具、确认、撤销、计费和接口不变。

- **停靠不再挤占画布**：删除 `flow.module.css` 中 `.page:has([data-agent-docked=true]) .interactive { margin-right }`，也不再往根节点写 `--agent-dock-width`。停靠面板 `position: fixed`，上下右各留 12px、圆角，覆盖在画布上层；宽度 360～560 写在面板自身的 CSS 变量上，拖左边缘调整。
- **浮动为横向窗口**：比例 16:9（默认）或 21:9，在头部“···”里切换，切换时保持高度只改宽度；默认 880×495（21:9 为 1155×495），贴在悬浮按钮上方。按住标题栏空白处拖动，拖右下角把手按比例缩放（贴近视口边缘放不下时窗口向左上让位），最小高度 360。位置与宽度松开时存 `mojian-agent-float`（`{x,y,width}`），比例存 `mojian-agent-ratio`；“恢复默认位置和大小”清除保存值。尺寸由 `logic/panelGeometry.ts` 计算，样式里再用 `min()` / `clamp()` 按视口限制，浏览器缩小后窗口仍完整可见。拖动中只改面板 CSS 变量，不触发重渲染。
- **两栏布局**：浮动窗口左栏（212px，宽于 1000px 时 236px）为“新对话”和最近对话列表，可打开、删除；右侧对话、输入区与底部说明对齐到最宽 760px 的阅读宽度，空对话示例两列，上下文标签移到输入区底栏左侧。面板宽度小于 600px（停靠、手机）时按容器查询切回单栏：标题即“对话历史”下拉，头部显示“新对话”图标。对话列表在打开面板和每轮结束时静默刷新，读取失败保留旧列表。
- **定位避开面板**：`registration.locate(ids, avoid)` 传入面板屏幕矩形，`logic/agent/canvasFreeRegion.ts` 取画布中未被面板遮住的左、右、上、下四块里面积最大且不小于 320×240 的一块，任务适配到这块区域；不重叠时用整个画布，面板盖满（手机全屏）时退回整个画布。仍只改视图，不改选中、内容，也不保存。
- 验收：`node scripts/agent.browser.mjs` 通过（默认 880×495 位于 540,329；拖头部到 140,129；右下角缩放到 1040×585；收起再打开保留；21:9 保持高度为 1365×585 且在视口内；切回 16:9 与恢复默认；左栏列出已保存对话；停靠 420×876 位于 1008,12 且画布宽度不变，拖左边缘到 480；定位后任务位于面板左侧空白区域中央、100%、不保存；440×860 全屏抽屉与焦点循环）。`node --test scripts/canvas-chrome.test.mjs` 新增尺寸与空白区域两组单测（9/9），并核对样式表默认宽度与计算一致。

本节交接已整理为 `a24dda6`，于 2026-11-17 05:28（UTC+8）仅用户端静态发布到 `releases/20261117-agent-panel-overlay`。本轮只执行本地 `npm.cmd --ignore-scripts run build`，没有重跑交接中的 tsc/lint、355/332/23 工作流、canvas-chrome 9/9、agent 10/10 和浏览器验收。新增的两个存储键只是本机窗口偏好；额外读取原有 GET threads 接口，不改后端、管理后台、客户端及业务数据格式，服务与生产任务保持。发布回执见 `deployment-aivideo.md`。

## 文件范围

| 阶段 | 主要文件 |
|---|---|
| 1 | `backend/internal/pkg/chat/`、`workflow/providers/ai/chat*.go`、`workflow/app/agent_chat*.go`、`agent/`、`0042_agent_threads.*.sql`、`backend/main.go`；`fronted/src/components/Agent/`、`api/agent.ts`、`docsSearch.ts`、画布入口与使用文档；两个 agent 测试脚本与本文/方案 |
| 2 | `agent/canvas_read*.go`、`agent/module.go`/`skills.go`；`logic/agent/canvasContext.ts`、`canvasTools.ts`、`useStoryboardFlow.ts`；对应测试 |
| 3 | `agent/canvas_edit*.go` 与注册/参数验证；`logic/agent/canvasCommandBus.ts`、`canvasParameters.ts`、`useWorkflowGraph.ts`、`editHistory.ts`、`useStoryboardFlow.ts`；使用文档与命令/历史/浏览器测试 |
| 4 | `admin/src/pages/dashboard/settings/agent/`、`api/agent.ts`、后台路由/权限目录、ModelPricing 与使用记录标签；代看 actor 的 ctxutil/admin/agent 适配及只读余额门面；共享 @/文本模型菜单、AiPromptDialog 纯视图复用、交互收尾、测试与验收文档、AGENTS 长期工具规则 |

没有修改、提交或回退 canvas_video*、EXE 或扩展文件，没有新增环境变量。实现及本地验收阶段没有连接生产；后续经用户明确授权完成发布，见部署回执。自动验收始终没有发起真实模型/媒体生成。

## 本地验收

2026-11-16，在本机 Windows 和独立 QEMU/Alpine Linux（Go 1.26.3、非 root 测试用户）验证。Linux 使用只含后端源码的隔离快照与 SHA256 清单，不读取项目 `.env`。没有 Browser 插件，按规范使用已有 Playwright 的隔离 Chrome、loopback API 和脚本模型；没有调用真实付费模型或生产接口。

| 范围 | 命令或验证 | 结果 |
|---|---|---|
| Linux 后端 | `go vet ./...`、`go test -json ./...`、`go build ./...` | 最终均退出 0；2207 项通过、20 项按原有环境条件跳过、0 失败 |
| Linux race | `go test -race ./internal/modules/agent ./internal/modules/workflow/providers/ai`；另跑 `./internal/modules/admin` | 均通过，无 race 报告 |
| 模型与运行时 | 双协议录制响应、分片工具参数、真实用量、截断拒绝、12 次限制、超时、停止、HTTP 断线/刷新中断、两对话并发、100/200 上限、删除和所有权、代看 ask 强制、revision 冲突 | 全部包含在上述 Go 测试；SSE 经真实 RequestLog 包装亦通过 |
| 文本计费 | `go test ./internal/modules/workflow/app -run Agent -count=1` | 通过：预留与真实结算、缺用量待核对、无售价不外呼、费用上限、工具能力覆盖；未改原 assist/Provider 行为 |
| PostgreSQL 17.6 | `go test -tags integration ./internal/modules/agent -run TestAgentPostgresMigrationAndStorage -v -args agent-pg-dsn=<显式本机隔离库>` | 通过：0042 up/down、读写、用户隔离、revision CAS、删除；不用项目数据库配置 |
| Windows 后端 | 全量 vet/test/build | vet/build 通过；全量测试两项既有失败，见下文；agent/协议/计费/代看新增定向测试通过 |
| 用户端 | `npm.cmd run lint`、`npm.cmd --ignore-scripts run build` | 通过；跳过 prebuild 保留原客户端包字节。保留既有大 chunk 提示 |
| 新前端逻辑与原历史/保存 | `node --test scripts/agent.test.mjs scripts/canvas-edit-history.test.mjs scripts/canvas-save.test.mjs` | 20/20 通过：原文检索、摘要大小/隐私、迟到结果丢弃、命令/模型校验、草稿冲突、预览无副作用、内容及纯视图一步撤销/重做、事务失败回退、只读锁定、删除二次确认、保存队列 |
| 用户端全量工作流 | `npm.cmd run test:workflow`，与任务开始前 `c440665^` 相同源码范围对照 | 两边均 346 项、323 通过、23 失败；失败名称完全相同，无新增或消失，见下文 |
| 后台 | lint/build、`node --test scripts/*.test.mjs` | 通过；32/32 单元测试通过，包含设置路由兼容和模型工具能力三态保存 |
| 用户端浏览器 | `node scripts/agent.browser.mjs` | 通过：问答→文档检索→带链接回答、仅问答模型前置检索和操作模式禁用、摘要分析、停止未确认修改、整组更新/新建/连接/分组/整理/定位/选择→应用→Ctrl+Z→重做→卡片撤销→自动保存；纯定位/选择恢复原视角；创建中停止不调用模型、已应用但回传失败仍可撤销；代看完整管理员问答且不保存目标画布 |
| 用户端保存回归浏览器 | `node scripts/canvas-save.browser.mjs` | 通过：21 次模拟保存，拒绝/重试/切换/迟到响应、未保存提示、代看及示例不写入，真实生成 0 |
| 布局与后台浏览器 | 用户端上述脚本；后台 `node scripts/agent-settings.browser.mjs` | 浮动 400×640、拖动调大、停靠 420×900、440×860 抽屉、1440/440、明暗主题、输入框内 Ctrl+J/Esc、窄屏 Tab/Shift+Tab 焦点循环、选中任务上下文及移除、共享 @ 菜单、隐藏按钮；后台技能/模型/费用保存、revision 冲突与重新加载、1440 浅色/440 暗色；无覆盖层或意外控制台错误 |

原始日志与源码清单位于系统临时目录 `novel-agent-linux/` 和 `novel-agent-*.log`，截图在 `novel-agent-qa/`、`novel-agent-admin-qa/`。临时目录不入库；没有把测试数据或凭据写进文档。AGENTS.md 为 31,933 字节，小于 32KiB。

### 如实保留的失败与基线

- Windows `mailsettings/TestSaveReloadAndSecret`：POSIX 0600 权限断言；历史报告已登记，该模块未改动。
- Windows `workflow/repository/TestConnectorStatusConcurrentSaveAndReadNeverSharesMutableObjects`：临时文件 rename 被 Windows 拒绝。任务开始前源码以 `-count=30` 也复现；没有修改相关 canvas_video 文件或放宽断言。
- Linux 首轮全量曾失败 `workflow/app/TestRouteUpstreamDistinctPricesAreFreshAndReadOnly`，提示 `registry locked during network fetch`。原始基线和当前源码各 `-count=30` 均复现一次相同失败，相关测试及路由实现未改。最终全量重跑通过，先前失败日志仍保留。
- 最初搭建本机 Linux 夹具时 loopback 未启用，协议 httptest 失败；启用本机虚拟机的 lo 后原断言通过。浏览器新增回传失败场景曾因定位器把含“继续”按钮的整段提示当作纯文本而超时，改为检查完整 alert 和回执次数后通过；没有降低业务断言。

用户端全量与原始基线相同的 23 项失败如下。本次仅核对名称与失败集合，历史原因分类仍以 [workflow-test-failures.md](workflow-test-failures.md) 为准，没有顺带改写这些断言：

1. 上传产生纯图像块，展示与右键均没有任务编辑入口
2. 个人账号暂停兼容旧10%状态，停止后解锁，恢复后才显示真实阶段
3. 全部任务块不再提供添加连接点入口，移除底部统计及操作按钮
4. 全部任务输入编辑器只显示一个正文区域，文字任务保留本块编辑
5. 图片任务暂停后保留旧图且停止进度展示，继续同任务后恢复阶段进度
6. 图片浮层区分当前输出、历史、生图参考和未配置模型状态
7. 图片重新生成时保留当前原图，仅以紧凑提示展示新任务阶段，且不改任务或版本
8. 媒体卡片保留媒体布局，已生成视频提供块内播放控件且不自动播放
9. 工作流菜单按 ID 区分同名工作流，并保留新建入口的原有回调
10. 无旧图仍全幅显示进度，新图发布后的99%加载门槛不因旧图已加载而消失
11. 画布按全部节点边界居中，支持负坐标、图片尺寸和空工作流
12. 画布顶部移除撤销、日志与手动保存，运行中仍可停止
13. 精简模型名称不隐藏缺失配置、失效模型和模拟生成提示
14. 视频模型与协议移除模拟入口，旧后端响应也不能重新添加或发起模拟
15. 视频模型只展示名称，移除来源与服务商展示但保留真实引用和自定义名称
16. 视频模型菜单保留失效引用与未就绪原因，不自动切换模型
17. 视频浮层保留单一输入，模型参数与消费位于底部且移除更多菜单
18. 视频编辑器提供图文输入、首尾帧槽位与完整参数且无 Token
19. 视频输入与参数在同一编辑器，旧参数弹窗不渲染且系统模型无 Token 表单
20. 视频输入显示可编辑来源、本块生效说明与恢复入口
21. 连线输入按任务类型分流：文字任务保留本块正文，直通任务显示上游原文
22. 重新生成位于右键菜单，绑定仅当前任务，运行期间禁用
23. 顶部工具栏提供整理按钮，加载中或空画布禁用，运行中仍可整理位置

### 代码与方案的具体对应

- 为避免 agent import workflow，传输 DTO 放在无业务依赖的 `internal/pkg/chat`；通过 main.go 的消费者接口适配模型、计费和画布查询。
- PostgreSQL 对话采用“每用户一行 JSONB 聚合”，从而原子保存消息上限和对话清理；没有新增每条消息一行的表。
- 五分钟限制计算模型累计运行时间；十分钟浏览器等待另计，避免确认卡片使模型计算时间耗尽。历史按最近六个用户轮次保留，当前最多十二次工具往返不会从中截断，早期内容用受限摘录摘要。
- 管理员代看采用用户本轮确认的例外：问答、计费和聊天写入管理员本人，目标画布仍只读；普通只读上下文继续拒绝写接口。

四阶段已于 2026-11-16 22:04（UTC+8）发布至 `releases/20261116-canvas-agent`。按用户「不要过度测试，部署后人工测试」要求，只复用已有验收证据并检查 39 份公网产物摘要、健康与三处未登录鉴权；没有在生产调用模型。5 个 DB3/DB4 原排队任务经用户明确授权保留后重启后端，切换窗口核对原队列、检查点和业务元数据一致。没有 EXE/扩展更新。详细回执见 [deployment-aivideo.md](deployment-aivideo.md)。

## 部署边界

发布需单独批准。0042 随后端部署纳入 migrations；配置 PostgreSQL 时由现有启动迁移器幂等执行 up。此次线上未配置 DATABASE_URL，继续文件存储，助手使用 `WORKFLOW_DATA/agent`，没有为验收新建聊天或执行生产 SQL。down 只用于隔离测试，不应用于已有对话的生产库。备份纳入 agent_threads/agent_settings 或 agent 文件目录，并逐份读回；本轮文件目录已由 workflow 全目录覆盖。

SSE 响应设置 `X-Accel-Buffering: no`，每十五秒发送保活。仓库 `deploy/nginx.conf`、`deploy/dreamfactory/nginx-https.conf` 已在 `/api/`（覆盖 `/api/agent/` 及代看路径）设置 `proxy_buffering off`、read/send timeout 660s，可覆盖十分钟工具等待，无需新增 nginx 配置。正式发布时须读回实际生效配置，确认没有更具体的 location 开启缓冲或缓存；若有则对 agent 路径关闭。不能在中断后自动重发模型或工具操作。
