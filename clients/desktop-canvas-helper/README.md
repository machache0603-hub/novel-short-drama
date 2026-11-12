# 画布协议 EXE 辅助程序

独立 Electron 客户端，使用持久化专用 session；与 Chrome 桥接共用 `packages/canvas-protocol/` 协议核心。首版只开放 Fast 单项文生视频。

安装开发依赖后可运行 `npm start`。打包命令：

```powershell
node scripts/package.cjs --electron-dist <Electron44.11.1的dist目录>
```

生成 `artifacts/clients/mojian-canvas-helper-win-x64.zip`，解压整个目录后运行 `MojianCanvasHelper.exe`。此便携包保留完整 Electron 运行环境，不能单独移动 EXE。

网页「画布协议连接」复制配对内容，粘贴到程序，再打开豆包确认会话。新任务由网页画布发起。登录窗口独立于任务窗口，不自动清理 Cookie、不轮换身份。启动后需要手动开始领取，待核对任务需要在网页显式继续。

连接令牌优先使用系统 safeStorage 加密保存；检查点与规范成片位于应用用户数据目录。恢复只读取原任务，成片回传失败保留本地副本。没有提交回执的未知任务不会自动重建。

开发验证可使用 `--smoke --smoke-data=<隔离目录> --smoke-report=<JSON文件> --smoke-image=<PNG文件>`，只加载本地界面，不访问豆包或生成服务。
