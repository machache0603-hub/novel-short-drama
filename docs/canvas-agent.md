# 画布智能助手

当前版本为 `releases/20261118-agent-update`，实现提交 `2095af3`，于 2026-11-18 01:03（UTC+8）统一更新三端。新增输入区菜单、上下文卡片、问候语、头部费用和 Token 圆环；同时接入稳定前缀、分段历史与协议缓存标记。用量缺失保持未知、显示不改变钱包计费，助手仍不开放生成工具。缓存回归与最终隔离浏览器检查通过；真实上游缓存命中和节省未验证。详见 [部署回执](deployment-aivideo.md)。

## 参考图 AI 匹配（2026-11-19，已发布）

助手模块新增一次性接口 `POST /api/agent/reference-match` 与报价 `/estimate`，供画布「核对参考图」窗口使用：沿用助手模型目录（管理员白名单）、单次预扣上限与计费，使用记录归入智能助手（标题「智能助手 · 参考图匹配」），不创建对话。管理员代看拒绝发起。详见 [reference-matching.md](reference-matching.md#ai-智能匹配二期2026-11-19已发布)。[部署回执](deployment-aivideo.md#2026-11-19-参考图主体形象与-ai-智能匹配已发布)。

## 当前界面与个人目录发布状态（2026-11-18）

账户/设置面板、暖色对话布局、模型菜单“更多模型”与搜索，以及我的模型连接预设/上游目录读取，最初随 `releases/20261117-latest-full` 统一发布，当前版本继续保留。个人目录接口 `POST /api/workflows/models/catalog` 只访问本人连接，同地址才可沿用已保存 Key，代看拒绝，不写钱包、不发推理请求。共用 transport 对被拦截网络保留明确错误，不放宽公网校验。最终构建的 agent、canvas-chrome 隔离浏览器脚本通过，产物和测试边界见 [部署回执](deployment-aivideo.md)。

## 当前统一计价接入（2026-11-17 已发布）

助手使用后台已发布且计量能力兼容的价格方案。有效工具调用也属于成功的逻辑调用；每次工具续轮是新的逻辑调用，同一次用户发送内沿用同一零售价目快照。失败候选只留成本证据，不重复向用户收费。

底栏和费用明细继续区分已结算与待核对，金额以钱包实际提交状态为准；算费完成不等于已扣款。超授权保留完整用量和结果，不自动超扣，可在钱包费用明细明确确认差额后结算，原报价不改写。对话费用限制、裁剪后的 pendingCalls 关联仍保留。本人模型支持逐型号参考价，只作估算，余额为零或网站费用上限已到仍可用。

价格配置、语义、迁移和回退边界见 [model-billing.md](model-billing.md)。下文保留历史功能与验收记录；旧「只按 Token」及「价格对象内输出设置」描述为迁移前实现，当前执行设置与价格分离。

## 第一阶段：问答和文档帮助

入口仅在 `#/storyboard-flow`。右下角 44px 按钮，Ctrl/⌘+J 开关，画布命令窗口（Ctrl/⌘+K）的“智能助手”也可打开（窗口事件 `mojian-agent-open`），Esc 收起但不中断回答。浮动时为可拖动窗口，默认 880×495，按住标题栏拖动，四边四角可自由调整宽高（不锁定比例）；停靠时覆盖在画布右侧（不挤占画布），默认宽 420，可拖左边缘在 360～560 调整。偏好记在 `mojian-agent-docked`、`mojian-agent-dock-width`、`mojian-agent-float`。小于 720px 为全屏抽屉。界面结构见下文「界面重构」与「浮动窗口与覆盖式停靠」。示例画布只支持问答。对话由服务器保存，最多 100 个，每个 200 条消息；历史入口可删除。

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
- 悬浮按钮保持 44px，默认停在右下角。任务编辑栏或结果查看器实际挡住按钮时，优先沿底部避让，窄屏底部空间不足时移到面板上方。面板占满可用位置时暂时隐藏，收起面板后恢复右下角。Ctrl / ⌘ + J 仍可打开助手。
- 步骤标签可展开（`logic/steps.ts`）：参数换成中文说明，任务编号换成任务名称（只为展开的那一项读取名称）；读取结果只保留一句摘要（如“找到 5 个文档章节：…”），原始结果不在界面展示。历史消息只有参数，没有结果摘要。
- 修改预览带 `nodeIds`（命令总线记录涉及的已有任务，不含新建和整体整理）。鼠标停在预览卡或聚焦其中按钮时，画布通过 `logic/agent/canvasHighlight.ts` 写一段全局样式描边这些任务（选中任务也覆盖），不触发画布重渲染；离开、关闭面板、新一轮发送、切换画布或离开页面时清除。“在画布上定位”调用 `registration.locate`，只按这些任务的边界适配视图，不改选中、分组折叠和画布内容，也不触发保存。概览（栅格）模式下没有描边。
- 空对话示例由 `agentExamples(mode, selectionCount)` 生成：有选中任务时第一条改为“分析选中的 N 个任务”或“把选中的 N 个任务整理并分组”；点击示例只填入输入框。
- 验收：`node scripts/agent.browser.mjs` 全部通过（浮动 400×640、拖动调大、停靠 420×900、440×860 抽屉、窄屏焦点循环从模型选择回到“对话历史”、步骤展开、预览悬停描边前后对比、缩小后“在画布上定位”回到 100% 且任务水平居中、定位不保存不改内容）；`node scripts/canvas-chrome.browser.mjs` 覆盖示例随选中变化；`node --test scripts/canvas-chrome.test.mjs` 覆盖正文排版、预览分类、步骤摘要与示例；`scripts/agent.test.mjs` 新增命令预览 `nodeIds`。

三项补充已随 `e466d08` 于 2026-11-17 05:07（UTC+8）仅用户端静态发布到 `releases/20261117-agent-ui-additions`。本轮只执行本地 `npm.cmd --ignore-scripts run build`，不重跑测试套件；交接的 lint、353/330/23 工作流结果、agent 10/10、canvas-chrome 7/7 和两套浏览器通过记录不算本次重新执行。后端、管理后台、客户端下载包和生产任务均未改动，回执见 `deployment-aivideo.md`。

## 浮动窗口与覆盖式停靠（2026-11-17）

只改用户端视图、样式和“在画布上定位”的视图计算；对话、工具、确认、撤销、计费和接口不变。

- **停靠不再挤占画布**：删除 `flow.module.css` 中 `.page:has([data-agent-docked=true]) .interactive { margin-right }`，也不再往根节点写 `--agent-dock-width`。停靠面板 `position: fixed`，上下右各留 12px、圆角，覆盖在画布上层；宽度 360～560 写在面板自身的 CSS 变量上，拖左边缘调整。
- **浮动窗口自由调整**：默认 880×495，贴在悬浮按钮上方。按住标题栏空白处拖动；四边（5px）与左上、右上、左下角（12px）只响应指针，右下角是可聚焦的缩放把手；拖哪条边只移动那条边，对边不动，不锁定宽高比，最小 380×360，不越出视口（四周留 12px）。宽度小于 600px 时自动切换为单栏。位置与大小松开时存 `mojian-agent-float`（`{x,y,width,height}`，缺字段视为未保存）；“···”里的“恢复默认位置和大小”清除保存值。曾经的 16:9 / 21:9 比例切换已取消，`mojian-agent-ratio` 不再读取。上一版比例窗口已随 `a24dda6` 于 2026-11-17 05:28 发布，不能按“未发布”处理；已有的 `{x,y,width}` 因缺少 height 会回落到默认窗口，之后拖动/缩放保存四字段新值，旧 ratio 偏好留存但不起作用，不影响聊天或服务端数据。尺寸由 `logic/panelGeometry.ts` 计算，样式里再用 `min()` / `clamp()` 按视口限制，浏览器缩小后窗口仍完整可见。拖动中只改面板 CSS 变量，不触发重渲染。
- **触屏与键盘**：标题栏、边框和把手设 `touch-action: none`，平板上用手指拖动不会被当作页面滚动而中断。键盘：Tab 到头部的“移动窗口”（平时隐藏，聚焦时在头部中间显示提示）后用方向键移动；聚焦右下角把手后方向键调整大小；停靠时聚焦左边缘，左右键调宽度；每步 16px，按住 Shift 为 64px。
- **两栏布局**：浮动窗口左栏默认 212px，为“新对话”和最近对话列表，可打开、删除，支持隐藏和调宽（见下文）；右侧对话、输入区与底部说明对齐到最宽 760px 的阅读宽度，空对话示例两列，上下文标签移到输入区底栏左侧。面板宽度小于 600px（停靠、手机）时按容器查询切回单栏：标题即“对话历史”下拉，头部显示“新对话”图标。对话列表在打开面板和每轮结束时静默刷新，读取失败保留旧列表。
- **步骤归位**：服务器保存的顺序是“带工具调用的助手消息 → 工具结果 → 最终回答”。本轮结束后，实时卡片按调用编号并入它所属的那条助手消息（读取步骤保留结果摘要，修改预览保留确认 / 撤销状态），显示在最终回答之前，不再在末尾重复一次；尚未保存的卡片仍在末尾的实时区域。助手消息内依次为正文、步骤、预览。步骤展开状态以调用编号为键，本轮结束时不会收起。
- **中断提示合并**（`logic/conversation.ts`）：点击“继续”自动发送的固定提示显示为一行“继续上一轮”小字，不当作用户气泡；同一轮里服务器先把未完成的回答标为中断、再追加一条中断说明，界面只把最后这条显示为琥珀色提示条，不再给每条消息各加一行“本轮已中断”；“继续”后以同样原因失败的轮次并入上一条提示，显示“又继续 N 次，结果相同”；没有正文也没有工具调用的助手消息不显示。打开历史对话时，只有最后一条消息停在中断上才显示“上一轮已中断，可点击继续”。
- **对话列表可隐藏、可调宽**：头部最左侧按钮切换左栏（`aria-pressed`），状态存 `mojian-agent-sidebar`（隐藏时为 `0`）。隐藏后标题恢复为“对话历史”下拉，头部显示“新对话”。左栏右侧是 `role=separator` 的分隔条：拖动调宽，聚焦后左右方向键每步 16px（Shift 64px），双击恢复默认 212px；宽度 160～360，且对话区至少保留 420px，存 `mojian-agent-sidebar-width`（默认值不保存）。拖动中只改 `--agent-side-w`，松开后更新状态与 `aria-valuenow`。
- **回答格式化**（`logic/text.ts` 重写）：标题 1～6 级、段落（单个换行保留）、有序（含 `1)`、`1、`，保留起始序号）/ 无序 / 任务列表并支持缩进嵌套与空行后的续段、引用（可嵌套、可含列表）、表格（`:---:` 对齐，行内代码里的 `|` 不拆列，缺列补空，`<br>` 换行）、分隔线、代码块（``` 或 ~~~，标注语言，回答输出中未闭合时延续到末尾）；行内支持加粗、斜体、加粗斜体、删除线、嵌套样式、行内代码（多反引号）、反斜杠转义，下划线只在词边界生效（snake_case 不变斜体），`2 * 3` 不当作斜体。全部解析成结构化数据由 React 渲染，不拼接 HTML；站内 `#/docs?` 仍是唯一可点击链接，外部链接显示文字和地址但不可点击，图片显示“[图片：说明]”且不加载。代码块右上角“复制代码”，回答下方“复制回答”（悬停或键盘聚焦时出现，触屏常显），复制优先用 Clipboard API，不可用时退回 `execCommand`。用户消息改为按原文显示，不再做 Markdown 解析。
- **定位避开面板**：`registration.locate(ids, avoid)` 传入面板屏幕矩形，`logic/agent/canvasFreeRegion.ts` 取画布中未被面板遮住的左、右、上、下四块里面积最大且不小于 320×240 的一块，任务适配到这块区域；不重叠时用整个画布，面板盖满（手机全屏）时退回整个画布。仍只改视图，不改选中、内容，也不保存。
- 验收：`node scripts/agent.browser.mjs` 通过（默认 880×495 位于 540,329；拖头部到 140,129；右下角拖到 1040×560、左边拖到 x=40 宽 1140、上边拖到 y=69 高 620，对边均不动；收起再打开保留；把手方向键与 Shift+方向键调大小、“移动窗口”方向键移动；标题栏 `touch-action: none`；“···”里没有比例选项；恢复默认；左栏列出已保存对话；预置的反复中断对话只显示一条提示并标“又继续 2 次”，没有“继续”气泡和重复的中断小字，最后一轮已完成时不提示继续；本轮结束后步骤只出现一次且在最终回答之前；停靠 420×876 位于 1008,12 且画布宽度不变，拖左边缘到 480、左方向键到 496；定位后任务位于面板左侧空白区域中央、100%、不保存；440×860 全屏抽屉与焦点循环）。夹具与服务器一致地保存工具调用消息。`node --test scripts/canvas-chrome.test.mjs` 10/10，覆盖自由调整、方向键步长、保存值解析、空白区域和对话行合并，并核对样式表默认大小与计算一致、样式表不再含比例。
- 对话列表与格式化验收：`node scripts/agent.browser.mjs` 另验证拖分隔条 +60px、左方向键 −16px 且 `aria-valuenow` 为 256；隐藏后左栏与分隔条消失、出现“对话历史”下拉与“新对话”，收起再打开仍隐藏；重新显示后宽度保留，双击恢复默认。夹具回答一段综合 Markdown，验证二级标题、加粗/斜体/删除线/行内代码、三列表头与居中/右对齐、有序列表内嵌两项无序列表、已完成任务项、引用、分隔线、外部链接无 `http` 锚点但显示地址、代码块语言标注与“复制代码”读回 `{"ok": true}`、“复制回答”读回整段原文（Windows 剪贴板读回 CRLF，按换行归一后逐字比较）。`node --test scripts/canvas-chrome.test.mjs` 13/13，新增 Markdown 块级、行内样式与对话列表宽度三组。

上一版固定比例窗口与覆盖式停靠已随 `a24dda6` 于 2026-11-17 05:28（UTC+8）仅用户端静态发布到 `releases/20261117-agent-panel-overlay`；当轮只执行本地构建，没有重跑交接中的 tsc/lint、355/332/23 工作流、canvas-chrome 9/9、agent 10/10 和浏览器验收。两个存储键只是本机窗口偏好，额外读取原有 GET threads 接口。

本节自由调整、中断合并、步骤顺序及触屏/键盘补充整理为 `86dd5c5`，于 **2026-11-17 05:47（UTC+8）** 仅用户端静态发布到 `releases/20261117-agent-free-resize`。本轮仅运行本地 `npm.cmd --ignore-scripts run build`，TypeScript/Vite 通过；交接报告的独立 tsc/lint、356 项/333 通过/23 同名基线失败、canvas-chrome 10/10、agent 10/10 及最终构建的两套浏览器通过均未重跑，不算本次重新执行结果。旧三字段窗口偏好因缺少 height 回落默认，之后调整即保存四字段；旧 ratio 不再读取，聊天不受影响。33 件公网静态摘要一致、health ready；后端、后台和客户端下载包保留，服务没有重启，生产任务没有操作。发布与备份回执见 `deployment-aivideo.md`。

对话列表与 Markdown 补充整理为 `b23bf34`，于 **2026-11-17 08:49（UTC+8）** 仅用户端静态发布到 `releases/20261117-agent-sidebar-markdown`。本轮仅执行本地 `npm.cmd --ignore-scripts run build`，TypeScript/Vite 构建通过，没有重跑交接的独立 tsc/lint、359 项/336 通过/23 同名基线失败、canvas-chrome 13/13、agent 10/10 及最终构建的两套浏览器；这些为交接报告，不算本次重新执行结果。新增 sidebar 两个键仅保存本机偏好，文档中旧的宽屏固定 236px 说明已按代码更正为默认 212px 并可调。33 件公网静态摘要一致，health ready；服务、后端、后台、客户端下载包和生产任务保持。回执见 `deployment-aivideo.md`。

## 不完善之处排查与修复（2026-11-17）

排查出 13 处问题，按用户确认的方案一次修复（四个待定点均按推荐：保持 16000 字节输入上限只加提示；其他画布的对话只读；到费用上限新建对话只带未发出的输入；搜索标题加正文）。涉及后端，发布时不能只发用户端静态。

**出错类**

1. **未受理时的原因被“连接已中断”覆盖**：`Run` 在保存用户消息前失败（费用上限、长度、并发、画布、模型等）时，handler 发 `{"type":"rejected","text","code"}` 后结束，不发 `done`；已受理的一轮失败仍是 `error` + `done`，且不再在 `done` 之后重复追加 `error`。建流前的普通 JSON 错误，前端也读出原文。前端收到未受理时撤回刚显示的消息，把内容放回输入框（继续提示不放回），不提供“继续”；本轮中途断开时保留收到的 `error` 原文。输入框按 UTF-8 字节计：超过 80% 提示“还可输入约 N 字”，超出后底栏提示并禁止发送（`logic/inputBudget.ts`）。
2. **对话费用上限**：底栏显示“本次对话 ¥x / 上限 ¥y”，达 80% 变色；达到上限时禁止发送，提示条给“新建对话”（保留输入）。`ErrLimit`（150006）改为“本对话已达到费用上限，请新建对话继续”；预留时余量不足（`chat.ErrCostLimit`）改为新的 `ErrRemain`（150013）。已受理失败的错误码随事件与消息保存，实时和重新打开时均提示新建对话，不提供无效的“继续”。
3. **工具出错时模型无法改正**：服务器一轮内的调用先整体校验，编号为空或重复、超过 12 次仍立即中断；工具不存在或参数不合法时不执行该调用，把具体原因（如“query 应为文字”“commands[0]（connect）缺少字段 to”）作为工具结果回给模型，并发 `tool_rejected` 事件；连续两轮全部不合法才以 `ErrToolLoop`（150015）中断。JSON Schema 子集与 `validateCommands` 返回带字段路径的原因（`toolArgError`，`errors.Is(err, ErrTool)` 仍成立）。浏览器工具或预览失败时，把真实原因（最多 300 字）回给模型，原因显示在步骤标签“· 未完成”上，不再弹到底部提示条。

**体验类**

4. **往上翻阅不被拉回**：离底部 64px 以内才自动跟随；往上翻后停止跟随并出现“回到最新”，点击或发送新消息后恢复。
5. **Esc 分层**：按最后一次点击 / 聚焦的位置判断。最后操作在画布上时，即使焦点仍留在面板里，Esc 也交给画布，不关闭助手；在面板内依次关闭删除确认 → @ 引用菜单 → 对话历史 / 更多菜单 → 展开的步骤 → 面板。面板 `tabIndex=-1`，点空白处也算在面板内；改名、搜索框里的 Esc 先放弃改名、清空搜索。
6. **删除确认**：点垃圾桶后该行变为“删除这个对话？删除 / 取消”，4 秒不操作自动恢复，不弹窗。
7. **提示条**：分为未受理 / 本轮中断 / 普通提示；只有本轮中断时显示“继续”，费用上限或画布不符时显示“新建对话”，可关闭；统一显示错误原文，不再带 “Error:” 前缀。
8. **修改记录与撤销**：已保存的工具结果（带不可信数据标记的 JSON）解析为已应用 / 已取消 / 未应用（原因）/ 已撤销 / 读取结果。下一轮之后，修改预览显示为“画布修改”记录：从保存的命令还原前 5 项说明（同组新建任务显示名称）和结果；读取步骤在历史里也显示结果摘要。最近一次已应用的修改仍可直接撤销，其余提示用画布 Ctrl+Z。撤销后调用 `POST /api/agent/threads/{id}/undone`（仅 `canvas.apply_commands`），把该工具结果标为 `undone`；回执尚未落盘时先记在服务内存，保存时并入，运行中的整体保存也不会覆盖。下一轮发给模型时在该工具结果后附上系统说明“用户已撤销这次修改”。
9. **画布归属**：对话保存 `canvasName`（创建和每轮按当前名称更新，列表用画布名称摘要覆盖显示）。列表分“当前画布 / 其他画布”并标出画布名；其他画布的对话只读，提供“打开原画布”（调用画布页现有切换，带未保存保护）和“在当前画布新建对话”。后端在 `canvasId` 不一致时以 `ErrCanvas`（150014）拒绝，不再改挂；未关联画布的旧对话仍可在任意画布继续。
10. **实时显示**：本轮内容按到达顺序分段（文字 → 步骤与预览 → 文字），与保存后的显示一致，避免几段话粘连导致标题识别错；读取或等待下一次回答时显示“正在思考与处理…”。

**小问题**

11. **余额推送**：所有钱包写入都经 `store.transact`，提交成功后才发“某用户余额已变”的信号（只带用户编号，回滚不发，通知失败不影响扣费 / 结算 / 退款）。新增 `GET /api/wallet/events`（SSE，仅当前登录用户）：连上先发一次余额（`available/held/balance/unpricedReviewCount/currency`，不含流水明细），之后变动在 300ms 内合并推送，15 秒心跳，90 秒后断开让浏览器重连并复核登录。PostgreSQL 模式下另用 `pg_notify('wallet_balance_changed', '<进程标识>:<用户编号>')` 转给其他后端进程（`StartChangeFeed` 占一条专用监听连接，断开后指数退避重连，忽略本进程发出的通知）；文件模式只有一个进程，进程内通知。管理员只读查看仍禁止 `/events` 流。前端 `hooks/useBalanceFeed.ts` 每个标签页只开一条连接，画布余额与助手共用，去掉两处每 4 秒的读取；标签页切到后台时断开、切回重连；推送不可用（旧后端、只读查看、连续断开）时退回读取完整钱包：切回页面 / 恢复联网时立即读，另 60 秒兜底。余额面板打开期间余额变化会重读流水。推送只用于显示，发送前的余额检查仍以服务器预留为准。
12. **改名、搜索、排序与上限**：`PATCH /api/agent/threads/{id}`（1～60 字，回答中拒绝），手动命名后首条消息不再覆盖标题（`titleSet`）。`GET /api/agent/threads?q=`（≤100 字）按标题和用户 / 助手正文搜索，正文命中返回前后片段；前端先按标题即时筛选，正文结果到达后替换。列表改按最后使用时间倒序；超出 100 个时清理最久未使用（非运行中）的对话，新建响应带 `trimmed`，前端提示已自动清理的数量；目录返回 `threadLimit`，列表底部显示“共 N 个，最多保留 100 个”，接近上限时提醒。
13. **撤销被拦下仍显示“已撤销”**：画布在提交、生成（含图片生成中）或上传期间拒绝撤销时，带指定步骤的撤销（助手卡片）改为抛出原因，不再只弹提示后静默返回；卡片保持“已应用”并显示原因。应用失败的卡片显示“未应用：原因”，同样的原因回给模型，本轮结束后可点“让助手重新预览”。

**兼容与发布**：新增字段 `canvasName`、`titleSet`、错误消息的 `code` 和工具结果的 `undone` 状态，旧后端读到会忽略；若回退到旧后端并改写对话，只会丢失画布名称、手动命名标记和历史错误码显示，`undone` 结果按普通结果使用，不影响扣费和对话可用性，不属于“禁止裸回退”的数据。没有新增环境变量或迁移。线上目前是文件存储，余额推送只在进程内；如改用 PostgreSQL，每个后端进程多占一条监听连接。生产 nginx 若仍为 HTTP/1.1，浏览器对同一站点最多 6 条连接，推送只在前台标签页保持连接；是否开启 HTTP/2 需另行核对线上配置后单独决定。

**本轮本地验收（2026-11-17）**：Windows 上 `go vet ./...`、`go build ./...` 通过；`go test ./...` 只有上文登记的两项 Windows 既有失败（`mailsettings` 权限断言；`TestConnectorStatusConcurrent…` 本次单独重跑通过），两个包均未改动。新增 Go 测试覆盖未受理事件与不保存、已受理失败只发一次 error、参数原因回给模型与连续不合法中断、排序 / 搜索 / 清理、改名、撤销标记两条落盘路径与模型说明、画布归属，以及余额信号只在提交后发出、推送流快照 / 合并 / 隔离 / 未登录拒绝 / 到时断开。用本机临时 PostgreSQL（`TEST_DATABASE_URL` 与 `agent_fixture` 库）跑钱包全部测试（含跨进程推送）与 agent 集成测试均通过；`go test -race` 覆盖 agent、wallet、admin 无报告。本轮没有在本机 Linux 虚拟机重跑，发布前仍需按规范完成 Linux 检查。用户端 `tsc -b`、lint、`build --ignore-scripts` 通过；`canvas-chrome.test` 20/20（新增实时分段、输入长度、提示分类、对话分组、工具回执、修改记录、余额推送解析 7 组），`agent.test` 10/10；`test:workflow` 366 项、343 通过、23 失败，失败名称与下文基线完全相同。`agent.browser.mjs` 新增：无定时读取 + 推送余额为 0 时禁止发送、超长输入、未受理撤回并放回输入、费用上限、工具纠错与实时分段 / 思考中、往上翻阅与回到最新、Esc 分层与画布 Esc、分组 / 搜索 / 其他画布只读、改名与删除确认、撤销记入对话与修改记录、画布拒绝撤销时卡片保持已应用；`canvas-chrome.browser.mjs` 改为由推送清除余额不足提示且期间没有读取完整钱包，并按第 5 条把“在画布上按 Esc 关闭助手”的旧断言改为“不关闭”。两套浏览器验收在最终构建上通过。图片生成中撤销被拦下这一具体条件没有在浏览器复现（需要模拟图片任务轮询），只对同一处理路径（画布拒绝撤销）做了浏览器验证。

### 发布前补充验证（2026-11-17）

补齐本机 QEMU/WHPX 的 Go 1.26.3 Linux 检查：最终冻结后端依赖校验、vet/build 通过；全量 2217 通过、21 条件跳过、0 失败；agent/wallet/admin race 为 95 通过、3 个 PostgreSQL 条件跳过，无 DATA RACE。本次未重跑真实 PostgreSQL，沿用上段交接中的隔离库证据。首轮单节点结果恢复失败及基线 30 次对照结果保留在 [workflow-test-failures.md](workflow-test-failures.md#智能助手修复发布前-linux-补充2026-11-17)，没有以最终通过覆盖早前失败。

同时补齐已受理费用错误的事件/消息 `code`，费用不足时不再显示无效“继续”，重开对话仍提供“新建对话”。用户端最终 lint、跳过 prebuild 的构建和 31 项专项测试通过（canvas-chrome 21、agent 10）。既有 Playwright 的完整助手脚本通过，增加 150013 实时与重开检查，并实际点击“打开原画布”，确认加载对应任务且移除其他画布只读提示；桌面 1440×900、手机 440×860，明暗主题、页面身份、非空、无框架覆盖和原页面控制台检查均通过。Browser plugin not available，使用仓库已有 Playwright。新增第二画布的夹具先因缺少列表时间字段、后因停靠模式需先打开对话历史而失败，修正夹具元数据与交互步骤后按原产品断言通过。图片生成中的撤销拦截这一具体条件仍未在浏览器复现，其共用拒绝路径已覆盖。截图与原始日志在系统临时目录 `novel-agent-qa/` 和 `D:/Temp/novel-agent-followup-20261117/`。

## 我的模型、按型号协议与计费修复（2026-11-17）

文本模型接入结构（系列、协议、网关分开配置，`workflow/providers/ai/` 子包）见 [text-model-adapters.md](text-model-adapters.md)。本节只写助手侧的行为。

**我的模型**

- 入口在设置页“我的模型”分类（2026-11-17 起，见下文「布局重排：模型上拉菜单与设置页」）；模型菜单底部的“管理我的模型”直接进入该分类，当前选择保持不变。管理员代看时不提供此入口，代看使用管理员本人的模型、对话和费用，被查看用户的数据只读。
- 按“连接”管理：一个连接包括名称、API 地址、API Key 和网关（标准 / New API / Sub2API），下面可添加多个模型 ID。每个模型单独选择系列、实际协议、工具与图片开关、思考强度和思考模式；选 enabled（旧版 Claude 固定预算思考）时显示思考预算，须为 1024–200000，否则不能保存；选择系列只会预填建议协议，不会替用户决定。保存后立即选中刚保存的模型；删除连接需要在这一行确认；Esc 先关闭这一层。
- 沿用原用户模型接口与存储（`/api/workflows/models`，每个模型一条，`connectionId` 归组），引用仍为 `user:<id>`。同一连接的地址、Key 和网关在保存时同步，新加入的模型不带 Key 时沿用该连接已保存的 Key。
- Key 规则：
  - 只由本人提交，保存在服务器；接口只返回打码值；编辑时留空表示保持原值。
  - 前端只在表单内存中持有 Key，不写入 localStorage、sessionStorage 或浏览器缓存。
  - 不写日志、错误提示、使用记录或聊天正文。
  - 请求由服务器发出，沿用公网 HTTPS、DNS 逐次校验和同主机重定向规则。
  - 所有读写按当前已验证用户隔离。
- 界面标注为“不扣本站余额”，不写“免费”：上游可能按用户自己的 Key 计费。

**本人模型与网站模型的计费路径**

- 网站模型（管理分组 `route-text:*`）：
  - 先按目录白名单、对话费用上限和余额检查；
  - 再按候选的有效协议计算输出上限并报价、预留；
  - 成功后按真实用量结算；
  - 缺少用量时保留报价，转为待核对。
- 本人模型（`user:*`）：
  - 走 `models.Resolve` 直接调用，不经过 `billedText`，不预留、不扣费，费用记 0；余额为 0 时也可以使用；
  - 不受平台白名单过滤，也不受对话费用上限限制；
  - 仍保留使用记录（模型、用量、状态），不含凭据和正文；
  - 服务器按模型目录的真实 `source` 判断，前端改不了来源。
- 同一对话中切换模型：已产生的网站模型费用保留；切回网站模型后，余额、预留和费用上限照常校验。

**续轮状态**：智能助手对话的 `messages[].state` 保存上一轮协议续接信息，只在同协议、同型号时回传，对话读取接口和结束事件都会清除。详细规则见专题文档。

**计费排查结论**（用户没有给出具体复现，只按代码与模拟上游排查）。以下已确认并修复：

1. **Anthropic Messages 缓存输入漏计**：原先只取 `input_tokens`，缓存写入和命中部分未计费。现在按 `input + cache_creation + cache_read` 计费，复现结果为 160 → 220 微元，见 [admin-model-pricing.md](admin-model-pricing.md)。
2. **底栏把待核对预留算作已用**：`本次对话 ¥x` 把待核对的预留金额和已结算金额相加显示。对话现在分别累计 `settledMicros` / `pendingMicros`，底栏显示“已结算 ¥x · 待核对 ¥y / 上限 ¥z”；上限仍按两者合计判断，偏保守。
3. **本人模型被平台规则拦截**：目录白名单把本人模型过滤掉了；对话费用上限在前后端都拦截本人模型。
4. **多轮工具调用 400 后按不计费退款**：DeepSeek 思考模式未回传 `reasoning_content`，Claude 5.x 未回传 thinking 块。功能上表现为第二轮返回 400，计费上这一轮按“明确拒绝、不计费”退款。

未发现重复预留、重复结算、流式用量重复累加或把预留当作已扣：钱包按 charge id 幂等，`meter` 以最后一次回执为准。用户报告的具体错误仍无法定位，需要模型、路由、对话或扣费编号、预期与实际金额和时间。历史账务没有自动补扣、退款或改写。

**兼容**：

- 新增字段都可省略：`settings`、`modelSettings`、`connectionId`、`connectionName`、`state`、`settledMicros`、`pendingMicros`；旧后端读到会忽略。
- 迁移 `0043_user_model_settings` 只加带默认值的列；down 迁移删除这些列，删除后只丢失新配置，不影响原有记录。
- 未配置协议的旧服务商和旧本人模型保持按地址判断：Anthropic 官方地址走 Messages，其余走 Chat Completions。
- 文件存储和 PostgreSQL 两种模式都覆盖。
- 旧对话只有总额与待核对标记时，无法推断准确的已结算/待核对拆分，底栏保留“历史未拆分”金额；新调用单独累计，不改写历史账务，费用上限仍按原总额判断。
- 编辑缺少 settings 的旧个人连接时，界面沿用后端的协议兼容规则；显式配置优先，不因打开编辑表单而把官方 Anthropic 连接改成 Chat Completions。

**本地验收（2026-11-17，仅模拟上游，未连接生产）**：

- Windows：
  - `go vet ./...`、`go build ./...` 通过；`go test ./...` 只有已登记的 `mailsettings/TestSaveReloadAndSecret`（POSIX 0600）失败。
  - 本次改动或新增的 32 个 Go 文件均通过 `gofmt -l`。
  - 临时 PostgreSQL 集群上，`TestPGUserModelStoreKeepsConnectionAndSettings`（0043 迁移与读写）、wallet 并发兑换和退款、node-image PG 链路、agent 集成测试（`-tags integration`）全部通过。
- Linux（本机 QEMU/WHPX，Alpine 3.24，Go 1.26.4，依赖 vendor 冻结）：
  - `go vet`、`go build`、`go test ./...` 通过，48 个包 ok、无 FAIL；
  - `-race` 覆盖 `workflow/providers/...`、agent、wallet、admin 和 workflow/app 的助手、文本、路由、计费子集，全部通过，无 DATA RACE；
  - agent 集成测试只接受 127.0.0.1，在客机内用 socat 转发后通过。
- 用户端：
  - lint 通过，`npm run build --ignore-scripts` 通过；
  - `canvas-chrome.test.mjs` 23/23 通过；
  - `test:workflow` 369 项中 346 通过、23 失败，失败名与上文基线逐名相同；
  - `agent.browser.mjs` 全部通过，新增四组“我的模型”检查：连接与两个型号的协议、Key 不回显且不进浏览器存储、零余额和费用上限下仍可发送、编辑留空、Esc 与删除确认；代看时不提供管理入口；
  - `canvas-chrome.browser.mjs` 通过。
- 后台：
  - lint、`tsc -b`、build 通过；
  - 隔离 Playwright 用模拟接口验证服务商卡片的有效协议、能力和配置无效提示，以及抽屉中的默认值与按型号覆盖、保存请求体（移除型号后不再提交它的覆盖、Key 留空）、窄屏深色无横向滚动。
- `security.browser.mjs` 原脚本失败，观察到以下两处接口/文案差异；未在未改动基线上重跑，不能据此确认回归归属：
  - 后台请求未实现的预览接口 `/api/admin/me/permissions` 返回 404，被控制台错误断言拦下；
  - 图片卡片现在显示简短标签“未通过内容检查”，与脚本等待的完整文案不一致。
- 另做了一份草稿副本，只忽略上述 404 并改为记录实际显示的文案，其余断言不变。副本跑完了模型相关的六项检查（价格保存与恢复、非法上限、深色窄屏、公开接口不含地址、本人地址保留、画布模型设置隐藏平台地址），全部通过。结果打印后，代理在关闭阶段报 `ERR_HTTP_HEADERS_SENT`，退出码为 1。原脚本未修改。

提交前复核补齐了三处边界：旧 Anthropic 连接编辑保留原协议，OpenAI 已知 GPT-6 系列允许官方支持的 `max` 强度，旧对话的未拆分费用不再标成已结算。对应测试保留原断言并新增覆盖。两端 lint/build、Windows 编译及模型/计费专项通过，用户端纯逻辑专项为 35/35。上方交接中的浏览器、PG 与全量工作流结果没有重跑，不算提交前重新执行。本机 QEMU/WHPX、Go 1.26.3 Linux 的依赖校验、vet/build 通过；全量 2233 通过、22 跳过，另有已登记的 `TestNodeSubmissionCanvasRestoresOriginalAPIStatusAndSavedResultAfterRestart` 同名失败，原断言不变，前次基线对照证据见 `workflow-test-failures.md`；两组 race 共 399 通过、4 条件跳过，无 DATA RACE。首次离线依赖校验缺少传递版本 `.mod`，通过 Go 官方代理补齐后校验通过，未修改 go.mod/go.sum。发布状态另见部署记录。

实现合并为 `3fe7407`（58 件）。交接建议的第一组在独立索引快照中因旧 `text_billing.go` 对已合并别名存在重复 type switch case 而编译失败，按交接约定合并依赖后独立快照编译通过。经用户确认，于 **2026-11-17 13:02（UTC+8）** 发布后端、用户端和后台，版本 `releases/20261117-text-model-adapters`。39 件公网静态摘要一致，health ready，原五队列和图片提交记录保留；没有创建真实模型连接、调用付费上游或修正历史账务。回执与回退边界见 `deployment-aivideo.md`。

## 费用诊断与六项遗留处理（2026-11-17，本地）

本轮只做本地实现与测试：没有连接生产，没有调用真实付费模型，没有修改任何历史账务。

### 调用链与关联编号

一次网站模型调用的完整链路：

1. 对话；
2. 助手消息，带新增的 `modelCall`；
3. 使用记录，带新增的 `agent{threadId,messageId,round}`；
4. 路由与价格快照；
5. 钱包扣费，编号为 `text_` + 使用记录编号；
6. 上游用量回执，新增 `protocol`、缓存写入 / 读取 Token；
7. 结算或待核对；
8. 页面费用显示。

新增字段都可省略，旧后端读到会忽略，也没有迁移。具体为：

- `messages[].modelCall`：使用记录编号、模型、来源、第几次调用、当时记入的金额、是否待核对。它只是引用，钱包仍是唯一账本。
- 使用记录新增 `agent`。管理员可在使用记录里按对话编号、消息编号或扣费编号检索。
- 计量回执与钱包扣费新增 `protocol`、`cacheCreationTokens`、`cacheReadTokens`。

`GET /api/agent/threads/{id}/billing` 是只读诊断：

- **数据来源**：只读本人的对话、使用记录与钱包。代看时不开放这一路径，“···”菜单也不提供入口。
- **逐次调用列出**：第几次提问、第几次调用、对话记入的金额，以及钱包当前状态（已结算 / 待核对 / 已退款 / 未扣费 / 无网站扣费）、用量与单价，还有按价格快照重算的金额。
- **区分展示的金额**：钱包余额、可用和预留，以及对话里的已结算、待核对和历史未拆分费用。
- **标出的问题**：
  - 记入金额与结算不一致；
  - 钱包已结算或已退款，但对话仍记为待核对；
  - 本人模型调用出现网站扣费；
  - 网站调用没有对应扣费；
  - 重算金额与结算不一致；
  - 结算超过报价；
  - 没有编号的早期回答；
  - 拆分前的历史费用。
- **不包含**：Key、Cookie、提示词、对话正文或签名地址。

助手右上角“···”里的“费用明细”展示这些内容，并可复制“费用问题反馈模板”。模板自动填入对话 ID、模型与来源、分组引用、逐次使用记录与扣费编号、对话与钱包金额，以及是否经过工具续轮、停止或断线、模型切换；需要用户补充发生时间和时区、预期金额与实际金额。

### 已确认并修复的问题：待核对不随钱包核对更新

**问题**：发送后超时、中断等情况，会按报价保留待核对（这是原有规则，不估算）。之后管理员在钱包里按实际金额结算或退款，对话里保存的“待核对”金额却一直不变，费用上限也继续按报价计算，可能让对话提前“到上限”。

**复现**：`agent/billing_test.go` 的 `TestStalePendingFollowsWalletAfterReview`。把刷新逻辑临时置空（即修复前的行为），钱包已按 300 微元结算后，对话仍为 1,000,000 微元待核对，测试失败；恢复修复后测试通过。

**修复后的行为**：

- 读取对话时，按钱包当前状态显示：已结算按实际金额，已退款或未扣费按 0。读取不写入。
- 下次发送前，按钱包当前状态更新对话金额并保存，费用上限按更新后的金额判断。
- 只调整带使用记录编号的调用；没有编号的旧回答和历史未拆分费用保持原值。
- 钱包本身不被改动。

### 复核修复：消息裁剪后的未决关联（2026-11-17）

**问题**：对话最多保留 200 条消息，而 `modelCall` 存在助手消息里。消息被裁剪后，这次待核对调用的编号随之消失，钱包之后结算或退款，对话的金额和费用上限计数都无法更新。

**复现**：Codex 提供的最小复现，对话记入 1,000,000 微元待核对，该消息随后被裁剪，模拟钱包按 300 微元结算。

- 修复前，读取得到 `costMicros=1000000`、`pendingMicros=1000000`；
- 修复后为 300 / 0。

**做法**：

- **独立保存未决引用**：对话新增 `pendingCalls`，记录仍待核对的网站模型调用：
  - 只存使用记录编号、所在消息编号、模型、轮次、时间和当时记入的金额，不保留被裁剪的正文。
  - 记入待核对时写一份。
  - 裁剪消息前，把仍待核对的调用补存一份。这样也覆盖了修复前已经写入、只存在于消息里的 `modelCall`。
  - 钱包结算或退款后移除，数量不设上限，不会因体积限制被丢弃。
- **裁剪计数**：
  - `trimmedCalls`、`trimmedCostMicros` 累计已裁剪消息中带编号的调用条数与记入金额，核对后随之更新；
  - `trimmedUntracked` 统计没有编号的已裁剪回答；
  - `trimCounted` 表示从首次裁剪起都已计数。
- **换算规则**：
  - 消息里的未决调用与 `pendingCalls` 合并，按使用记录编号去重，同一调用只换算一次；
  - 每批最多查询 100 个编号，全部分批查完，不只处理前 200 个；
  - 读取对话时按钱包状态换算显示，不写入存储，重复读取结果相同；
  - 下次发送前先换算并保存，再按更新后的金额检查费用上限，重复发送不会重复扣减；
  - 已结算按实际金额，已退款或未扣费按 0；钱包仍待核对、读取失败、找不到记录、或已结算但缺少实际金额时，保持原值不清零。
- **隔离**：本人模型调用不进入 `pendingCalls`，也不查询网站钱包。查询使用对话所有者身份。另外，`UsageSnapshots` 超过 200 个编号时改为报错，不再静默截断。
- **费用明细**：
  - 所在消息已裁剪、仍待核对的调用照常逐条列出，标为“早期消息（已裁剪）”；
  - 总额核对改为“保留消息记入 + 已裁剪消息记入”，不会把裁剪误报成账务不一致；
  - 修复前就已裁剪过的旧对话，只有摘要、没有计数，诊断会说明“无法列全历史调用、无法逐笔核对总额”，不判定为不一致；
  - 没有调用编号的待核对金额单独列为“无法自动核实”，保持原值，不按时间或金额猜测关联，也不自动清除。
- **兼容**：
  - 新字段都可省略；旧对话缺少这些字段时按原样处理，消息里的 `modelCall` 继续可用。
  - 旧后端读到会忽略这些字段，**但旧后端改写对话时会丢弃它们**。之后再被裁剪的待核对调用会重新失去关联，已移入 `pendingCalls` 的引用也会丢失，只能在保留的消息中继续核对。
  - 因此不建议把后端回退到不识别这些字段的版本；只回退前端静态不受影响。

**测试**：

| 测试 | 覆盖内容 |
|---|---|
| `billing_prune_test.go` | 裁剪后的结算、退款、未扣费；多次读取不写存储、不重复换算；发送后保存并按新金额判断上限；仍待核对、读取失败、记录缺失、缺少实际金额时保持原值；消息与引用重复时只算一次；本人模型与他人隔离；250 个编号分批；旧对话与无编号待核对的说明 |
| `billing_test.go` | 原有用例 |
| 用户端 `canvas-chrome.test.mjs` | 已裁剪调用的显示与反馈模板 |

### 核查结论

用户报告的那笔具体计费异常，**仍未定位**：没有拿到复现信息，不能断定就是上面这个问题。其余疑点的核查结论：

| 疑点 | 结论 |
|---|---|
| 重复预留或结算 | 每次调用对应唯一扣费编号；预留、结算、退款按编号幂等；结算在调用结束时只做一次。未发现重复 |
| 流式累计用量重复相加 | 三种协议都取最后一次累计值；录制夹具已覆盖 |
| 缓存与推理 Token 重复计入 | Chat Completions 与 Responses 的输入已含缓存、输出已含推理，不另加；Messages 输入只加一次缓存。用例覆盖 |
| 预留被误认为实际扣款 | 对话分别累计“已结算 / 待核对”；待核对不随钱包更新的问题已按上节修复 |
| 价格单位或微元换算 | 结算按价格快照只取整一次到微元；诊断用同一实现重算并比对 |
| 停止和断线后错误退款 | 只在请求未发出或上游明确不计费时退款，其余保留待核对；核对后对话随钱包更新 |
| 切换模型后费用丢失或重复累计 | 每次调用独立记入；刷新只调整对应调用，不清空、也不重复之前的费用 |
| 本人 Key 调用误走网站钱包 | 本人模型不经过计费路径；诊断会标出任何异常扣费；已有测试覆盖 |

### 其余五项

- **历史 Messages 缓存少计**：只读报告见 [admin-usage-records.md](admin-usage-records.md)。旧记录没有保存协议与缓存用量，归为无法核实，不估算、不追补、不改写。
- **安全回归**：
  - `GET /api/admin/me/permissions` 已实现（见 [admin-console-contracts.md](admin-console-contracts.md)）；
  - “内容检查”文案统一到共享 JSON（见 [image-task-errors.md](image-task-errors.md)）；
  - 测试代理关闭阶段不再重复写响应头，按“浏览器 → 代理 → 后端”顺序清理并核实，全部清理成功后才输出通过。
- **协议维护与真实验收计划**：见 [text-model-adapters.md](text-model-adapters.md)。真实验收仍待授权、未执行。
- **分组有效能力**：见 [model-routing.md](model-routing.md)。智能助手与后台页面共用同一实现。
- **Windows 邮件设置权限**：原测试把 POSIX 0600 直接用于 Windows。实测发现 Windows 上新建的文件会继承父目录的 Authenticated Users 修改、Users 读取等权限，确实过宽。现在 Windows 保存时先改为仅当前用户的受保护 DACL，再写入授权码；Unix 行为不变。功能测试两个平台都运行；权限检查按平台拆分：Unix 检查 0600 / 0700，Windows 读取实际 DACL，并用对照文件证明目录确实会向新文件继承访问项。

### 本地验收

没有连接生产，自动化只用模拟服务器、录制响应和隔离夹具。

**后端：Windows**

- `go vet ./...`、`go build ./...` 通过；`go test ./...` 47 个包全部 ok。原先登记的 `mailsettings/TestSaveReloadAndSecret` 改为按平台检查后已通过，Windows DACL 用例也通过。
- 本次改动或新增的 37 个 Go 文件，去掉 CRLF 后 `gofmt -l` 全部干净。
- 临时 PostgreSQL 上以下测试通过：本人模型 0043、钱包并发兑换与退款、node-image、asset 下载状态与对象目录，以及 agent 集成测试（`-tags integration`）。

**后端：Linux**

环境为本机 QEMU/WHPX、Alpine 3.24.4、Go 1.26.4，依赖已 vendor 冻结。

- **全量测试**：`go vet`、`go build`、`go test -v ./...` 通过，48 个包 ok，2288 通过、5 条件跳过、0 失败。本轮没有出现已登记的单节点恢复失败 `TestNodeSubmissionCanvasRestoresOriginalAPIStatusAndSavedResultAfterRestart`，但它是已知偶发失败，不据此认为已修复。
- **专项**：mailsettings 的 Unix 0600 / 0700 用例通过；agent 集成测试在客机内经 socat 转发后通过。
- **定向 race**：
  - 根包、agent、wallet、admin、mailsettings、`workflow/providers/...`、`pkg/...` 共 18 个包，292 通过，无 DATA RACE。
  - `workflow/app` 按 `Agent|Text|Route|Model|Billing|Protocol|Usage|Capabilit|Audit|Permission` 筛选运行，出现 `TestRouteUpstreamConcurrencyBoundAndCancellation` 偶发失败（“cancelled request fetched additional channels 5/6”），无 DATA RACE。
- **偶发失败的定向对照**：
  - 当前代码同条件 14 次中失败 2 次；未修改的 HEAD 基线 13 次中失败 1 次；单独运行该用例 20 次，两边都全部通过。
  - 结论：这是既有的取消时序问题。两个并发请求共用父 context，取消逐个传到子 context，先释放的名额可能被另一请求尚未取消的等待者取走。相关文件本次未改动，断言也没有放宽，见 [workflow-test-failures.md](workflow-test-failures.md)。
  - 最终格式化只调整了三个文件的导入顺序与字段对齐；格式化后的快照另行在 Linux 上跑过 `vet` / `build`，通过。

**用户端**

- `npm run lint` 通过；`npm run build --ignore-scripts` 通过。
- `canvas-chrome.test.mjs` 26/26 通过，`site-errors` 与 `task-state-preview` 18/18 通过。
- `test:workflow`：372 项中 349 通过、23 失败，失败名与上文基线逐名一致。
- 浏览器验收：
  - `agent.browser.mjs` 通过，新增“费用明细”：逐次调用、钱包状态、诊断发现、反馈模板不含正文、Esc 先关闭这一层、代看不提供入口。
  - `canvas-chrome.browser.mjs` 通过。

**后台**

- `npm run lint`、`npm run build` 通过；单测 34/34 通过。
- `admin-console.browser.mjs` 通过：新增文本分组能力展示与草稿预览、窄屏深色无横向滚动；并补齐了该夹具原先缺少的智能助手设置接口。改动前的基线 `a4cbfb4` 正是因缺这个接口而失败。
- `agent-settings.browser.mjs` 通过。

**`security.browser.mjs` 原脚本**

| 时点 | 退出码 | 失败原因 |
|---|---|---|
| 修改前 | 1 | 权限接口 404 被控制台错误断言拦下 |
| 文本模型发布前的基线 `a4cbfb4` | 1 | 同一原因 |
| 修改后 | 0 | 无 |

- 修改后的结果：23 项检查全部通过；浏览器、两个代理和隔离后端均已清理；输出只有结果 JSON 和退出码两行。
- 证据保存在本机 `%TEMP%/novel-six-items-20261117/evidence/`。

### 复核后最终验证（2026-11-17，冻结源码，Go 1.26.3）

冻结的后端快照共 937 个文件（不含 vendor），SHA256 清单的摘要为 `ffbcb3098667c56a65660b26a14ba727ff55af4571389efc543e26e58de63a87`；本任务改动的 101 个文件另有逐个 SHA256 清单。原始日志、退出码和清单都保存在本机 `%TEMP%/novel-six-items-20261117/evidence/r2/`。

**Linux**

- 环境：本机 QEMU/WHPX、Alpine 3.24.4，`go version go1.26.3 linux/amd64`，`GOTOOLCHAIN=local`，依赖已 vendor 冻结。客机内 `sha256sum -c` 核对源码清单，937 个文件全部为 OK。
- 每一步的真实退出码单独保存，任一步非 0 时外层脚本也返回非 0。本次全部为 0：vet、build、`go test -json ./...`、agent PG 集成测试、两组定向 race、当前代码与 HEAD 基线各 5 轮的对照。
- `go test -json ./...`：48 个包 ok，2305 通过、5 跳过、0 失败。跳过项与原因：
  - `asset/TestVideoPosterExtractionWithFFmpeg`：客机未安装 FFmpeg；
  - `user/TestPGRegistrationSettingsRollback`：需要显式设置 `DATABASE_URL` 并预先执行迁移，验证时刻意不设置，以免误连真实数据库；
  - `workflow/app/TestCanvasVideoGuestLiveSite`：需要用 `-guest-site-dir` 显式开启，不访问远端；
  - `workflow/app/TestImagePerfIndependentPaths`、`TestImagePerfSharedPaths`：性能测量，需设置 `IMAGE_PERF=1`。
- race：
  - 根包、agent、wallet、admin、mailsettings、`workflow/repository`、`workflow/providers/...`、`pkg/...` 共 19 个包，367 通过；
  - `workflow/app` 按 `Agent|Text|Route|Model|Billing|Protocol|Usage|Capabilit|Audit|Permission` 筛选，287 通过；
  - 同一筛选 `-count=5`：当前代码 1435 通过，HEAD 基线 1400 通过（基线没有本次新增的用例）。
  - 原始输出与 stderr 中都没有 DATA RACE。
- `TestRouteUpstreamConcurrencyBoundAndCancellation` 本轮在当前代码 6 轮、基线 5 轮中都没有复现。此前在 Go 1.26.4 下当前代码 14 次失败 2 次、基线 13 次失败 1 次，仍按既有偶发失败登记，**不视为已修复**。

**Windows**（本机工具链 Go 1.26.4）

- `go vet`、`go build`、`go test -json ./...` 退出码均为 0：47 个包 ok，2279 通过、25 跳过（主要是未设置 `TEST_DATABASE_URL` 的 PG 用例与 Linux 专用用例）、0 失败。
- 在临时 PostgreSQL 上另跑了 `TestUsageStoreCursorPagingPostgres`：数据库与文件模式的游标顺序一致，通过。
- 两个复现用例：修复前均失败，Codex 的 agent 复现与适配签名后的核对报告复现在修复后均通过。

**用户端**

- lint 与 `build --ignore-scripts` 退出码均为 0；`canvas-chrome.test.mjs` 27/27 通过。
- `test:workflow`：373 项中 350 通过、23 失败，失败名与基线逐名一致，退出码 1 如实保留。
- `agent.browser.mjs` 退出码 0。

**后台**：本轮没有改动，未重跑。

**格式化后的定向复验**：上述全量检查完成后，用 gofmt 调整了 4 个 Go 文件的字段对齐、长行换行和空行（不改逻辑）。之后重新冻结源码，最终清单的摘要为 `3a9bdec20131f776da59d7f6b718b5579cf427548236d65519f6e17693c03de5`（937 个文件，客机内核对全部为 OK），并在 Go 1.26.3 下对受影响部分复验，各步退出码均为 0：

- 全仓库 `go vet`、`go build`；
- agent、workflow/app、workflow/repository 的 `go test -json`：1375 通过；3 跳过，即真实站点用例和两个性能测量用例；
- agent 与 workflow/repository 的 race：107 通过；
- workflow/app 筛选组的 race：287 通过；
- 无 DATA RACE。

原始日志保存在 `%TEMP%/novel-six-items-20261117/evidence/r3/`。

## 左下角账户与设置

助手左栏底部显示当前登录账户的昵称头像和邮箱（无邮箱时显示已打码手机号）。点击后向上展开菜单：个人信息、我的模型、我的余额、设置、使用帮助与退出登录。对话列表独立滚动，账户入口不随列表滚走；隐藏左栏、停靠和手机抽屉时改为底部账户栏，入口仍可访问。

- 账户资料复用 App 已加载的会话，只读展示昵称、邮箱、打码手机号、身份和注册日期，可复制已有邀请码，不新增用户资料接口或编辑功能。
- “我的余额”复用现有弹层，“我的模型”为设置页中的分类（见「布局重排」）；帮助在新标签页定位使用文档，不切走当前对话。
- 设置可切换全局明暗主题、浮动/停靠、左栏和悬浮按钮，并恢复浮动位置、大小和左栏宽度。沿用已有本机偏好键，没有新增服务端配置或存储键。
- 退出需确认，普通画布先经现有 `canvasLeave` 保存保护；保存失败继续提供原有重试/取消/明确放弃流程，不直接绕过草稿和保存队列。
- 只读代看显示专用身份，仅提供本机外观设置与帮助，不提供资料、本人模型管理、钱包或退出被代看账户的入口。
- 菜单支持方向键、Home/End、Esc 和点外部关闭；资料/设置弹层限制 Tab 焦点并在关闭后返回账户按钮。余额加载时聚焦弹层本身，避免禁用按钮使 Esc 落到下层助手。

本地 lint、`build --ignore-scripts` 和助手相关单测 37/37 通过。Browser plugin not available，使用已有 Playwright 与 loopback 模拟接口，验证 1440×900、440×860、明暗主题下的菜单、个人资料/复制、设置、隐藏左栏/停靠、模型/余额弹层、只读代看限制、退出取消/确认及焦点返回；没有页面或控制台错误。截图和原始日志保存在 `%TEMP%/novel-agent-account-20261117/`。生产发布与版本状态见 [deployment-aivideo.md](deployment-aivideo.md)；本次只有用户端静态变化，不涉及后端或数据格式。

## 布局重排：模型上拉菜单与设置页（2026-11-17）

只改用户端静态界面，接口、数据格式与本机偏好键不变。

- **模型上拉菜单**：输入区底栏的模型按钮（`aria-label="助手模型"`，`aria-haspopup="menu"`）替换原来隐藏的原生下拉框。菜单从输入区上沿向上展开、与输入区左对齐，最大高度按输入区到面板顶部的空间计算；按“网站模型 / 我的模型”分组（`role="menuitemradio"`，当前模型 `aria-checked`），每项显示名称、售价说明与“仅问答”标记；模型 ≥7 个时顶部出现搜索（名称、引用、售价）。键盘：按钮上下方向键打开，菜单内方向键 / Home / End 移动，Enter 选择，Esc 关闭并回到按钮，点外部关闭。逻辑在 `logic/modelMenu.ts`（纯函数）与 `logic/useModelMenu.ts`，视图 `components/AgentModelMenu.tsx`。原 `__manage_my_models__` 伪选项删除；`TextModelSelect` 仍由画布 AI 助手使用。
- **我的模型并入设置页**：个人信息、通用设置、我的模型合成一个设置页（`AgentAccountPanel`），宽面板左侧分类、窄面板顶部分段，对话框名称随分类为“个人信息 / 通用设置 / 我的模型”。原独立的“我的模型”覆盖层去掉，`AgentMyModels` 只渲染内容（连接卡片、表单分“连接信息 / 模型 N”卡片，保存栏吸底）。保存后仍刷新模型目录并选中刚保存的模型，因此立即出现在模型菜单。从模型菜单进入时，关闭设置后焦点回到模型按钮；保存进行中不能切换分类或关闭。Esc：表单 → 列表 → 关闭设置 → 模型菜单 → …… → 面板。代看只显示“通用”分类，模型菜单无管理入口。
- **其他子页面**：费用明细与设置页同一套头部、居中卡片和吸底操作；退出登录为居中确认卡；“···”菜单项加图标；主界面输入框、示例、空状态与左栏按钮细化圆角和阴影。
- **桌面对话应用式布局（同日第二轮）**：助手改用独立的暖色中性令牌（`agent.module.css` 顶部，浅色 / 深色及跟随系统三套，不再读取画布 `--chrome-*`），强调色只用于发送按钮、新对话图标、问候标记与模型勾选。输入区为圆角卡片：上方输入框，下方工具行左侧为页面上下文与“问答 / 操作画布”，右侧为纯文字模型按钮与发送；模型菜单贴着模型按钮右对齐向上展开，最大高度按输入区到对话区顶部的距离计算。空对话显示衬线问候语，示例改为输入框下方的胶囊（`role=group` “示例问题”）；对话区高度 ≥560px（`.main` 为 size 容器 `agentmain`）时问候语、输入框与示例整体居中，矮窗口保持输入框在底部。左栏“新对话”为带强调色圆形图标的文字按钮，列表去掉图标，当前项加底色；用户消息为暖灰气泡。品牌图标与名称仍为本站自有。
- **我的模型：服务商预设与上游目录（同日第三轮）**：新增连接分三步——① 选择服务商（`logic/myModels.ts` 的 `PROVIDERS`：OpenAI、Anthropic、DeepSeek、Kimi、通义千问、智谱、豆包、Gemini、OpenRouter、硅基流动、自定义；预填官方 HTTPS 地址、系列与协议，地址可改；编辑时按地址主机 `guessProvider` 识别）；② 名称、地址、Key、网关；③ “获取模型列表”调用新增的 `POST /api/workflows/models/catalog`（`DiscoverMyTextModels`，复用管理员目录的 `ai.ModelCatalog` 公网拨号客户端：只读、不写配置、不返回 Key、不计费；代看拒绝；Key 留空时只沿用本人同连接、同地址已保存的 Key，改地址必须重填），在目录中搜索 / 勾选 / 全选，已保存的模型显示为已勾选，取消勾选在保存时删除；不支持目录可“手动添加模型 ID”。每个模型的高级设置（系列、协议、工具、图片、思考、个人参考价）默认收起，一次展开一个。模型菜单默认只列 5 个（网站模型在前，当前模型总在其中），“更多模型…”在菜单内展开全部并显示搜索，重新打开恢复收起。测试：`app/user_text_catalog_test.go`（他人 Key、改地址、私网、`http`、代看均在上游请求前拒绝；不修改已保存模型、不回显 Key）、`http/text_catalog_test.go` 路由严格解码；`canvas-chrome.test.mjs` 服务商预设与菜单收起用例；`agent.browser.mjs` 覆盖服务商切换、无 Key 不请求、获取并搜索勾选、编辑时用已保存 Key 获取、菜单 5 个 + 更多。
- **桌面对话应用式结构（11-18 第四轮）**：左栏占满面板高度，自带顶栏（收起按钮 + 助手名称，浮动时可拖动窗口），头部移入右侧对话区上方、无分隔线；显示对话列表的按钮只在左栏隐藏时出现在头部。对话行悬停显示“⋯”菜单（`usePopover('row')`，重命名 / 删除，删除仍为行内两步确认）。输入区：页面上下文改为输入框上方的附件卡片；左下角“+”菜单（`menuitemcheckbox` 附带当前页面、引用画布任务插入 @）与模式菜单（`menuitemradio` 问答 / 操作画布，带说明，不支持工具时禁用）；右侧模型按钮与发送。空对话按时段问候并带昵称（代看不带）；用户消息为带头像首字的气泡；思考中为旋转的强调色星标与文字。通用上拉菜单逻辑 `logic/usePopover.ts`，视图 `components/AgentPopover.tsx`；Esc 依次关闭这些菜单。
- **第五轮（11-18）**：“+”、模式与模型菜单各自与按钮放在同一定位容器（`.anchor`），贴着按钮向上展开（前两者左对齐，模型菜单右对齐），模型菜单最大高度按按钮到对话区顶部计算。输入框固定在底部，空对话的问候语与示例在对话区居中。删除底部说明行（footer）：费用改为头部右侧的费用标签（合计 / 上限，我的模型显示“不扣本站余额”，代看带“管理员本人费用”，完整说明在提示与无障碍名称中，可点击打开费用明细，到八成变色）；余额不足、超长、未定价、费用上限、其他画布等提醒只在出现时显示在输入框内，平时不显示快捷键说明。
- **左栏隐藏（11-18）**：隐藏对话列表时底部账户区一起隐藏（只在 `sidebarOpen` 时渲染 `AgentAccount`），右上角“···”菜单增加“设置”进入设置页；窄屏且左栏为显示状态时仍为底部账户栏。
- **用量圆环与提醒（11-18）**：删除输入区的提醒行（含“余额不足”）；不能发送或接近长度上限的原因只放在发送按钮的提示（title）里，费用上限与其他画布仍有提示条。后端 `ModelCallDTO` 新增可选 `inputTokens` / `outputTokens`（来自 `chat.Result.Usage.Counts()`，上游未报告为空，不按 0 推断；只作显示，计费以使用记录与钱包为准；旧后端读到忽略），随助手消息保存与返回。前端 `logic/tokenUsage.ts` 汇总本对话用量，取最近一次调用的输入 + 输出作为当前上下文，与模型 `capabilities.maxContext` 比较；输入区模型按钮左侧显示圆环与百分比（无上限时显示 Token 数，≥80% 变色），提示中列出输入 / 输出合计、调用次数、未报告次数。测试：`agent/call_tokens_test.go`、`canvas-chrome.test.mjs`、`agent.browser.mjs`。
- **提示词缓存（11-20，方案一）**：`chat.Request.CacheKey` 非空表示多轮对话，只由智能助手设置（对话级 `agent-` + SHA-256(用户+对话) 前 12 字节，不含正文与编号原文）；单次文本任务不设置，不为不会复用的前缀支付缓存写入。Anthropic Messages：系统提示词（无系统提示词时为最后一个工具定义）、上一轮末尾、本次请求末尾共 3 个 `cache_control` 断点，思考块不带断点，原样回传的上一轮状态不被修改。OpenAI 系列且标准接口：发送 `prompt_cache_key`（中转站与其他系列不发送，避免未知字段被拒）；DeepSeek 等按前缀自动缓存。稳定前缀：页面摘要与问答模式的文档摘录从系统提示词移到本轮提问之后（只用于本次请求，不写入对话）；历史原文窗口改为每 6 轮整体前移（保留 6～11 轮，更早的并入摘要），期间前缀逐字不变。计费不变：缓存读写 Token 仍按输入单价计入（`input + cache_creation + cache_read`），缓存只降低平台的上游成本；以后如需让用户受益，需在价格中增加缓存读取单价并按 `model-billing.md` 发布。测试：`protocol/messages/cache_test.go`、`protocol/{responses,chatcompletions}/cache_test.go`、`agent/prompt_cache_test.go`。
- **验收**：`agent.browser.mjs` 改为操作模型菜单（`data-model` / `data-ref` 仅供测试读取引用），新增：菜单向上展开、分组与打勾、方向键与 Esc、设置页分类进入我的模型、保存后两项出现在“我的模型”组、从菜单进入后焦点返回、440 宽菜单不越界、窄屏设置页分类切换与 Esc；`canvas-chrome.test.mjs` 新增 `modelMenuView` 分组、空提示、代看、搜索与阈值用例。

## 文件范围

| 阶段 | 主要文件 |
|---|---|
| 1 | `backend/internal/pkg/chat/`、`workflow/providers/ai/chat*.go`、`workflow/app/agent_chat*.go`、`agent/`、`0042_agent_threads.*.sql`、`backend/main.go`；`fronted/src/components/Agent/`、`api/agent.ts`、`docsSearch.ts`、画布入口与使用文档；两个 agent 测试脚本与本文/方案 |
| 2 | `agent/canvas_read*.go`、`agent/module.go`/`skills.go`；`logic/agent/canvasContext.ts`、`canvasTools.ts`、`useStoryboardFlow.ts`；对应测试 |
| 3 | `agent/canvas_edit*.go` 与注册/参数验证；`logic/agent/canvasCommandBus.ts`、`canvasParameters.ts`、`useWorkflowGraph.ts`、`editHistory.ts`、`useStoryboardFlow.ts`；使用文档与命令/历史/浏览器测试 |
| 4 | `admin/src/pages/dashboard/settings/agent/`、`api/agent.ts`、后台路由/权限目录、ModelPricing 与使用记录标签；代看 actor 的 ctxutil/admin/agent 适配及只读余额门面；共享 @/文本模型菜单、AiPromptDialog 纯视图复用、交互收尾、测试与验收文档、AGENTS 长期工具规则 |
| 我的模型与协议 | `workflow/providers/ai/{contract,transport,protocol/*,deepseek,openai,anthropic,generic}/`、`ai/registry.go`、`ai/service.go`、`ai/chat.go`；`providers/models/`、`0043_user_model_settings.*.sql`；`workflow/app/{agent_chat,text_billing,text_provider_admin,model_pricing_admin,model_routes_execute,ai_compat}.go`、`text_protocol_billing_test.go`；`agent/{service,dto}.go`、`model_billing_test.go`；`fronted/src/components/Agent/logic/{myModels,useMyModels}.ts`、`components/AgentMyModels.tsx`、`styles/myModels.module.css`、`TextModelSelect/logic/groupOptions.ts`；`admin/src/pages/dashboard/text-models/`、`admin/src/api/textProviders.ts` |
| 六项遗留（计费诊断等） | `agent/{billing,billing_test}.go`、`agent/{dto,service,module}.go`；`workflow/app/{usage_lookup,usage_audit,model_routes_capabilities}.go` 及测试、`agent_chat.go`、`model_routes_admin.go`、`text_provider_admin.go`、`usage_admin.go`；`workflow/domain/usage.go`、`repository/usage.go`、`providers/ai/{service.go,recorded_test.go,testdata/recorded/}`、`protocol/messages/codec.go`；`wallet/charge_states.go`；`admin/permissions.go`、`admin_permissions_test.go`；`mailsettings/private_*`；`pkg/{chat,meter}`、`pkg/publicerr/{site_messages.json,message*.go,testdata}`；`main.go`；用户端 Agent `AgentBilling.tsx`、`billingReport.ts`、`useThreadBilling.ts`、`billing.module.css`、`siteErrors.ts`；后台权限加载、分组能力展示；安全 / 后台 / 助手验收脚本 |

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
