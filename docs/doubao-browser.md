# 豆包个人账号浏览器连接

画布顶部「更多 → 豆包个人账号」下载扩展，解压后用 Chrome / Edge 开发者模式加载。浏览器扩展不需启动调试端口，也不复制日常浏览器配置。用同一浏览器登录豆包，生成一次性连接码并粘贴到扩展。连接码有效期五分钟，使用一次后失效；网站仅保存连接凭证的 SHA-256 摘要，不读取或保存豆包 Cookie、密码。

连接后关闭设置窗口，视频模型列表出现该浏览器的 Seedance 2.0 / Fast。单独发送视频任务，个人账号额度由豆包网页处理，本站不扣平台模型费用。支持文字与最多九张参考图，每张不超过 5MB；沿用现有参考图鉴权、引用替换和任务标题命名。音频、视频附件、首尾帧和自动执行下游暂不开放。页面可请求 5/10/15 秒、720p、16:9/9:16/1:1；扩展必须从网页控件核对这些值，账号不具备相应选项时停止提交，不以提示词冒充参数设置。

每个浏览器连接串行处理任务，等待阶段在任务卡显示位置/队列总数。网页排队没有可核对的号码时只显示阶段。浏览器需保持运行；关闭标签页后，已确认会话可以重新打开继续查询。扩展会在首次下载时申请该视频文件域名的访问权限，允许后回传到原任务块和资产库，保留旧版本。

提交前分别将提交意图写到服务器和扩展本地，点击发送只发生一次。断线、页面变化、验证码和未确认提交会暂停自动操作；在扩展点「打开任务页面」核对，再「继续检查」。提交结果不确定时不会重发，下载失败只重试回传。本站「停止」停止等待和回传，已经提交的网页任务须在原页面取消。

接口：用户会话管理 `/api/workflows/browser-video/devices` 与 `/pairing`；独立设备凭证访问 `/api/browser-video/pair`、`/claim`、`/jobs/{id}/events`、`/references/{assetId}` 与 `/result`。设备凭证只能读本设备任务明确列出的素材，只能更新本设备任务。所有错误由本站固定文案映射，页面原文和下载地址不进入用户任务错误提示。结果上传有 200MB 限制，最多同时接收两个视频；工作流级锁、生成 ID 和发布日志保护重试与重启恢复。

持久化：有数据库时使用迁移 `0038_workflow_browser_video`；否则使用现有 WORKFLOW_DATA 下的 `browser-video/{userID}.json`，无需新增环境变量。当前进程与其他工作流执行器相同，使用单应用实例；多实例部署前需要将设备队列的写锁改为数据库事务租约。

扩展代码位于 `extensions/doubao-browser/`。前端 `npm run build` 自动从这些源文件生成下载 ZIP，不提交生成物。无第三方扩展依赖或混淆代码。

验证：Go 测试覆盖账号隔离、单次配对、撤销、持久化队列、禁止重复提交、停止、重启续查、产物去重和历史；Node 测试覆盖状态恢复和 URL 边界；Playwright 隔离页面测试覆盖参数核对、提示词换行、唯一发送、指定会话及排除旧视频。真实豆包界面随账号和版本变化，发布前后须在已登录账号中完成一次真实任务验收；模拟测试不代表真实账号验收。

```powershell
node --test extensions/tests/browser-video.test.mjs
# 设置为本机已安装的 Playwright 模块入口，或安装环境中直接 import playwright
$env:PLAYWRIGHT_MODULE = 'file:///path/to/playwright/index.mjs'
node extensions/tests/adapter.browser.mjs
```

调研参考：[Chrome 扩展跨域请求文档](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests)、[codex-doubao-bridge](https://github.com/xinyu68/codex-doubao-bridge)。本项目使用独立实现，未接入其本地服务或私有协议。
