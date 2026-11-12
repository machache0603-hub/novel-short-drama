# Seedance Fast 访客会话实施计划

已在全新未登录豆包环境中验证 Fast 实际出片，并完成 Chrome 桥接到真实隔离画布的完整回传。访客会话可以自然获得网站 Cookie，无需导入现有登录 Cookie；实际可用性仍以服务端对该会话的返回为准。

## 执行顺序

| 步骤 | 工作 | 验收证据 | 当前状态 |
| --- | --- | --- | --- |
| 1 | 对照工具包与共享协议，只读检查全新访客环境 | 新 profile 初始 Cookie 为 0；页面及 aid/device_id 参数状态；没有工作区写请求 | 已完成 |
| 2 | 补齐访客优先初始化与界面说明 | 无前置登录硬门槛；服务端明确要求登录、验证或权限时准确提示；未知写操作不重试 | 已完成 |
| 3 | 受控验证一次 5 秒 Fast 任务 | Electron 原生访客实际受理、生成、取回并解码；创建/节点/提交各一次 | 已完成 |
| 4 | 验证 EXE、Chrome 与隔离画布的回传 | Chrome 实际扩展连接真实隔离 Go 画布，经真实远端生成后入库、归档与播放；双端真实成片回传另有协议隔离验证 | 已完成 |
| 5 | 回归与重新打包 | 回归、Chrome 只读观察、0.1.1 包 CRC/源码/镜像及独立 EXE 启动核对通过 | 已完成 |

## 后续：0.1.2 安装包与软件更新

本次新增范围是可选择目录的 Windows 安装向导，以及软件中的「检查更新」「下载更新」「安装更新并重启」。0.1.1 上述五步及真实出片记录保留；0.1.2 已完成本地更新器、界面与真实隔离安装验收，于 2026-11-12 16:08:21（UTC+8）正式上线。

| 步骤 | 工作与验收证据 | 当前状态 |
| --- | --- | --- |
| A | NSIS 安装向导与选择安装位置配置；实际命令行指定中文/空格目录安装并启动 | 已完成，向导页面外观未自动验收 |
| B | 手动检查、下载、签名与 SHA256 校验；运行/在途领取或配对/原任务待核对/状态未知时阻止安装并暂停领取 | 已完成 |
| C | 旧 ZIP 首次手动迁入安装版；换目录、升级及卸载保留 `%APPDATA%\MojianCanvasHelper` 会话与 `executor-v1`；重启不自动领取 | 已完成 |
| D | 发布固定下载别名、按版本不可变安装包与签名更新信息；核对线上文件、Chrome/旧扩展和任务/账务保护 | 已完成 |

本轮已通过客户端 35 项（含迟到领取保护）、Electron 更新界面 8 组、原生成链路隔离夹具、前端 lint/build 与画布 UI 6 组。上述隔离测试没有执行真实安装器、生产生成或修改生产任务。更新界面证据在 Temp `mojian-update-ui-Ystmsf/report.json`，Browser 插件不可用，沿用已有 Playwright 与独立数据目录。

另外实际执行的隔离安装 QA 共 8 项通过、0 项失败：旧 0.1.1 原配对、持久访客 Cookie、待核对检查点迁入 0.1.2，含中文及空格的新目录安装，活跃 QA 程序拒绝安装且不被结束，显式重装，卸载/重装保留数据及最终卸载均通过。普通无 `--updated` 重装也通过。旧程序同时使用 `--user-data-dir` 与 `--data-dir` 早期隔离，持久 Cookie 设置有效期；测试未访问真实用户数据、停止生产进程或使用网络。证据在 Temp `mojian-install-final-JknM41/report.json` 与 `normal-reinstall.json`。原生 CUA 不可用，安装向导页面外观未自动验收，实际安装/卸载通过命令行指定目录验证。

失败史保留：NSIS 新目录处理的空值问题已改用 `GetFullPathNameW` 与 `ClearErrors`；D 路径下 Node `stdio: ignore` 启动观察到的 `0xC5` 根因仍未确认。C/D 管道启动和 PowerShell ShellExecute 通过，`nsProcess` 独立探针未发现异常；更新安装改由 Electron `shell.openPath` 启动。

QA 安装器使用独立应用 ID、程序/快捷方式/产品名及关闭安装后运行的编译设置；正式与 QA 共用相同安装模板和 `app/ui/package/shared` 字节，避免触及用户实际安装登记。两份安装器的哈希分别记录，正式包与冻结源码及发布更新信息独立校验，详见 [双客户端说明](doubao-canvas-protocol.md)。

已发布的安装入口为 `/clients/mojian-canvas-helper-setup.exe`；软件仅查询固定 HTTPS `https://aivideo.qiongzt.com/clients/updates/latest.json`，验证 Ed25519 签名以及平台、递增版本、官方安装包地址、字节数和 SHA256。下载和安装分别由用户点击触发，拒绝重定向，安装前重验本地文件。当前 Windows 安装器的 Authenticode 状态为 `NotSigned`，尚无 Windows 代码签名证书。

0.1.1 ZIP 不具备更新按钮，用户需先处理或结束原任务、退出旧程序，再手动安装新版；安装后继续使用原用户数据目录。发布私钥 `~/.local/share/mojian-canvas-release/update-private.pem` 仅本机当前用户 ACL 可读，不上传服务器、客户端或 Git。Chrome 桥接 0.1.1、原生组件扩展 0.1.40 及原任务协议保持。

0.1.2 发布到 `releases/20261112-canvas-installer-012`，前版为 `releases/20261112-canvas-protocol-011`，纯静态切换 2.92 秒；API `2763334`、托管 `2756015` 均未重启，原后端二进制保持。服务器 4 项检查通过，713 文件冻结清单 SHA256 为 `16632504102fd4640e5db5b1c60a215c2c0d1a458808f71de63a3d539fd08054`。45 份公网文件、固定安装器别名绑定和无查询串更新信息验签通过；2109 份原静态、30 份旧检查点、13 份图片/账务记录及配置凭据保持，没有生成或恢复旧任务。

正式打包的 0.1.2 客户端使用独立 profile 实际点击「检查更新」，仅发出一次官方 HTTPS `/clients/updates/latest.json` 请求，HTTP 200、无凭据、禁止重定向、签名核验通过，显示「当前已是最新版本」，未下载/启动安装器或生成。真实更新检查回执与截图在 Temp `mojian-live-update-tSehaf/report.json`、`checked-current.png`。

上线后使用 Linux 公网真实静态资源逐份核对摘要，全部业务 API 保持 loopback 隔离，完成全部 8 组画布界面检查；覆盖 1440×1000 桌面和 440×900 窄屏，页面错误、生产业务请求和新增生成均为 0。回执在 Temp `novel-canvas-installer-deploy-20261112/published-ui/isolation-report.json`。0.1.2 的 A–D 工作与发布验收已完成，原 0.1.1 真实出片证据及本轮测试限制保持如上记录。

## 验证脚本

默认命令只读，不创建工作区、节点或视频任务；Electron 使用新建的独立临时 profile，并在网络层阻止工作区写接口。脚本不读取现有客户端、Chrome、原工具包或生产账号数据，不自动清理 Cookie，也不轮换身份。

```powershell
node clients/desktop-canvas-helper/scripts/guest-verify.cjs --electron <Electron.exe路径>
```

脚本输出私有运行目录和 `report.json` 路径。报告只记录 Cookie 名称/数量、参数名称、阶段、固定原因码、数值业务码及文件校验信息，不记录 Cookie 值、完整请求、提示词或签名媒体 URL。`environmentReady=true` 仅表示页面参数就绪，`guestGenerationVerified` 只有在全新未登录环境实际取得并解码有效视频后才为真。

显式 `--generate` 是唯一创建新任务的入口，只能在当前任务授权范围允许真实验证且只读核对完成后执行。它使用固定的 5 秒无害纸船描述，每个写阶段先保存意图及一次性本地许可。许可响应丢失或已消费时不再授予；提交未知固定原节点。不要把此命令加入普通构建或自动测试。

```powershell
node clients/desktop-canvas-helper/scripts/guest-verify.cjs --electron <Electron.exe路径> --generate
```

只读检查成功后，可以在同一个原生访客 profile 上执行一次任务，避免重新建立身份。`--continue` 仅接受本脚本创建、初始 Cookie 为 0、没有疑似认证 Cookie、没有写请求且没有任务记录的检查目录；已提交或结果未知的目录不能用此参数再次生成。

```powershell
node clients/desktop-canvas-helper/scripts/guest-verify.cjs --electron <Electron.exe路径> --generate --continue <只读检查目录>
```

若验证仅在 Electron 启动阶段超时，报告尚未建立任何会话检查、协议请求、检查点或写许可，可以显式继续尚未启动的同一任务。此入口严格复用原 `job.json` 与 profile，不删除任务、不更换 UUID；存在任何未知写操作或进展证据时拒绝使用。

```powershell
node clients/desktop-canvas-helper/scripts/guest-verify.cjs --electron <Electron.exe路径> --generate --resume-preparation <原目录>
```

恢复命令仅复用本脚本创建的目录与原身份，网络层只允许工作区读取，不重新创建或提交。缺少工作区、节点或请求标识时拒绝恢复，不推断为可以重做。

```powershell
node clients/desktop-canvas-helper/scripts/guest-verify.cjs --electron <Electron.exe路径> --restore <原私有运行目录>
```

已有原视频时，只验证本地文件，不再次读取豆包或下载：

```powershell
node clients/desktop-canvas-helper/scripts/guest-verify.cjs --electron <Electron.exe路径> --inspect-media <原私有运行目录>
```

该入口只读取原任务、检查点与本地 `result.mp4/webm`，生成固定本地播放器、解码帧、`media-report.json` 和回执；网络层阻止 HTTP/HTTPS。访客来源证据继承原生成记录，不能把任意本地文件当作新的访客生成。

## 真实验收结果

2026 年 11 月 12 日，Electron 新 profile 初始 Cookie 为 0，页面自然建立访客 Cookie，未出现认证 Cookie，登录入口仍可见。工作区创建、节点创建和生成提交各执行一次，均取得 HTTP 200、业务码 0；随后只读取原任务并取回实际 MP4。Chrome 则在另一全新访客环境中，使用实际桥接扩展连接真实隔离 Go 画布完成一次独立任务，远端请求没有使用模拟响应。

| 验收路径 | 实际文件 | 视频 SHA256 | 结果 |
| --- | --- | --- | --- |
| Electron 原生访客 | 676495 字节，1280×720，5.056009 秒 | `4de0ca1d8f0a214267876f62149646215346c1d8a70efd49e0c6c17568310024` | 实际生成、原节点取回、解码与帧核验通过 |
| Chrome 真实桥接至隔离画布 | 700158 字节，1280×720，5.056009 秒 | `409adf2382ef776fb1e3cb072b6a020c6e197bbb0efc82fb3aa47eb49e940f8b` | 一次运行，创建/节点/提交各一次；任务完成、资产与历史各一份，画布悬浮及播放核验通过 |

证据分别保存在 `artifacts/guest-validation/20261112-electron` 与 `artifacts/guest-validation/20261112-chrome`。使用实际成片的双客户端回传测试包含协议隔离夹具，不能据此重复宣称真实远端生成；Chrome 表内路径才是实际远端至真实隔离画布的完整验证。

新客户端版本为 0.1.1，原生组件扩展 0.1.40 保持。上述真实出片发生在隔离验收环境，未通过清理 Cookie、轮换身份或重提未知操作取得结果。后续生产部署未恢复旧任务，也未修改本站生产账号、凭据或账务。

Chrome 的后续只读观察确认原任务仍为完成，认证 Cookie 名称列表为空，观察期间远端请求及新增运行均为 0。该报告用于状态核对；视频画面证据来自实际画布播放及截图，不能把只取得元数据的观察步骤算作帧解码。保留资产和证据后，隔离 Go 站点已正常停止。

## 本轮回归与交付检查

- 共享核心、双客户端与访客工具共 45 项 CJS 检查通过，真实 Chromium MAIN 传输 1 项通过。
- 前端新专项 8 项、lint/build、工作流与 middleware 完整测试通过；最终构建已包含 0.1.1 EXE 与扩展 ZIP。
- 帧观察器另以既有真实视频完成 4 个纯本地场景：帧回调与播放时间推进通过，仅元数据及无帧场景被拒绝。过程没有访问豆包、Go 站点或创建任务，证据在 `artifacts/guest-validation/20261112-frame-check/`；原观察报告保持原样。
- 0.1.1 EXE 包为 158418086 字节，SHA256 `0351c36f8fe6152a7c3980cd214a29e3e4d5c852982e0a3c3f53a66fa481b63e`。
- EXE ZIP 全量 CRC、10 份应用/界面/包配置/共享源码字节比对通过；Chrome ZIP 的 9 份文件 CRC 与源码比对通过，public/dist 下载副本哈希一致。
- 打包 EXE 无截图启动检查退出码为 0，页面标题、受限 bridge、Node 未暴露与两个界面区块均正确。审计记录在 `artifacts/guest-validation/20261112-packages/audit.json` 和 `download-mirrors.json`。

独立的隐藏 `capturePage` 截图启动测试退出码为 1、未输出 PNG，已作为截图测试限制留档；不能将它记为通过。无截图启动检查与实际画布视频播放核验均通过，交付包未因该截图测试再次修改。

## 本站首次部署（0.1.1，历史）

2026-11-12 14:24:11（UTC+8）已切换到 `releases/20261112-canvas-protocol-011`，前版为 `releases/20261112-canvas-recovery`；排空与切换 31.5 秒，仅重启 API，健康检查通过。Linux 全部 9 项发布检查通过；首次 Go 测试的 Unix socket 临时目录长度问题在缩短 TMPDIR 后整套重跑通过，产品未修改，原始日志保留。

当前服务器采用文件存储模式，本次未执行 SQL；release 已包含 0041，原 `migrations -> current/migrations` 软链保持。原生组件托管 0.1.40 与 PID 保持，30 份浏览器检查点、13 份图片/账务记录、原凭据和配置一致；未恢复或重提旧任务，未在生产发起真实生成。首版仍仅单项文生视频，不支持参考素材与批量。

42 份公网文件（含两个完整 ZIP）校验通过，2107 份受保护静态文件保持；新端点未认证与扩展 CORS/来源隔离核验通过。使用公网实际静态资源与 loopback 隔离业务 API 的 8 组画布 UI 检查通过，覆盖桌面与窄屏，页面错误、生产业务请求及新增生成均为 0。备份与回滚说明见 [生产部署](deployment-aivideo.md)。
