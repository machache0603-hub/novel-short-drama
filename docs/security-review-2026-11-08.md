# 2026-11-08 安全修复复核说明

## 第四轮：云端远程桌面与只读窗口加固（基于 795184f）

本轮处理 Claude 基于 d5afbda 提交的新增审查，保留其后已发布的图片任务修复。只修改豆包托管服务、管理员前端及测试/文档；后端、用户端、数据库、环境配置和 Nginx 不变。不执行真实生成，不修改号池 Cookie、售价或任务记录。

| 问题 | 修复及复核入口 |
|---|---|
| 中危：无密码 VNC TCP 常驻、屏幕缺授权 | `services/doubao-host/desktop.mjs` 改为 0700 私有目录内的 0600 Unix socket；Xvfb 启动前创建 0600 随机 Xauth，Openbox/Chromium/x11vnc 共用授权文件。随机值不进 argv、环境或日志。`server.mjs` 转发 Unix socket；关窗、租约过期、打开失败均停止 VNC 并移除 socket。原浏览器及登录态继续保留。 |
| 低危：跨块 UTF-8 损坏及反复计数 | `readBody` 收集 Buffer 数组、逐块累计字节，300KiB 上限，最后一次解码/解析。中文及 emoji 全部字节边界切分、逐字节传输、边界大小和超限均有回归。 |
| 低危：只读 iframe 缺沙箱 | `UserContentDialog.tsx` 加 scripts/same-origin/forms/downloads 白名单，禁止顶层导航和弹窗。为保留查看画布入口，在管理员窗口增加“查看工作台 / 查看画布”，直接切换当前 iframe；不开放弹窗能力。关闭继续撤销服务器代看会话。 |
| G：本地大文件首次摘要等待 | 本轮仍未改动；生产使用 OSS，此问题限于 local 模式首次读取旧文件。 |

### 桌面授权和生命周期边界

- 实机 x11vnc 0.9.16 不支持审查建议的 `-unixsockonly`。采用官方支持的 `-unixsock`、`-rfbport 0`，并显式 `-rfbportv6 0 -no6 -noipv6`；关闭 rc、X 属性控制及反向连接。首轮 Linux 测试发现只加 `-no6` 仍有底层 IPv6 监听，补齐参数后从 `/proc` 核验 IPv4/IPv6 监听数均为 0，未把失败归为偶发。[x11vnc 官方选项实现](https://raw.githubusercontent.com/LibVNC/x11vnc/master/src/help.c)
- VNC 仍是无密码 RFB，但只接受受操作系统权限保护的 Unix socket 连接，不能通过环回网络绕过文件权限。控制 API 的原 0660 socket 与管理员 Origin/租约校验保持不变；防御范围不包括 root 或已获得专用浏览器用户权限的攻击者。
- Xvfb 由 `-displayfd` 选择空闲显示编号，启动前已写入随机 Cookie；取得编号后将同一 Cookie 绑定至该显示，再启动客户端。无 Cookie 和其他屏幕 Cookie 均实际拒绝，正确 Cookie 实际通过；启动期间不关闭访问控制。
- 租约每 30 秒续期、90 秒到期，独立每秒定时器串行清理，空闲且没有新请求也会回收。WS 继续逐次检查租约，过期立即失去转发资格；显式关闭先撤销资格，再终止连接和 VNC。进程等待同时判断 exitCode/signalCode，必要时 SIGKILL；关闭后登录检查仍正常。清理异常保留过期租约以便重试。
- 只读 iframe 沙箱与独立后台域名共同使用，不能把 allow-same-origin 解读为允许用户脚本访问后台。生产仍须保持双域名；后台添加的两个快捷入口复用原只读会话，不产生新的管理员权限或重复授权码。

### 本轮验证

- 托管服务 Windows 单测 8 通过、1 Linux 专属跳过；Ubuntu 完整 9 项全部通过，含真实 Xvfb/x11vnc 的文件权限、无/错 Cookie 拒绝、无 IPv4/IPv6 监听、关窗清理、再次打开和最终目录清理。
- Ubuntu 专用非特权用户完成真实 Chromium/扩展集成：公共登录页、虚假 Cookie 判过期、Unix VNC 和 WebSocket 握手、关窗停止 VNC、租约自动停止 VNC、关窗后登录检查、再次打开和重启保留测试存储。使用隔离 qa 目录及 `.invalid` 网站来源，不读取或领取生产任务。
- admin lint/build 及 `admin/scripts/browser-pool.browser.mjs` 通过，覆盖 Cookie 导入/编辑、远程登录、关闭、分页/筛选、额度和删除保护等既有交互；无真实生成。
- CLI Chrome 隔离后端实际验证沙箱属性、带用户点击的顶层导航被拒绝、弹窗被拒绝、只读资产下载字节一致、画布/工作台切换及重复进入、关闭后会话 401。原安全回归 17 项同时通过；预期的沙箱拦截消息单独检查，无其他脚本错误。临时扩展夹具位于本机 `novel-host-security-20261108/iframe.browser.mjs` 与 `iframe-checks.mjs`，未作为生产代码发布。
- 桌面 1440×1000、手机 390×844 的管理窗口截图已检查，页面内容和入口正常；截图位于该临时目录 `qa/sandbox-canvas-desktop.png`、`qa/sandbox-view-mobile.png`。手机初次截图截到路由加载态，补齐就绪等待后重新验证，不将加载图当作最终验收。
- 没有重跑付费生成；真实账号重新扫码/人工验证仍由管理员操作。后端与用户端代码未修改，本轮不重新发布这两项。

### 本轮发布

- 修复提交 `72c6d79` 已推送 main，最终上线时间为 **2026-11-08 15:16:24 UTC / 北京时间23:16:24**。托管目录为 `/opt/dreamfactory-browser/releases/20261108-desktop-security-72c6d79`，专用服务 PID2559283；生产实际发布目录中完整 9 项 Linux 测试通过后才切换。原扩展0.1.20的30个文件逐字节保留，没有升级个人扩展。
- 发布前两次核验：网站号池处于停用状态，待执行/未发布任务为0，两个账号均无活动管理租约；没有停止实际生成。重启前后两个账号的持久 Cookie 和连接凭证摘要完全一致，保留登录资料、账号与配额设置。
- 管理后台6个产物已发布，入口为 `index-CqkJXgNQ.js` / `index-BnSyDc9z.css`，HTML最后原子替换，旧哈希资源保留。线上 HTTPS 下载的6个文件与本地构建逐字节一致；CLI Chrome 管理登录页正常，无脚本错误，后台DENY/CSP/HSTS、双域名隔离及旧后台地址跳转仍通过。截图 `qa/live-admin-login.png` 已查看。
- 网站API PID2556151保持不变，health为ready；用户端入口、后端二进制、根.env内容/权限/归属、托管配置及Nginx配置哈希均未改变。最终托管status为ready、两个账号保留、管理租约0、VNC进程0。真实桌面授权/关闭/过期/登录检查在隔离Linux浏览器完成，生产不打开真实账号或生成视频。
- 回滚资料位于 `/var/backups/dreamfactory/20261108-desktop-security-72c6d79`（0700），保存静态旧文件、前后摘要及Linux测试日志；旧托管目录 `20261108-accounts-management` 保留。回滚需恢复托管current软链接并重启该服务，静态后台恢复原index及同名覆盖文件；后端和用户站不随回滚改变。

**发布异常与恢复：** 准备阶段的锁文件字节校验因CRLF/LF差异中止，解析JSON后确认依赖内容/版本一致。第一次切换漏带配置引用的 `current/extensions/doubao-browser`，导致扩展初始化失败；15:13:41至15:13:52 UTC托管服务短暂不可用，脚本自动恢复旧版本，后台静态页尚未切换、API持续运行。补齐原扩展30个文件、逐字节核验并新增发布前配置目录检查后再次上线成功。本次没有无中断发布的承诺；目录完整性规则已补入 doubao-host.md，业务代码未为掩盖部署错误而放宽启动校验。

## 使用记录报错追查与图片任务修复（基于 d5afbda）

线上只读排查截至北京时间2026-11-08 22:21：当日47条使用记录，11成功、25提交拒绝、9失败、2取消。后台列表与详情接口74次访问均为200；主要问题是实际任务失败，不是使用记录页接口故障。

| 报错 | 证据与处理 |
|---|---|
| 20次图片当前版本无效 | 同一画布旧节点的迟到图片结果只有一项generated历史，没有当前版本、附件或生成状态；另一新节点提交时全画布校验失败。全部在上游/钱包前拒绝，walletTracked=false。发布结果现在校验原任务身份，过时空节点不写入历史；保存合并后再次校验。存量仅对能唯一确定的旧结构恢复引用，不猜测多版本选择。 |
| 5次1K与16:9组合无效 | 直接GPT模型的后端像素约束已有校验，但前端只发布独立分辨率/画幅列表。新增aspectRatiosByResolution，由同一尺寸函数生成，路由逐组合取交集。旧草稿保留并明确提示，发送禁用；修改为合法组合后可发送，不自动升档。 |
| 4次视频上游额度不足 | 上游返回insufficient user quota，需要管理员检查对应服务商余额/额度；本站用户余额与上游余额不同，不能视为本站版本关联故障。 |
| 5次内容检查拒绝 | 3图片、2视频，沿用既有本站内容检查提示；不绕过审核，不自动重试生成。 |

### 修复边界与验证

- 图片已入库后，旧节点不存在、变成其他类型或恢复为空时，不复活节点、不覆盖新运行；资源仍在资产库。若该节点已有合法当前图片，迟到结果仅追加非当前历史。重复回传不重复历史。
- 存量恢复限于无运行状态、无当前ID、无附件且恰有一项合法generated历史。显式错误ID、多版本、上传历史、无效资产引用及存在新运行时不推测；完整提示词/参考图/参数快照保留。只读代看可以呈现恢复后的投影，但不能写入持久化。
- 新增回归覆盖删除/恢复/改类型、新任务竞争、重复发布、旧历史修复、只读不写盘、无效客户端选择拒绝、空自动保存合并及另一个图片节点正常到达模拟上游；同时核对各分辨率的能力DTO与真正尺寸函数一致、路由交集不修改源数据。
- Ubuntu Go1.26.3全量go vet/test/build通过；workflow/app涉及图片发布/修复/能力交集的race回归通过。Windows vet/build、两端lint/build及image-parameters.test.mjs通过；既有CSS与大分块提示保留。
- Browser plugin not available，沿用CLI Playwright与Chrome headless、隔离后端和虚拟渠道。真实能力API→打开图片编辑器→旧1K/16:9被禁用→改2K恢复可发送→改1:1/1K仍可发送，16项集成检查通过；没有点击生成。截图位于本机临时目录novel-image-fix-20261108/qa，覆盖1440×1000及390×844。页面非空、标题正确、无框架错误或脚本异常；手机参数栏沿用横向滚动。首轮夹具误用普通任务菜单名和imageConfig字段，改为真实“编辑图片”/image字段后通过，没有以测试错误更改产品行为。
- 本轮不改模型售价、用户余额、既有失败记录、数据库结构、环境配置、Nginx或豆包浏览器服务。真实付费生成未验收。

### 图片任务修复上线结果（2026-11-08 14:45:35 UTC / 北京时间22:45:35）

- 修复提交`58ecf55`已推送main，发布到`/var/www/DreamFactoryOfAnimation/releases/20261108-image-fix-58ecf55`；590份后端Go源码/go.mod/go.sum与Ubuntu测试树逐一比对一致。二进制SHA256为`a4b1b9848fb3e3bab7278a80c4d980099811ef6deaa6bbb4422211a0cedeeab9`，后端PID2556151。
- 发布用户端新构建，保留现有后台静态文件及旧哈希资源；线上两站HTML/入口JS/CSS与发布目录逐字节一致，健康接口ready。根.env内容/权限/归属及Nginx哈希不变；豆包托管PID2525798未变，三个原有图片暂停标记保留。
- 发布准备期间发现一条新视频正在运行，等其自行结束后再次核验无近期运行任务，再短暂停止API、备份元数据、恢复引用并切换版本。该视频由豆包判为审核不通过，没有替用户重试。
- 已恢复用户10画布`wf_0b313b8ff4d5`的旧图片节点`nmw7ucdlv1`：当前版本为原`img_a9ab938d0a299b6c8e71eb9e`、附件为原`as_d2f61bbbef56`。只修改当前版本/附件投影及画布修改时间；完整草稿、历史、其他节点不变。新节点`nmw7vjgct4`没有发起生成；原20条未扣费拒绝记录与发布前备份字节一致，没有抹除历史报错。
- 原工作流文件及用户/工作流JSON备份在`/var/backups/dreamfactory/image-fix-20261108-58ecf55`（目录700）；旧版`20261108-security3-cc85dbf`保留。修复后的数据结构兼容旧版，但旧版仍存在写坏版本关联的风险，正常使用应保留本次代码修复。
- 管理后台账号池浏览器回归通过；线上CLI Chrome访客验证两端登录页、旧后台跳转、域名隔离均通过，无脚本/CSP异常。带登录态的图片编辑交互在隔离后端验证；生产只进行数据一致性、服务及静态资源核验，不宣称完成真实付费生图验收。

## 第三轮：输出上限兼容与用户端信息隐藏（基于 ee867c9）

本节覆盖第二轮“所有OpenAI兼容请求默认附加8192”的行为。工作区已有六个文件的修复已单独提交为 `f88b325`（用户端隐藏上游接口地址，上游内容拦截映射为本站提示）。本轮不改数据库表、根 `.env`、Nginx 或豆包托管服务，不发起真实生成。

| 问题 | 当前实现 | 核验入口 |
|---|---|---|
| 用户自建模型被强加上限 | OpenAI兼容的普通文本及带图请求仅在有平台计费上下文时发送输出上限；没有上下文时两个字段均省略。原生Anthropic用户模型仍按原逻辑发送必需的16000。 | `providers/ai/token_budget.go`、`service.go`；NewUserHTTPProvider文本/带图请求体回归 |
| 不同型号/渠道能力不同 | 管理员“账号设置 → 文本服务商 → 模型价格 → 生成与预留上限”可设置每个服务商、每个型号的 `maxOutputTokens`（1–65536）和 `outputTokenParameter`。OpenAI兼容可选max_tokens/max_completion_tokens，默认前者；原生Anthropic仅允许max_tokens。留空分别继承AI_MAX_OUTPUT_TOKENS和原生16000默认值。 | `model_pricing_admin.go`、`text_pricing_test.go`、后台ModelPricing组件；保存/重开/清空覆盖值 |
| 报价和请求不一致风险 | 同一份经校验的设置同时产生封顶报价与实际请求。路由切换时原子替换该候选的报价、输出数及参数名，两个输出上限字段不同时发送。成功按真实用量结算；不明/超额保留确定预留，沿用第二轮规则。 | `text_output_settings_test.go`：直接调用、路由、不同上限/参数名切换时的真实HTTP请求与钱包Held金额 |
| 隐藏平台上游地址 | /api/workflows/models、/api/workflows/video-models 对非user来源省略base，源对象不变；本人自建模型保留地址。管理员配置仍可见。 | `workflow/http/publicresponse/response_test.go`；隔离普通账号API/画布验证 |
| 内容检查误判为余额/权限错误 | unsafe、nsfw、flagged等统一显示“本次生成未通过内容检查，请调整提示词或参考素材后重试。”；内容检查优先于403；401/403/429须为独立数字，任务ID中的片段不误判。 | publicerr共享用例与fronted/scripts/site-errors.test.mjs；模拟旧任务原始错误的画布呈现 |

### 存储、兼容与边界

- 两项设置存在原服务商的价格JSON内，文件及PG `platform_text_providers.config`沿用同一序列化实现；没有新表/新环境变量。旧记录缺字段时按默认值运行。设置与价格共同参与revision校验，普通服务商编辑仍保留价格和输出设置。
- 后端拒绝负数、超65536、非整数和未知参数名；媒体定价不得写文本设置，原生Anthropic不得选max_completion_tokens。图片任务历史价格快照改为显式复制既有字段，避免共享价格结构新增文本设置影响图片恢复，不改变已有快照格式。
- 默认值和1–65536范围是本站规则，不是上游统一能力。管理员须按具体模型的输出上限和剩余上下文设置；未新增自动截断输入或查询上下文容量。用户自建模型仍由其服务商控制默认输出，不收费也不借平台凭证。
- 使用OpenAI Docs核对：官方Chat Completions将max_completion_tokens定义为包括可见输出及推理Token的总上限，max_tokens不兼容o系列。[OpenAI官方参数说明](https://developers.openai.com/api/reference/python/resources/chat/subresources/completions/methods/create)
- 本次获取的DeepSeek当前官方Chat Completions文档描述max_tokens及completion_tokens/reasoning_tokens明细，但页面列出的型号已不同于本站保存的deepseek-reasoner；不能用当前目录推断实际转接渠道对旧型号的行为。[DeepSeek官方请求与用量](https://api-docs.deepseek.com/api/create-chat-completion/)
- **管理员上线后待办：** 为deepseek-chat、deepseek-reasoner设置输入/输出售价；在测试账号先对实际reasoner渠道做一次短请求，核对使用记录实际费用不超过封顶金额，再开放使用。没有自动填价、改型号或执行此付费验收。G项本地首读摘要等待仍不改动。

### 第三轮测试及发布

- Windows：go vet/build通过，全量go test除原有mailsettings Unix0600权限断言外通过。Ubuntu Go1.26.3：全量vet/test/build通过；ai及app的输出上限、文本计费/路由/价格/图片快照相关race回归通过。
- 两端lint/build、站内错误提示测试、admin/scripts/browser-pool.browser.mjs通过；原有用户端::highlight及大分块构建提示保留。无真实生成、无生产账号配置写入。
- 浏览器增强回归覆盖真实隔离后端的价格与上限保存/重开/清空、默认值、非法上限、用户端接口地址脱敏。内容失败样式使用模拟历史响应，不创建真实失败任务。最终17项浏览器断言通过；普通账号画布模型管理只显示平台名称/型号，保留本人地址；旧unsafe错误正确呈现。调试中的失败来自测试夹具的模型白名单、URL前缀、canvas接口匹配和菜单角色定位，修正夹具后通过，未据此改动产品交互。
- 浏览器环境：Browser plugin not available，沿用项目Playwright与本机Chrome headless，隔离临时后端、虚拟渠道和独立账号；后台1440×1000浅色、390×844暗色，用户画布1440×1000。页面有实际内容，无框架报错/脚本异常；设置保存、重开、清空和画布入口均实际操作。截图位于本机临时目录novel-security3-20261108（text-output-settings-desktop.png、text-output-settings-mobile-dark.png、public-model-settings.png、content-review-error.png），不进入仓库。
- 上线前只读检查：旧后台及豆包托管服务健康，近期无新运行的生成；两个DeepSeek型号价格仍为空。代码提交 `f88b325` 与 `cc85dbf` 已推送main。

### 第三轮上线结果（2026-11-08 14:02 UTC）

- 当前版本：`/var/www/DreamFactoryOfAnimation/releases/20261108-security3-cc85dbf`。后端588份Go源码/go.mod/go.sum与Ubuntu全量检查的源码逐一比对一致；正式二进制SHA256为 `2c7d2e8b1804eba0b1775adea0d0b70a8d7076f9697836e0abdef4a975a1c479`。
- 已替换后端并重启API（PID2551321），发布用户端及admin/dist；旧哈希资源保留，避免旧标签页加载不到分块。两站HTTPS HTML和全部入口JS/CSS与发布文件逐字节一致。两端登录页面实际渲染正常，无脚本/CSP错误；API health为ready。
- 后台来源隔离仍通过：用户站/admin/跳转到独立后台域名，用户站/api/admin/me返回404，用户站Origin请求后台/me返回403；CSP/HSTS/nosniff及后台DENY均保留。
- 根.env文件内容、640权限、root:dreamfactory归属及Nginx配置/片段哈希均与发布前一致；没有修改数据库结构或执行额外迁移命令。豆包托管服务PID2525798未变，3个原有图片暂停标记完整保留。
- 回滚目标为 `20261108-security2-35bb217`；本次只读配置副本、用户及工作流JSON备份位于 `/var/backups/dreamfactory/security3-20261108-cc85dbf`（目录700）。没有重试已有生成、改生产价格或发起真实付费请求。
- 验收边界：带登录态的模型API、画布和设置交互在隔离后端完成；线上验收使用未登录浏览器及文件一致性检查，没有借用生产管理员/用户会话。DeepSeek实际渠道推理Token是否受限仍须管理员定价后按上文实测，不声明已验证。PG价格JSON沿用现有序列化，未连接生产PG执行写入测试。

---

## 第二轮复核修复（基于 aca429a，2026-11-08）

本节记录第二轮行为；输出上限兼容以第三轮为准，下方 `51367a3` 的验收记录保留作历史。Claude 的更正已确认：AuthResp.Token 原本已有 json:"-"，此前不存在浏览器响应体泄露令牌问题。

| 项目 | 本轮处理 | 复核入口 / 回归 |
|---|---|---|
| A 文本占满余额 | 改为每次调用的确定封顶预留，不再创建未知金额文本账单。余额足够时多个文本、文本与图片均能实际并行运行；超过剩余可用余额仍拒绝外呼。 | `workflow/app/text_billing.go`；并发 Assist、实际 GenerateImage、节点和助手扣费、超额拒绝 |
| B 不明结果阻塞 | 502、无用量或超额回执保留本笔已知金额待核对；之后可继续提交可负担的报价任务。重启保持该金额/已结算账单，不退款、不重新生成。 | `text_billing_test.go`、`wallet/text_restart_test.go`；已知待核、再次调用、重启两次 |
| C 未设置售价 | 已再次核对生产：deepseek-chat / deepseek-reasoner 的 prices 仍为空。已提醒管理员在账号设置→文本模型→模型价格设置输入/输出每百万Token售价；没有擅自写入收费金额。缺价继续禁止外呼。 | 线上只读配置检查；免费须明确填写两个0，不因缺价而免费 |
| D 分布式密码失败 | 保留账号+IP及IP硬限流；按账号15分钟累计失败10次后要求图形验证，不做全账号硬锁。证明绑定IP/账号/密码场景，单次消费、2分钟过期；两端登录页面已接入。 | `user/login_limiter.go`、`security_followup_test.go`；错误答案、复用、发送验证码证明跨场景均拒绝 |
| E 验证码全站额度耗尽 | 未验证/已验证流量各有100次/分钟、2000次/24小时的独立全站额度；未验证池耗尽返回图形验证要求，不耗已验证池。IP/目标硬限额仍生效；阈值告警每分钟每池最多一次，不含个人信息。 | `user/code_limits.go`；两池隔离、单次证明、目标冷却、验证池硬限额、日志限频 |
| F 父域写入后台Cookie | 新会话使用 __Host-qzt_admin_session，Path=/、Secure、HttpOnly、无Domain。新名优先，同名重复拒绝；旧名称只读兼容本发布周期，验证为管理员后自动迁移，退出同时清理两种名称。 | `middleware/admin_cookie.go`、`user/handler.go`；真实Chrome Cookie属性、新名优先、旧名迁移及重复拒绝 |

### 计费细节与明确边界

- 新配置 `AI_MAX_OUTPUT_TOKENS` 默认8192，合法范围1–65536，只供平台OpenAI兼容文本请求；Anthropic仍固定16000。请求字段和计费封顶共用同一函数，文本和带图片请求都带 max_tokens；个人用户自配模型不收费，使用协议默认输出上限。
- 输入预算为指令+输入的UTF-8字节数，加1024消息/空输入余量；每张图片另加32768 Token及标签字节/余量。此为本站保守预算，不声称精确覆盖所有第三方分词/视觉计量方式。固定图片预算可能偏高。
- 报价按管理员设置的输入/输出每百万Token价用有理数计算，向上取整到0.000001元；预留数不冒充实际用量。`wallet.BeginText` 复用与 `BeginQuoted` 相同的 `beginQuoted` 原子事务，同时写 keepOnInterrupt，不再支持新建未知金额文本预留。
- 成功且回执不超过封顶价时按真实输入/输出Token结算。缺少回执、已发出请求超时/取消、5xx结果不明、上游不遵循上限而超过报价时，保留确定金额待核；超额回执保留真实Token和价格快照供核对，不自动超额扣款或当作免费。
- 多笔不明账单仍会逐笔占用其已知金额，余额不足时必须充值或核账；本修复不是取消费用预留或免除已产生的债务。旧未知账单不补造报价、不追溯改款，新确定报价仍可在剩余可用余额内提交。
- 401/403/404/429等明确拒绝、连接建立前失败才可沿路由切换，每次外呼前重算/原子替换候选报价；502、写出请求后的超时不自动重提。切换到更贵渠道而余额不足会在外呼前拒绝并释放前一明确失败尝试的预留。
- 管理员Cookie旧名兼容尚存在一个过渡周期，下轮发布删除 `LegacyAdminSessionCookieName` 及读取迁移逻辑，期间新名出现时永不退回旧名；迁移不延长服务器会话有效期。HttpOnly令牌不进入前端JS，前后端无需共享Cookie名字常量。
- D 未增加两步验证；内置图形验证只是增加攻击成本，不保证抵挡识别服务或分布式资源耗尽。E 保留已验证流量独立硬上限，避免图形验证通过后发信费用失控；两池都被耗尽时仍会限流。限流依旧单实例内存，重启清空。
- G（本地旧文件首次摘要仍持有该用户的锁）不在本次明确的1–6项修复指令内，未改动资产存储；首次读取仍可能短暂等待，已有摘要后不重复计算。生产使用OSS，不受此路径影响。

协议依据：[DeepSeek max_tokens](https://api-docs.deepseek.com/api/create-chat-completion/)、[Anthropic Messages](https://platform.claude.com/docs/en/api/messages)；Cookie约束依据 [MDN Set-Cookie 前缀](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)。

### 第二轮验证记录

- 本地受影响后端测试通过；Windows全量仍只有原有 `mailsettings/TestSaveReloadAndSecret` 的Unix0600断言失败，其余包通过；vet与build通过。
- 两端lint/build通过，用户端保留原有::highlight/大分块提示。
- `fronted/scripts/security.browser.mjs`：CLI Chrome隔离临时后端、假账号，真实HttpOnly登录/代看回归继续通过；新增__Host Cookie属性核验、两端密码图形验证与登录交互通过。图形证明的前端交互使用固定模拟挑战，后端另测真实绑定和单次消费；不声称该模拟验证了人工识别难度。
- 页面身份、非空内容、无框架错误、脚本错误、截图及交互检查通过。桌面1280×900管理页、手机390×844用户页已检查；截图保存于本机临时目录 novel-security-20261108，文件 admin-password-challenge.png 与 user-password-challenge-mobile.png。
- `admin/scripts/browser-pool.browser.mjs` 通过，原账号池分页/筛选/管理与明暗手机回归未受影响。Browser插件未提供，按用户CLI偏好使用现有Playwright，不安装新依赖。
- Ubuntu Go1.26.3全量vet/test/build通过（含Windows不适用的权限测试），user/middleware/wallet/ai全包race通过，workflow/app文本相关race通过（实际执行测试，无空匹配）。本次不发起真实付费生成、不创建或消耗生产兑换码。新增取消测试初版的模拟HTTP处理器等待连接关闭导致teardown超时，改为显式释放测试处理器后本地及Linux race通过；浏览器初次等待了错误的“退出登录”按钮名称，改为真实title定位后通过。

### 第二轮发布与验收

- 修复提交 `35bb217` 已推送 main，于 **2026-11-08 13:19:52 UTC（北京时间21:19:52）** 上线。`current` 指向 `/var/www/DreamFactoryOfAnimation/releases/20261108-security2-35bb217`；旧版 `20261108-security-51367a3` 保留。
- 新后端 SHA256：`74247b7f38f83331ee1ffe3fc99a46fd46c6b74e4c74bd1846ea4b87aca5e699`；本次验收 PID 2547103。后端、Nginx、豆包托管服务均 active，托管 PID 2525798 未变。两端静态资源已更新；没有数据库迁移、Nginx改动或豆包托管重启。
- 生产根 `.env` 增加 `AI_MAX_OUTPUT_TOKENS=8192`，没有写入模型售价。备份位于 `/var/backups/dreamfactory/security2-20261108-35bb217`，包含原环境文件、用户数据、530个工作流JSON元数据文件及原发布路径。发布前后的3个图片任务 `paused` 标志一致，没有恢复原暂停任务。
- 最终在线检查：健康接口200，未登录后台接口401，用户域名后台接口404，携带用户站Origin访问后台接口403；用户端与后台HTML及各自7/2个入口JS/CSS均200。HTML含CSP、HSTS、nosniff，后台仍为X-Frame-Options DENY。
- CLI Chrome线上访客检查通过：旧 `/admin/` 跳转新后台，两个登录页均正常呈现，无脚本/CSP错误。线上未使用管理员凭证；登录、验证码、只读代看的完整交互在隔离后端验证。生产收费仍需管理员自行设置 deepseek-chat / deepseek-reasoner 的输入和输出售价。

**发布异常及恢复：** 第一次替换根 `.env` 时未保留服务账号读取权限，文件变为root:root 0600，新后端启动失败，首次回滚也受同一权限问题影响。随后恢复为root:dreamfactory 0640，启动旧版并确认健康200，再验证服务账号能读取配置、执行新二进制后重新发布成功。此过程发生了短时服务不可用，不能视为无中断发布。最终配置权限及服务健康已再次核验；备份和业务数据保留。今后原子替换环境文件必须同时保留原uid/gid/mode，回滚也必须恢复服务账号读取权限。

### 浏览器验收摘要

测试流程：登录页触发密码图形验证 → 错误/刷新/正确证明 → 登录成功；用户验证码流程、后台只读代看及撤销、账号池原有交互同时回归。Browser插件未提供，遵循用户CLI偏好使用现有Playwright/Chrome。

| 检查 | 结果与证据 |
|---|---|
| 页面身份 | 通过；隔离环境两端登录路由与线上双域名路由符合预期 |
| 页面非空 | 通过；账号/密码输入框、登录按钮和验证组件可见 |
| 框架错误层 | 未发现；桌面和手机截图已查看 |
| 控制台 | 无页面脚本/CSP错误；未登录接口的预期401单独识别 |
| 截图 | 隔离环境1280×900后台、390×844用户端；线上1440×1000两端登录页 |
| 交互 | 隔离环境密码验证后实际登录、验证码发送交互、只读代看/撤销及账号池回归通过；线上仅访客路由和资源检查 |

截图保存在本机临时目录 `novel-security-20261108`：`admin-password-challenge.png`、`user-password-challenge-mobile.png`、`live-admin-login.png`、`live-user-login.png`，不包含生产登录凭证。完整浏览器命令为 `node fronted/scripts/security.browser.mjs`、`node admin/scripts/browser-pool.browser.mjs`；线上仅使用临时只读检查脚本。未测真实付费生成、第三方短信实际扣费、其他浏览器；图形验证识别强度及G项边界见上文。

---

供 Claude 按原审查清单复核。基线提交 `fa24fa3`。本次修改后端、两端少量交互和 Nginx/Compose 部署配置，不改数据库 schema，不追溯扣费，不触发真实付费生成。管理后台现有样式保留。

## 对应原 13 项问题

| 原编号 | 修复及关键文件 | 需要复核的边界 |
|---|---|---|
| 1 用户文本 SSRF | `providers/models/service.go` 改为 `NewUserHTTPProvider`；`providers/ai/service.go` 使用 DNS 校验后拨号、禁代理、限制重定向；公开错误继续走脱敏响应 | DNS 重绑定、混合 IPv4/IPv6、云元数据/内网、跨端口与跨主机跳转；模型执行和 AI 助手不能绕过 |
| 2 文本不扣余额 | `workflow/app/text_billing.go` 包装全部平台文本调用，节点及 Assist 均先建账预留、按售价和真实 Token 结算；`model_routes_execute.go` 每个候选外呼前预留 | 零余额、显式免费、缺价、并发未知价、取消/超时、缺用量、观察回执失败、路由切换；个人模型不收费 |
| 3 Nginx 安全头 | `deploy/dreamfactory/snippets/` 每个定义 add_header 的 location 重复 include；后台 DENY + frame-ancestors none，HSTS/CSP/nosniff/no-referrer；Docker 模板同步 | HTML、带缓存的静态文件、错误响应；用户站只允许后台 iframe，后台不允许任何 iframe |
| 4 同源会话 | `middleware/admin_origin.go` 校验 Host/Origin/Fetch Metadata；`middleware.Auth` 后台仅 Cookie；双域名配置；`admin/view_sessions.go` 单次只读授权到用户域名，原管理员会话逐次复核 | 用户源脚本、伪造 Bearer、撤权、退出、窗口关闭、重放、另一目标用户、并行窗口、过期和服务重启；不开放 SSE 长连接 |
| 4b 登录响应 token | 基线 `AuthResp.Token` 已为 `json:"-"`，此次无需重复改造，新增后端和浏览器回归验证 | 保持浏览器只接收 HttpOnly Cookie；不把原始会话写进日志或前端存储 |
| 5 验证码滥用 | `user/code_limits.go` IP/目标/全局原子硬限额及绑定式图形验证，`SendCode` 注册/找回统一文案，前端补验证弹窗 | 更换目标/场景/IP、失败发送、错误/重放/过期证明、并发与日限额；验证码错误不绕过硬限额 |
| 6 本地资产 | `asset/file_stream*.go`、`repository_fs.go`、`pkg/keylock`：按用户锁、流式文件句柄、写入时 SHA256 元数据、原子替换 | 读旧文件同时写新版本、跨用户上传不挡读取、旧元数据首次惰性算摘要、Range 重用摘要；OSS 不受影响 |
| 7 登录耗时 | `user/password.go` 固定假哈希，账号不存在或无密码执行同一 PBKDF2 | 不承诺网络/数据库层完全恒定时间，消除原来的直接快速返回路径 |
| 8 伪造 IP | `pkg/clientip` 仅对回环/明确配置代理接受合法单一 X-Real-IP；不改 RemoteAddr；生产 BIND_HOST 回环 | 直接外部连接、未信任内网节点、伪造多值头、IPv4 映射 IPv6、拒绝 0/0 配置 |
| 9 远端锁账号 | `user/login_limiter.go` 改为账号+IP组合，保留 IP 总失败限制 | 攻击来源被锁时合法来源仍可登录；共享出口仍受同 IP 总限额 |
| 10 SSH 连接 | `remote/service.go` 每用户活动+建立中合计 3 个，失败/关闭释放，握手限时 | 并发建连、超时、关闭服务期间返回的迟到连接、不跨用户抢额度 |
| 11 Markdown | `workbench/logic/resourceUrl.ts` 被 Markdown 与 HTML 清洗共同复用，代看阻止外域图片 | 活动协议、控制字符、协议相对地址、SVG data URL；普通用户合法 HTTPS 图片保留 |
| 12 签名媒体 | `workflow/app/video_asset_links.go` MIME 白名单+ sandbox CSP | SVG/HTML/未知类型不得通过，合法位图/音视频保留；签名仍绑定用户资产和过期时间 |
| 13 代看路径 | `admin/view.go` 拒绝原始及多重编码 ..、.、反斜线、NUL、剩余编码，再 path.Clean | 下游不依赖 ServeMux 重定向；只读接口白名单和目标身份检查仍有效 |

后端路径除特别说明外均在 `backend/internal/modules/`。所有新增回归均使用临时数据、模拟上游或隔离测试账号。

## 当前边界与后续审查重点

1. 限流、图形证明、只读会话为单实例内存状态；重启会清空。多实例前必须迁移到共享限流/会话存储，不可直接扩副本。图形验证只是额外阻力，硬限额是费用保护边界。
2. 此条记录51367a3原行为（已由第二轮修复替代）：未知Token账单会占满余额并阻止其他文本/图片/视频请求，不仅是降低文本并发；第二轮改为确定封顶金额。已提交结果不明的账单留给管理员核对；用户取消不意味着上游没有费用。`wallet.BeginText` 在创建账单的同一事务写入 `keepOnInterrupt`，重启不会把已经使用的平台费用当作中断媒体任务退还；新增重启两次的幂等回归。
3. SMTP 调用耗时等不能保证完全恒定；统一响应与假 KDF 不代表所有账号枚举侧信道已消失。
4. 文件系统摘要缓存按本站写入版本、大小和 mtime 失效，不将可被其他本机特权进程修改的目录视为不可信存储。数据库 BYTEA 和生成任务主动读取原件仍可能需要完整字节；这次解决文件系统原件/Range 读取。
5. 只读会话不持久化，重启或到期需后台重新打开；每次新请求核验授权，已发送给浏览器的字节无法收回。后台子域名首次使用需重新登录，旧域名后台入口重定向。
6. 本次不是对整个仓库“无漏洞”的保证。请优先复核新增计费边界、只读授权生命周期、代理信任和管理员域名路由。

## 验证与部署记录

- Ubuntu / Go 1.26.3：`go vet ./...`、`go test -p 2 ./...`、`go build` 均通过，包含文件权限测试。改动涉及的限流、代看、资产、钱包、文本结算及远程控制另跑 `-race`。
- Windows：`go vet ./...`、`go build ./...` 通过；全部其他包测试通过，仅下述原有 Unix 权限断言不适用。
- 两端 `npm run lint`、`npm run build` 通过。用户端仍有原有 CSS ::highlight 识别和大分块提示，非新增错误。
- `node --test fronted/scripts/security.test.mjs` 通过，覆盖危险协议、管理员外链图片与代看 API 范围。
- CLI Chrome：`node fronted/scripts/security.browser.mjs` 使用隔离临时后端和假账号，验证真实 Cookie 登录不返回 token、用户来源后台请求被拒绝、跨来源只读查看、授权片段清理、修改拒绝、关闭撤销、验证码流程；桌面和手机截图已检查，无页面脚本错误。
- `admin/scripts/browser-pool.browser.mjs` 通过：明暗主题、手机、列表/筛选/分页、Cookie 管理及远程登录交互均无脚本错误，未执行真实生成。
- 宿主机 HTTPS 与渲染后的 Docker Nginx 配置 `nginx -t` 通过，容器入口 `sh -n` 通过。服务器未安装 Docker，未运行完整 Docker 镜像；当前生产使用原生 systemd + Nginx。

### 线上发布与验收

- 修复提交：`51367a3`，已推送 GitHub main。上线时间：2026-11-08 08:26 UTC（北京时间 16:26）。
- 新后台：`https://admin.aivideo.qiongzt.com/admin/`；DNS A 记录和域名 HTTPS 证书已生效，原 `/admin/` 自动跳转。首次在新域名需重新登录。
- 发布目录：`/var/www/DreamFactoryOfAnimation/releases/20261108-security-51367a3`；旧目录 `releases/20261108-admin-indigo` 保留。备份位于 `/var/backups/dreamfactory/security-20261108-51367a3`，包含原 .env、Nginx、用户及工作流 JSON 元数据，目录仅 root 可读。
- Linux 后端 SHA256：`1de87da932e1cb42aa4bffda250e5a6ecc90079ff7957c8e95df3be5fdae094e`；新服务 PID 2541663。服务、Nginx、豆包托管均 active，后端仅监听 127.0.0.1:18081。豆包托管 PID 2525798 保持不变，无需重新配对。
- 用户站首页、新后台页面及其 JS/CSS 均返回 200；HTML 和带长期缓存的静态资源均含 CSP、HSTS、nosniff。后台含 X-Frame-Options DENY，用户站 CSP 仅允许新后台嵌入。
- 用户域名 `/api/admin/me` 返回 404；新后台未登录 `/api/admin/me` 返回 401；携带用户站 Origin/同站跨源元数据访问新后台返回 403；后台域名 `/index.html` 返回 404，不承载用户应用。
- CLI Chrome 从旧后台入口跳转新后台，登录界面正常；用户站登录页正常，无页面脚本或 CSP 错误。线上仅做未登录路由/资源核验，管理员登录与只读查看的完整交互在隔离环境验证，未使用生产管理员凭证。
- 发布前后的 1 个浏览器 attention 暂停任务、3 个图片 paused 检查点均保持；未提交新的真实生成、未重发暂停任务。

回滚时需一起恢复旧 .env、旧 Nginx 和旧 current 链接，再重启后端并 reload Nginx；不要单独退回某一项造成域名/会话配置不一致。修复版本产生的文本账单带新重启策略，旧版本不会识别，产生新账单后不应未经核账直接回滚钱包代码。

Windows 已确认原有 `mailsettings/TestSaveReloadAndSecret` 因 Windows 不提供 Unix 0600 权限语义失败；该测试及实现此次未修改，将以 Ubuntu 全量测试补充验证。其余受改动包回归已通过。

## 部署要求

- 根 `.env` 新增 `ADMIN_ORIGIN=https://admin.aivideo.qiongzt.com`，`PUBLIC_ORIGIN=https://aivideo.qiongzt.com`，CORS 配两者；生产 Secure Cookie 必须开启，宿主机 BIND_HOST 为 127.0.0.1。
- `TRUSTED_PROXY_CIDRS` 默认空，仅信任回环；Docker Compose 内部网关固定 172.30.68.10，后端只额外信任这个 /32。若更改容器网络，同步调整 Compose 与网关配置。宿主机 TLS 代理必须覆盖 X-Real-IP，禁止透传用户自填值。
- Docker 网关启动从 HTTPS Origin 生成两个独立站点，未知 Host 不提供内容；不再单域名同时承载两个前端。容器外 TLS 代理须保留 Host。
- `BROWSER_HOST_ORIGIN` 仍是用户站供账号池扩展领取任务的来源，不改成后台域名；Go 托管客户端将远程桌面控制来源独立设置为 `ADMIN_ORIGIN`。新增回归确保新后台可进入 WebSocket 握手、用户来源被拒绝。
- Nginx 生产配置依赖两个证书，安全片段安装至 `/etc/nginx/snippets/dreamfactory-security-*.conf`。先 `nginx -t` 再切换。
- 原有生产文件权限、配置和发布目录保留回滚备份。无需数据库迁移；此轮必须重启后端并更新两端静态资源，云端豆包浏览器服务无需重启。

Nginx 头继承行为依据 [Nginx 官方文档](https://nginx.org/en/docs/http/ngx_http_headers_module.html)，frame-ancestors 规则见 [MDN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors)。

## 当前线上定价情况

发布前核对：deepseek-chat 与 deepseek-reasoner 没有保存本站售价。本次不擅自决定收费金额；缺价的平台模型在修复后拒绝调用，管理员需在「账号设置 → 文本模型 → 模型价格」设置输入/输出每百万 Token 售价后启用使用。用户自配置模型不受这项收费限制。


## 2026-11-09 图片错误展示补充

图片错误增加封闭分类与官方文档白名单，保留前述上游信息脱敏与私有管理员诊断。实现、文案、边界和检查结果见 [图片任务错误提示](image-task-errors.md)。本轮没有新增真实付费生成。
