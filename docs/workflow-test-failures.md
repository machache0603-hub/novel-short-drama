# d0114d2 的 15 项工作流回归失败复核

复核日期：2026-11-09。执行起点是当前 main `177343d`，它已经包含 `d0114d2` 之后的搜索修复。本节只分析历史失败，没有修改下列测试及其对应的生成、模型、媒体、版本业务代码。保存保护的新测试单独存放。

## 结果与复现方法

- 原 `d0114d2` / 修改前 `0a75607`：`npm run test:workflow` 共 291 项，276 通过、15 失败。
- 当前 `177343d` 和本次保存保护修改后：305 项，291 通过、14 失败，失败名称完全相同。第 1 项已由 `177343d` 修复，原文件内 12 项测试得以执行，并新增 3 项搜索测试，所以总数不是简单减少 1。
- 这 15 个**具体失败点**均归类为「测试过时」：加载器、夹具、组件边界或已变更的展示规则未同步。没有从这些失败中确认计费错误、重复生成或数据丢失，也没有将整个测试套件宣称为通过。测试在第一个断言处停止，后续断言仍需下一轮修正夹具后重新验证；本报告不为尚未执行的断言作保证。
- 分类不是根据“原来就失败”推断：逐项对照当前调用链，并将历史提交导出到私有临时目录，复用本机相同 Node 24.16.0 / React / TypeScript 依赖，运行各提交原有测试。未检出或改写工作区历史文件，未连接上游、未生成素材。
- 历史快照实际复跑：`7b3a846`、`30d9fbb`、`c17da7f`、`d25eb37`、`11ece29`、`9ff7c55`、`576f5d6`、`e95c1c6`、`deede38`、`689f1b2`；搜索加载器另比较 `3632d97` / `9814fb0`。结果稳定，不表现为端口、时区、并发、Windows/Linux 或缺少浏览器的问题。这套用例是逻辑/SSR 测试，不要求 Playwright。
- `7b3a846` 是该测试文件首次入库，已有 8 个失败；`30d9fbb` 是它之后第一次整批变更，再增加 5 个失败。没有可继续二分的细粒度提交，不能把这两次大提交中某个未保存的编辑步骤虚构为唯一根因。下文区分“已定位的通过→失败边界”和“首次可追溯即失败”。

以下命令均在 `fronted/` 执行。除第 1 项外，测试文件统一是 `scripts/workflow-performance.test.mjs`，行号取本轮起点 `177343d`，与 `d0114d2` 的该文件相同。相关源码目录缩写：`logic/`、`components/` 指 `src/pages/storyboard-flow/` 下的相应目录。失败输出只保留断言/栈信息，不抄录 HTML、账号、网址、凭据或提示词正文。

## 逐项分析

### 1. canvas-search.test.mjs 文件加载失败

- 文件/用例：`scripts/canvas-search.test.mjs:1`，是整份测试模块加载失败，不是名为“搜索失败”的单个业务用例；其内部 12 项当时根本没有执行。
- 命令：`node --test scripts/canvas-search.test.mjs`
- 关键输出：`TypeError: Cannot read properties of undefined (reading 'map')`，`image_notices_json_1.default.rules.map`。
- 分类：**测试过时**。该文件自建 `load()` 将 JSON 当 TypeScript 转译，新增 `src/utils/imageTaskNotice.ts` → `backend/internal/pkg/publicerr/image_notices.json` 依赖后，得到的模块不含正确的 `rules`。生产 Vite 构建有正常 JSON 支持。
- 提交证据：`3632d97` 搜索 12/12 通过；`9814fb0` 引入共享 JSON 后变成文件级 0/1；`177343d` 在加载器中按 `.json` 调用 `JSON.parse` 后 15/15 通过。
- 建议：**已在当前 main 修好，本轮不再改**。保留 JSON 依赖加载回归，不能把文件加载失败当成 12 个搜索功能同时失效。

### 2. 图片任务暂停后保留旧图且停止进度展示，继续同任务后恢复阶段进度

- 位置：`scripts/workflow-performance.test.mjs:518`。
- 命令：`node --test --test-name-pattern='^图片任务暂停后保留旧图且停止进度展示，继续同任务后恢复阶段进度$' scripts/workflow-performance.test.mjs`
- 输出：`:534`，`'' !== '已暂停'`。
- 分类：**测试过时**。测试只展开 `MediaNodeContent` 的 JSX 查找状态；当前 `NodeCard` 把状态交给同级 `TaskCardFeedback`，`logic/taskCardFeedback.ts:54` 的 `taskCardStatus()` 明确处理 `imagePaused`。测试前面的暂停状态/保留旧图断言已经通过。
- 提交证据：`7b3a846` 无此用例，`30d9fbb` 首次加入时即失败；不是 `d0114d2` 引入。
- 建议：分别验证纯状态转换和完整 `NodeCard + TaskCardFeedbackProvider` 的渲染，继续检查暂停后无进度、原任务身份不变，勿把状态再搬回媒体组件迎合旧断言。

### 3. 图片重新生成时保留当前原图，仅以紧凑提示展示新任务阶段，且不改任务或版本

- 位置：`scripts/workflow-performance.test.mjs:658`。
- 命令：`node --test --test-name-pattern='^图片重新生成时保留当前原图，仅以紧凑提示展示新任务阶段，且不改任务或版本$' scripts/workflow-performance.test.mjs`
- 输出：`:674`，`Cannot read properties of undefined (reading 'props')`。
- 分类：**测试过时**。同样在 `MediaNodeContent` 内找已经移动的 `role=status`。`logic/nodeViews.ts:193` 仍计算 `imageProgressCompact`，`taskCardStatus()` 用它返回“新图生成中”，`full` 根据是否已有媒体确定。
- 提交证据：`7b3a846` 无此用例；`30d9fbb` 首次加入即失败，此后各快照一致。
- 建议：在真实卡片层验证紧凑反馈，媒体层仅检查旧资产仍显示；继续独立验证任务/版本未改写。

### 4. 无旧图仍全幅显示进度，新图发布后的99%加载门槛不因旧图已加载而消失

- 位置：`scripts/workflow-performance.test.mjs:684`。
- 命令：`node --test --test-name-pattern='^无旧图仍全幅显示进度，新图发布后的99%加载门槛不因旧图已加载而消失$' scripts/workflow-performance.test.mjs`
- 输出：`:691`，`Cannot read properties of undefined (reading 'props')`。
- 分类：**测试过时**。首个 UI 断言仍找旧媒体进度元素。当前 `TaskCardFeedback` / `TaskCardNotice` 负责全幅反馈；`nodeViews.ts:99,188-195` 仍通过当前资产的加载状态推导进度。这个异常提前中断，不能据此宣称后续 99% 门槛断言已经验证通过。
- 提交证据：`30d9fbb` 首次加入即失败，前一提交无该用例。
- 建议：把资产身份/99% 逻辑和卡片呈现拆开验证，再覆盖旧资产已加载、新资产未加载的异步浏览器场景。

### 5. 视频输入显示可编辑来源、本块生效说明与恢复入口

- 位置：`scripts/workflow-performance.test.mjs:1267`。
- 命令：`node --test --test-name-pattern='^视频输入显示可编辑来源、本块生效说明与恢复入口$' scripts/workflow-performance.test.mjs`
- 输出：`Cannot destructure property 'refs' of 'references' as it is undefined`。
- 分类：**测试过时**。`components/VideoInputComposer.tsx:18-21` 要求独立的 `references` 属性，测试仍只提供旧 composer/flow。生产 `VideoPromptDialog` 从 `useVideoReferences` 传入它；不是生产调用处缺参。
- 提交证据：`7b3a846` 首次入库即失败，没有此前可通过的该测试版本；后续复测均相同。
- 建议：使用完整、类型对齐的 references 夹具，并验证“恢复上游输入”交互及仅本块生效，不只查 HTML 文本。

### 6. 连线输入按任务类型分流：文字任务保留本块正文，直通任务显示上游原文

- 位置：`scripts/workflow-performance.test.mjs:1543`。
- 命令：`node --test --test-name-pattern='^连线输入按任务类型分流：文字任务保留本块正文，直通任务显示上游原文$' scripts/workflow-performance.test.mjs`
- 输出：`:1562`，实际 `''`，预期 `[多行测试夹具正文]`；前面的 `assembleAutomaticInput()` 内容断言通过。
- 分类：**测试过时**。`fixture()` 只造 `runStates.status=done`，不提供任何 `resultHistory`。`logic/nodeViews.ts:117-125,222-225` 对直通结果编辑器故意返回 `inputLoading=true`，等待可编辑结果版本；`resultTextEditing.ts:3` 只从版本历史识别结果。该用例却直接断言它已完成加载。
- 生产链证据：`useStoryboardFlow.ts` 的 `openNodeDetails()` 会调用完整 `getWorkflow()` 补回缺失的版本；后端 `app/service.go` 的 `Get()` 用 `archiveNodeResults()` 从历史及 `LastRun` 补齐版本。因此这里不是已证实的“后端丢了上游文本”。若持久化历史和 LastRun 都损坏，属于另一种需要单独调查的数据异常，不能由本夹具推断。
- 提交证据：`7b3a846` 首次入库已失败；`30d9fbb` 及当前一致。
- 建议：分为“缺失版本先显示加载”与“补齐版本后显示完整原文”两例，保留文字节点只编辑本块正文的断言，增加完整 API→编辑器的加载测试。

### 7. 画布按全部节点边界居中，支持负坐标、图片尺寸和空工作流

- 位置：`scripts/workflow-performance.test.mjs:1589`。
- 命令：`node --test --test-name-pattern='^画布按全部节点边界居中，支持负坐标、图片尺寸和空工作流$' scripts/workflow-performance.test.mjs`
- 输出：`:1596`，`Math.abs(snapshot.center.y - 130) < 1e-9` 为 false。
- 分类：**测试过时**。`logic/canvasViewport.ts:56-65` 明确按所有边界缩放，但顶部固定预留 76px 工具栏空间，不再将纵向几何中心固定为 130。负坐标、缩放范围及空画布仍有各自逻辑。
- 提交证据：`7b3a846` 代码已是顶部留白策略，测试首次入库即失败；`d25eb37` 的前后快照都失败，不能归咎于那次整理优化。
- 建议：按现行顶部留白规则测实际屏幕边界、最小缩放及空画布，另测窗口尺寸变化；不要继续要求旧的纵向中心常数。

### 8. 视频输入与参数在同一编辑器，旧参数弹窗不渲染且系统模型无 Token 表单

- 位置：`scripts/workflow-performance.test.mjs:2106`。
- 命令：`node --test --test-name-pattern='^视频输入与参数在同一编辑器，旧参数弹窗不渲染且系统模型无 Token 表单$' scripts/workflow-performance.test.mjs`
- 输出：`:2119`，编辑器 SSR HTML 不匹配 `/本次生成未完成，请检查任务设置或联系本站客服/`。
- 分类：**测试过时**。任务错误现在显示在卡片反馈区，编辑器的校验通过 `TaskCardFeedbackPortal` 提交给卡片。测试只 SSR `TaskInstrDialog`，没有卡片容器/Portal 目标；`logic/taskCardFeedback.ts` 仍将失败状态映射为公开错误提示。
- 提交证据：`7b3a846` 通过 → `30d9fbb` 失败。两者相邻，边界已定位；后来 `e95c1c6` 前后都失败，不能把起点记成它。
- 建议：参数、输入框、无 Token 表单继续在编辑器测试；失败提示在包含卡片的浏览器测试验证，同时断言上游错误原文不泄露。

### 9. 视频模型只展示名称，移除来源与服务商展示但保留真实引用和自定义名称

- 位置：`scripts/workflow-performance.test.mjs:2252`。
- 命令：`node --test --test-name-pattern='^视频模型只展示名称，移除来源与服务商展示但保留真实引用和自定义名称$' scripts/workflow-performance.test.mjs`
- 输出：`:2266`，`undefined !== ''`，读取 `view.modelNotice`。
- 分类：**测试过时**。`logic/useVideoEditor.ts:35-63` 已无该返回字段，使用 `modelValue`、`modelChoices`、`missingModel`、`canGenerate`、`generationHint`；实际提示由 `useVideoSubmission` 消费，模型名称仍由 `videoModelDisplayName` / `videoModelSelectLabels` 生成。
- 提交证据：`7b3a846` 首次入库即不匹配，`30d9fbb` 和当前一致。
- 建议：测试真实下拉名称、选择值与用户自定义名，独立验证安全提示；删除对不存在的中间字段的断言，而非添加空字段使测试表面变绿。

### 10. 视频模型菜单保留失效引用与未就绪原因，不自动切换模型

- 位置：`scripts/workflow-performance.test.mjs:2278`。
- 命令：`node --test --test-name-pattern='^视频模型菜单保留失效引用与未就绪原因，不自动切换模型$' scripts/workflow-performance.test.mjs`
- 输出：`:2285`，`Cannot read properties of undefined (reading 'disabled')`，寻找已经失效的下拉选项。
- 分类：**测试过时**。`useVideoEditor.ts:47-52` 明确规定：失效引用不再作为型号名称显示，下拉退回中性空状态，但**不改写节点中的 modelRef**；缺失或未就绪模型 `canGenerate=false`，已发布未就绪选项仍禁用。
- 提交证据：`7b3a846` 首次入库已采用该规则并失败。
- 建议：分别验证节点引用保持、选择器空状态、不可生成、手动选择有效型号后恢复；不要求伪造一个已下架的选项。未发现由此自动换模型或产生费用的证据。

### 11. 视频模型与协议移除模拟入口，旧后端响应也不能重新添加或发起模拟

- 位置：`scripts/workflow-performance.test.mjs:2322`。
- 命令：`node --test --test-name-pattern='^视频模型与协议移除模拟入口，旧后端响应也不能重新添加或发起模拟$' scripts/workflow-performance.test.mjs`
- 输出：`:2339`，`assert.match(view.modelNotice, /已移除/)` 的实际参数为 undefined。
- 分类：**测试过时**。同第 9 项的已删除字段。该失败之前的模拟型号过滤和 `canGenerate=false` 断言通过；`videoModels.ts` 的 `selectableVideoModels`、`videoRunIssue`、`videoModelFormError` 仍拒绝模拟协议。
- 提交证据：`7b3a846` 首次入库已失败，后续相同。
- 建议：改验实际卡片提示及提交前校验，保留拒绝模拟、不得改写历史产物的断言，避免因一个不存在的展示字段跳过后半段安全检查。

### 12. 精简模型名称不隐藏缺失配置、失效模型和模拟生成提示

- 位置：`scripts/workflow-performance.test.mjs:2350`。
- 命令：`node --test --test-name-pattern='^精简模型名称不隐藏缺失配置、失效模型和模拟生成提示$' scripts/workflow-performance.test.mjs`
- 输出：`:2354`，`undefined !== '系统 Token 未配置'`。
- 分类：**测试过时**。用例要求旧 `modelNotice` 原样复述配置错误；现在生成按钮/卡片通过 `useVideoSubmission.ts:32-41` 显示“请先在生成配置中选择可用模型”，配置详情留在 `components/ModelSettingsDialog.tsx:146`，并保持不可生成。缺失模型显示策略也已改成中性空状态。
- 提交证据：`7b3a846` 首次入库已失败。
- 建议：先按目前的“公开操作提示＋配置页详情”规则重写断言。若希望在卡片中进一步区分下架/未配置，应作为下一轮明确的体验变更，只显示已净化的本站提示，不直接恢复上游配置错误原文。

### 13. 全部任务输入编辑器只显示一个正文区域，文字任务保留本块编辑

- 位置：`scripts/workflow-performance.test.mjs:2542`。
- 命令：`node --test --test-name-pattern='^全部任务输入编辑器只显示一个正文区域，文字任务保留本块编辑$' scripts/workflow-performance.test.mjs`
- 输出：`TypeError: flow.resultTextSources is not a function`，来自 `components/ResultTextEditor.tsx`。
- 分类：**测试过时**。手写的最小 flow 夹具缺少结果编辑器依赖；生产 `useStoryboardFlow` 返回 `resultTextSources` 等接口。异常发生在渲染准备阶段，还没执行“正文只能有一个”的断言。
- 提交证据：`7b3a846` 首次入库即失败，不能追到更早的独立通过版本。
- 建议：建立共享、类型校验的 FlowController 测试夹具，分别覆盖输入/输出/文字/图片/视频，检查正文计数以及来源引用，不把缺失函数用任意空值掩盖。

### 14. 图片浮层区分当前输出、历史、生图参考和未配置模型状态

- 位置：`scripts/workflow-performance.test.mjs:3342`。
- 命令：`node --test --test-name-pattern='^图片浮层区分当前输出、历史、生图参考和未配置模型状态$' scripts/workflow-performance.test.mjs`
- 当前输出：`TypeError: flow.imageTaskLocked is not a function`，来自 `logic/useImageTaskPanel.ts`。
- 分类：**测试过时**。现有夹具没有真实控制器的图片任务锁定接口；而该用例更早已经因为图片浮层职责改变而失败：`30d9fbb` 当时找不到 `aria-label="上传当前图片"`。生成任务的参考素材操作与纯图片素材操作现在分开。
- 提交证据：`7b3a846` 通过 → `30d9fbb` 首次失败；`11ece29` / `9ff7c55` 前后都失败，后者新增独立图片锁定后，首个失败点变成缺少 `imageTaskLocked`。不能把“新异常栈”误认为“这次才首次退化”。
- 建议：补齐真实只读/锁定/模型加载状态夹具，按当前生成任务与纯素材各自职责拆分测试，再验证历史只预览、采用才回写的边界。

### 15. 上传产生纯图像块，展示与右键均没有任务编辑入口

- 位置：`scripts/workflow-performance.test.mjs:3440`。
- 命令：`node --test --test-name-pattern='^上传产生纯图像块，展示与右键均没有任务编辑入口$' scripts/workflow-performance.test.mjs`
- 输出：`:3452`，`assert.ok(menu.includes('素材另存为'))` 为 false。
- 分类：**测试过时**。`components/FlowContextMenu.tsx` 下载项已经统一为浏览器原生下载，原“素材另存为”站内交互按需求退役；纯素材没有任务编辑入口的前面断言通过。
- 提交证据：`deede38` 通过 → `689f1b2` 失败，边界与下载交互替换一致。
- 建议：断言“下载”入口存在并调用浏览器下载处理器，继续断言无生成/任务编辑入口；不要恢复站内另存为和下载进度面板。

## 下一轮建议与本轮边界

优先修测试加载器/共享夹具和组件边界（第 2–6、8、13、14 项），让原本被提前异常截断的后续断言真正执行；再按已确认的产品规则更新布局和型号提示断言（第 7、9–12、15 项）。第 1 项已经修复。本轮没有实施这些测试或业务修复。

额外环境记录：Windows `go vet ./...` 通过，`go test ./...` 的既有 `mailsettings/TestSaveReloadAndSecret` 报 `private file required`（POSIX 0600 权限断言）；该包本轮无改动，Linux 全量通过。这不是上述 15 项之一，也不是保存保护新增的工作流失败。后端正式验收和发布二进制均在 Linux 隔离源码目录完成。

本机取证原始日志位于 `Temp/novel-save-guard-20261109/`（历史快照、原/改后 workflow 日志、搜索提交比较）；旧 d0114d2 对照日志位于 `Temp/novel-save-rejection-20261109/`。这里只提交去隐私的结论及复现命令，不提交测试输出中的大段 HTML 或业务数据。

## 画布智能助手验收补充（2026-11-16）

智能助手任务开始前源码 `c440665^` 与任务完成源码分别执行用户端 `npm run test:workflow`，均为 346 项、323 通过、23 失败，逐名集合相同，无新增或消失。当前全部 23 个名称及命令见 [canvas-agent.md](canvas-agent.md#如实保留的失败与基线)；这次对照不替换上文历史原因分类，也未修改这些断言。

Windows 全量后端另复现 `workflow/repository/TestConnectorStatusConcurrentSaveAndReadNeverSharesMutableObjects` 临时文件 rename 被拒绝，原始基线 `-count=30` 同样复现；相关 canvas_video 文件未改动。Linux 一轮曾有 `workflow/app/TestRouteUpstreamDistinctPricesAreFreshAndReadOnly` 报 `registry locked during network fetch`，基线和当前各重复 30 次均复现一次；最终 Linux 全量 vet/test/build 和 agent/协议/代看 race 通过。两类失败均保留日志，不以最终通过抹去早前失败；原有 Windows POSIX 0600 权限失败也继续登记。

## 智能助手修复发布前 Linux 补充（2026-11-17）

本机 QEMU/WHPX、Linux 6.12.51、Go 1.26.3，`GOMAXPROCS=2`、包并行 2。首轮完整测试为 2216 通过、21 条件跳过、1 失败，失败名为 `workflow/app/TestNodeSubmissionCanvasRestoresOriginalAPIStatusAndSavedResultAfterRestart`：`node_submission_test.go:256` 的“画布未按原资产恢复结果显示”，读取仍得到 running 状态。该测试和单节点提交实现本次均未改动；未修改的 HEAD 基线 `aadf1a2` 与当前冻结源码，各按原断言 `-count=30` 复现 18 次、21 次同名失败。命令为 `CGO_ENABLED=0 go test -p 2 -count=30 -json ./internal/modules/workflow/app -run '^TestNodeSubmissionCanvasRestoresOriginalAPIStatusAndSavedResultAfterRestart$'`。由此确认基线也存在该失败，具体原因仍待独立排查，不将其算作通过，也未放宽断言或顺带修改任务恢复流程。

本机初次引导脚本缺少 httpd applet、网卡尚未就绪时下载失败，均在产品测试前修正；首轮离线依赖校验因缺少传递版本的 `.mod` 元数据失败，改用 Go 官方代理补齐后原命令通过，`go.mod/go.sum` 保持原字节。原始日志、冻结清单及最终检查在 `D:/Temp/novel-agent-followup-20261117/`，本轮发布回执另记最终检查结果。

## 六项遗留处理后的基线变化（2026-11-17，本地）

- **用户端 `test:workflow`**：372 项中 349 通过、23 失败，失败名与 [canvas-agent.md](canvas-agent.md#如实保留的失败与基线) 登记的 23 项逐名一致。新增的 3 项都是助手相关单测。
- **Windows `mailsettings/TestSaveReloadAndSecret`**：原先把 POSIX 0600 直接用于 Windows。实测发现 Windows 上新建的文件确实会继承过宽的父目录权限，现在保存时改为仅当前用户的受保护 DACL。测试按平台拆分：Unix 检查 0600 / 0700，Windows 读取实际 DACL。Windows 与 Linux 两边都通过，不再作为既有失败登记。
- **`fronted/scripts/security.browser.mjs`**：修改前在后台权限接口 404 处失败，退出码 1，文本模型发布前的基线 `a4cbfb4` 同样复现。权限接口、文案来源和代理清理修复后，原脚本退出码为 0。
- **`admin/scripts/admin-console.browser.mjs`**：基线 `a4cbfb4` 因夹具缺少 `/api/admin/agent/settings` 失败。补齐只读夹具数据后通过，原有断言没有放宽。
- **新登记的 Linux race 偶发失败 `workflow/app/TestRouteUpstreamConcurrencyBoundAndCancellation`**：
  - 现象：`model_routes_upstream_test.go:274` 报“cancelled request fetched additional channels 5/6”，无 DATA RACE。
  - 复现条件：在 `-race` 下按 `Agent|Text|Route|Model|Billing|Protocol|Usage|Capabilit|Audit|Permission` 筛选运行 `workflow/app`。
  - 对照：当前代码 14 次中失败 2 次；未修改的 HEAD 基线 13 次中失败 1 次；单独运行该用例时两边各 20 次全部通过。
  - 原因：两个并发请求共用父 context，取消逐个传到子 context；先被取消的请求释放的名额，可能被另一请求尚未收到取消的等待者取走，从而多发一次查询。
  - 处理：相关代码和测试本次未改动，断言没有放宽，留待单独修复。

## 复核后最终验证补充（2026-11-17，Go 1.26.3）

- **Linux 全量**：冻结源码在 Go 1.26.3 下运行 `go test -json ./...`，2305 通过、5 跳过、0 失败。跳过项与原因见 [canvas-agent.md](canvas-agent.md)「复核后最终验证」，原始 JSON 与退出码保存在本机证据目录。
- **`TestRouteUpstreamConcurrencyBoundAndCancellation`**：本轮 race 中当前代码 6 轮、HEAD 基线 5 轮都没有复现。此前 Go 1.26.4 下的对照（当前代码 14 次失败 2 次、基线 13 次失败 1 次）仍然有效，继续作为既有偶发失败登记，不视为已修复；断言和相关代码未改动。
- **用户端 `test:workflow`**：373 项中 350 通过、23 失败，失败名与基线逐名一致。
