# DB3 / DB4 审核失败原节点重试发布回执

**2026-11-14 23:49:09（UTC+8）已配套发布**到 `releases/20261114-canvas-retry`，前版 `releases/20261114-canvas-overview`。后端 API PID **2950219**；原生托管 PID **2914547 / 0.1.41** 及管理后台保持，仅重启 API。新提交排空后全站活动生成0再切换，切换保护核验 **46.35秒**、含等待和公网核验 **687.7秒**；原用户任务自然完成，强制终止0，准入及工作器门闸均已恢复。**1367份元数据备份逐份读回、451份原任务/检查点、13份图片/账务、2191份旧静态保持**，51份公网文件及固定签名更新源逐hash核验。文件存储模式，无迁移、依赖、配置或环境变量新增；本代理未恢复、重提旧任务，也未在生产上传或生成。

最终 Linux **18项门禁**通过：`go vet ./...`、`go test ./...`（**1917通过 / 12条件跳过 / 0失败**）、`go build ./...`、相关 race；**185 CJS、206原生、23托管、16后台、107前端专项**通过，前后台lint/build通过。完整用户端工作流与精确基线 `298836f6ebdafc0a7fd8fa6fba2b89791aebddd5` 同为 **310通过 / 20既有失败**，原退出码1和失败名称逐项保留，没有新增失败，不能称全量全绿。Linux实际45份UI字节完成14组浏览器回归；公网45份字节全部与该镜像相同，并另跑原节点重试5项隔离界面验收，1440桌面/440窄屏及明暗截图已查看。业务API全部为loopback夹具。

真实Electron与MV3桥接隔离重试各验证：一次新提交、一次夹具媒体回传、零素材上传/零工作区创建；普通双运行时并行链路与三配置六任务/10图+1视频回归通过。8项隔离真实安装/重装/卸载保留旧0.1.1配对、Cookie和未知检查点通过，更新界面8项通过。上述不等同于真实上游重试、真实视频解码或审核通过验收。

用户需手动更新 **EXE0.1.14、画布协议Chrome桥接0.1.10**，保留原用户数据和配对；DB4原节点重试需要运行新版EXE本地引擎，Chrome单会话兼容模式保持原行为。DB1/DB2原生0.1.41无需更新。刷新网站后使用。旧97原会话已清理且两次许可耗尽，只能重新生成；只有新版观察到并短期保留的原会话、剩余许可、原节点核对完整才可重试。原节点重试仍是新上游生成，可能再次审核失败。

源码实现 `dba7a5e7cd330b44dacb8cfa37624cabe8eb8276` 已推送GitHub；完整46份改动文件、测试汇总和公网截图在 `artifacts/deployment/20261114-canvas-retry/`。冻结源清单SHA256 `667e8df69fa3806e475f1cd12da3916a3f0c3d9fc591a1343ec8226711d89976`，后续仅补交付文档，不改变已构建源码。长期备份 `/var/backups/dreamfactory/20261114-canvas-retry/` 保留元数据读回、原门闸、工具及构建/测试证据；`tools/` 以0600保存，目录0700。**新retrySource或会话保留元数据持久化后，禁止直接降级旧后端或还原业务备份**；应保留兼容后端仅回退静态，或兼容前滚。原任务、账务和图片不得覆盖。

包摘要：安装器 `cb6589c9a95fe41ffd5c0ca0846aef29fa9fa1b61c875063e102a7ed7fb9f29f`（114514747字节），便携ZIP `01490d67e3cb23af8e053053f0894d886ba32611388a8a7ad69ec2cc0e8fe4e8`，桥接ZIP `13b95845686b458193c4e74cfc721225969f76e891f0d4f96f0bd8a3e4b2567a`，签名清单 `4e29352e063c5fa108383cc874474d34ac5555b834a73f2b8661afe79e4e097e`。后端 `127126d325b2dcd86b50e5be988c009e1023a5cd6bb7ac79eda59e712e00869a`；原生ZIP仍为 `7e3a007b7db5e0c7563d16ffcbee92fb90657dd6a5a0f62d9b658d5f1011cdd2`。更新清单签名不等同于Windows Authenticode签名。

首次失败与修正均保留：夹具媒体字段url/mediaUrl、cleared=false断言及Go测试变量遮蔽已按真实契约修正；缺失私有Electron/旧版QA运行目录后用同版本运行时和原0.1.1应用重建隔离目录；并行打包/前端摘要门禁冲突改为顺序执行后通过。预许可暂停继续时的新request编号保留问题已修正并补停止/许可竞争测试，最终源码、包、安装QA及18项门禁全部重建重跑。嵌套SSH只读命令引号失败改为固定脚本；所有原失败记录保留，未放宽身份/摘要断言。服务器约1Mbps导致首次全量包传输过慢，只对本次发布暂存文件采用Git二进制差分传送（35997字节重建273079587字节），重建文件全量SHA256与10项冻结输入完全核对；**没有改变用户端更新器为差分更新**。

改动文件：

```text
AGENTS.md
CLAUDE.md
backend/internal/middleware/browser_video_test.go
backend/internal/middleware/middleware.go
backend/internal/modules/workflow/app/canvas_video.go
backend/internal/modules/workflow/app/canvas_video_profiles.go
backend/internal/modules/workflow/app/canvas_video_references.go
backend/internal/modules/workflow/app/canvas_video_retry.go
backend/internal/modules/workflow/app/canvas_video_retry_test.go
backend/internal/modules/workflow/app/canvas_video_scheduler.go
backend/internal/modules/workflow/app/canvas_video_usage.go
backend/internal/modules/workflow/app/canvas_video_worker.go
backend/internal/modules/workflow/domain/canvas_video.go
backend/internal/modules/workflow/http/canvas_video.go
backend/internal/modules/workflow/http/canvas_video_retry_test.go
clients/desktop-canvas-helper/app/executor.cjs
clients/desktop-canvas-helper/app/main.cjs
clients/desktop-canvas-helper/app/profile-pool.cjs
clients/desktop-canvas-helper/package-lock.json
clients/desktop-canvas-helper/package.json
clients/desktop-canvas-helper/tests/profile-pool.test.cjs
clients/desktop-canvas-helper/ui/renderer.js
docs/canvas-protocol-profiles.md
docs/deployment-aivideo.md
docs/doubao-canvas-protocol.md
extensions/doubao-canvas-bridge/background.js
extensions/doubao-canvas-bridge/manifest.json
extensions/doubao-canvas-bridge/offscreen.js
fronted/scripts/canvas-protocol.test.mjs
fronted/scripts/canvas-retry.browser.mjs
fronted/src/api/canvasVideo.ts
fronted/src/pages/storyboard-flow/components/CanvasRetryDialog.tsx
fronted/src/pages/storyboard-flow/components/CanvasVideoDialog.tsx
fronted/src/pages/storyboard-flow/components/StoryboardFlowEditor.tsx
fronted/src/pages/storyboard-flow/logic/canvasFailure.ts
fronted/src/pages/storyboard-flow/logic/nodeViews.ts
fronted/src/pages/storyboard-flow/logic/taskCardFeedback.ts
fronted/src/pages/storyboard-flow/logic/useCanvasRetryChoice.ts
fronted/src/pages/storyboard-flow/logic/usePausedVideoControl.ts
fronted/src/pages/storyboard-flow/logic/useStoryboardFlow.ts
fronted/src/pages/storyboard-flow/styles/canvasRetryDialog.module.css
packages/canvas-protocol/client.js
packages/canvas-protocol/core.js
packages/canvas-protocol/progress.js
packages/canvas-protocol/retry.test.cjs
packages/canvas-protocol/tests/parallel-runtime.browser.cjs
```
