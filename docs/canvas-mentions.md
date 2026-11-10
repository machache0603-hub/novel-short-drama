# 画布编辑栏的 @ 图片引用（2026-11-10）

图片和视频任务编辑栏输入 `@`，或点击工具栏的 `@`，可选择三个来源：

- 已连线 / 已添加素材：保留原有引用及节点身份；输入名称后按 Enter 可直接引用匹配项。
- 从画布选择：列出当前画布中已有图片的任务块，显示名称和缩略图，可继续输入名称筛选。只取当前图片，不取旧版本、不包含当前任务自身或空图片块。
- 从资产库选择：打开原有带搜索、目录和分页的选择器，只显示图片，支持多选；点“插入引用”或双击素材完成选择。

新增来源针对图片参考。已有音频、视频等附件的引用保持原样；没有增加主体库或运镜能力按钮。选图不会自动提交生成，也不会改变型号或生成模式。首尾帧仍需按原方式指定首帧和尾帧。

## 行为边界

选中后补充当前任务的参考图，并在原光标位置插入真正的原子引用标签，不使用“图一 / 图二”普通文本。多选保持选择顺序，按资产 ID 去重；已连线图片复用原节点引用。选择其他画布图片时保存当前资产引用，不创建连线或增加任务执行依赖。图片任务的当前成图、历史及版本选择不受影响。

打开资产库前记录当前编辑器、工作流/节点身份、序列化正文、显示文字和 DOM 光标边界。确认前复核身份、正文及边界，使用最新权限和模型限制。编辑器关闭、切换任务、正文变化或源图片版本变化后，旧选择不能写入当前任务。DOM 边界按节点路径保存，区分上一段末尾与下一段开头，避免吞掉换行。

取消和 Esc 保留正文与原有参考，恢复输入位置；资产库 Esc 不关闭后面的任务编辑器。选择器内支持键盘焦点循环，@ 菜单支持上下键、Enter、子菜单返回。管理员只读代看不能编辑或打开引用菜单。菜单适配明暗主题及 390px 窄屏。

新来源提交前统一校验素材类型、当前模型最大图片数量和大小；图片生成沿用单张 <50MiB、合计 <80MiB，视频沿用模型限制，豆包参考图单张 ≤30MiB、合计 ≤200MiB。超限时不添加部分素材，也不插入引用。服务器原有鉴权和生成前校验保持。

## 实现

- `composerReferenceSources.ts`：只在打开画布来源时建立候选，复用既有资产库选择器。
- `mentionReferencePatch.ts`：引用去重、模型限制及原子补充素材，不触碰生成结果。
- `referenceInsertion.ts`、`useVideoComposer.ts`：光标书签、身份检查、原生引用插入及键盘交互。
- `useMentionAssetDialog.ts`：资产库焦点及取消处理；组件仅渲染，效果与逻辑位于 `logic/`，样式位于 `styles/`。

无需后端、管理端、扩展、托管服务、配置或数据库迁移。

## 验证

Browser plugin 不可用，使用现有 Playwright 和真实 Chromium，对实际构建配隔离本地 API 验证，没有读取生产素材或触发真实生成。

- `npm run lint`、`npm run build` 通过；仍有原有分包体积提示。
- `node --test scripts/composer-mentions.test.mjs scripts/asset-picker.test.mjs scripts/browser-video-reference-limits.test.mjs scripts/reference-disconnect.test.mjs`：13 项通过。
- `node scripts/composer-mentions.browser.mjs`：14 组通过，覆盖中间/段首光标、多选顺序、取消/Esc、匹配后 Enter、正文变动/编辑器切换后迟到选择、超限、自动保存、图片结果保留、只读、明暗和窄屏；无 pageerror。
- `node --test scripts/ref-input.browser.test.mjs`：6 项通过；使用 `PLAYWRIGHT_MODULE` 指向现有托管服务的 Playwright。
- `node scripts/canvas-save.browser.mjs`：原保存保护、切换和草稿恢复的 18 组检查通过。
- `npm run test:workflow`：305 项，288 通过、17 失败；失败名称与已核实的 `48d276c` 基线完全一致。本轮没有修改旧回归用例或扩大生成/计费逻辑。

本机截图与回归对比位于 Temp/novel-mentions-20261110。发布与回滚见 [deployment-aivideo.md](deployment-aivideo.md)。
