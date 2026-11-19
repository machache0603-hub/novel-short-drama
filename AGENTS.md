# AGENTS.md

漫剧造梦场，小说短剧创作平台。对外名称统一为“漫剧造梦场”；现有域名、数据库/容器/二进制名、初始化账号和浏览器存储键是兼容标识，不随展示名修改。

## 本文件的维护规则

- **AGENTS.md 是唯一正文**。CLAUDE.md 只用 `@AGENTS.md` 导入，不要再复制内容，也不需要“两份同步”。
- 只写长期规范，UTF-8 不超过 **32KiB**；修改后用 `wc -c AGENTS.md` 核对。
- 不要再往本文件追加按日期写的开发/发布日志：
  - 功能实现细节 → `docs/` 对应专题文档（见下方「文档索引」）；
  - 每次发布的测试结果、PID、备份、回执、回滚 → `docs/deployment-aivideo.md`；
  - 需要长期遵守的新约束（禁止回退、数据保护、兼容要求）→ 在本文件「发布与数据保护」补一条短规则。
- 2026-11-15 前的开发记录原样归档于 `docs/agent-notes/`：`changelog-2026.md` 为开发发布记录，`feature-notes.md` 为功能细节；查历史先搜归档与专题文档。

## 项目结构

| 目录 | 说明 | 技术栈 |
|------|------|--------|
| `fronted/` | 用户端前端(目录名拼写即如此,勿改名) | React 19 + TypeScript + Vite |
| `admin/` | 管理后台前端 | React 19 + TypeScript + Vite |
| `backend/` | 后端服务 | Go 1.26,标准库 `net/http`,数据库 PostgreSQL(驱动 pgx/v5) |
| `extensions/` | 浏览器扩展：豆包原生组件扩展 `doubao-browser/`（DB1/DB2）、画布协议桥接 `doubao-canvas-bridge/`（DB4）、测试 `tests/` | Chrome MV3 |
| `clients/desktop-canvas-helper/` | Windows 辅助程序 EXE（DB3，含 DB4 本地引擎、安装包与更新） | Electron |
| `packages/canvas-protocol/` | DB3/DB4 共用的画布协议核心 | JS |
| `services/doubao-host/` | 服务器托管豆包浏览器（DB1） | Node + Chromium/Xvfb |
| `deploy/`、`DEPLOYMENT.md`、`docker-compose.yml` | 部署脚本与说明 | — |
| `docs/` | 专题文档与部署记录 | Markdown |

## Seedance 2.0 Fast 固定渠道编号

用户反馈、排障和开发统一使用以下编号；编号按执行通道固定，不随版本、连接名称、登录状态或参考模式改变。

| 编号 | 固定名称 | 识别依据 |
| --- | --- | --- |
| DB1 | 网站账号池 | `browser:pool:seedance-2.0-fast`，当前使用服务器托管账号和原生组件 |
| DB2 | 个人原生插件 | `browser:<deviceId>:seedance-2.0-fast`，排除 pool；本机 Chrome 的原生组件扩展 |
| DB3 | 画布协议 EXE | `canvas-protocol:<deviceId>:seedance-2.0-fast` 且设备 runtime 为 electron；本机 EXE |
| DB4 | 画布协议 Chrome | 同上模型引用且 runtime 为 chrome；本机 Chrome 的画布协议桥接扩展 |

- DB3/DB4 俗称「免登 EXE / 免登桥接」，是否要求登录以上游实际返回为准。API 模型称「API + 服务商/线路名」（如 API-易红、API-喵呜），不并入 DB1～DB4。
- 只说「Fast」「插件」「个人版」「免登版」或只给 br_/cv_ 前缀时不能猜定通道；先从所选模型、原任务和设备 runtime 核实，仍有歧义再问。
- **DB1/DB2 共用原生组件适配器，DB3/DB4 共用 canvas-protocol 核心；改共用模块必须核验同组两个通道。**
- 编号只作名称与维护定位，不替换持久模型引用、任务 ID 或连接身份。详见 `docs/doubao-browser.md`「渠道分类与问题描述」。
- 当前线上客户端版本（以 `docs/deployment-aivideo.md` 最新回执为准）：EXE 0.1.18、画布协议 Chrome 桥接 0.1.11、DB1/DB2 原生扩展及托管 0.1.42。

## 发布与数据保护（长期约束）

- **构建与打包统一在本地执行**。生产服务器只有 2 核 4GB，不作构建机。用户端、后台、EXE 安装包/便携包、扩展均在本地按锁文件构建；后端 Linux 构建与必需的 Linux 检查用本机 WSL/虚拟机/容器（Go/Node 版本与锁一致），Windows 测试不能替代 Linux 检查。本地冻结源码、测试日志、版本和产物 SHA256 清单后上传成品；服务器只做摘要/签名核验、轻量运行检查、备份读回、切换和健康核验。签名私钥只留本机。
- **不动生产任务**：未经用户明确授权，不在生产发起真实生成、上传素材、暂停/停止/恢复/重提任务，也不强杀进程。发布等原任务自然排空，或按用户授权的方式处理；构建位置改变不等于授权停止任务。保护任务、会话、检查点、资产与账务，备份必须逐份读回。
- **禁止裸回退旧后端**：以下数据一旦落盘，不得回退到不识别它们的旧后端（包括发布脚本内部的异常自动回退），只能前滚兼容后端，或只回退前端静态：
  - 文件模式 `.node-drafts/`、`.node-submissions/`、`.node-runs/`、`.node-image-submissions/`，PG 的对应 JSONB 命名空间（含 `nodeImageSubmissions`）；
  - 连接 `state`（paused / revoked 墓碑）；
  - DB3/DB4 原节点重试与会话保留字段。
  - 文本服务商 `settings`/`modelSettings`，用户模型连接字段与 `settings`；图片 `imageSubject`。
  - 助手对话 `pendingCalls` 待核对关联及 `trimmed*`/`trimCounted` 裁剪账务字段。
  - `billing_documents`/文件 `billing/`、钱包 `funds`/`fundActions`、`acceptedRuns` 等快照。
- **发布准入门闸**必须覆盖 `POST video-submissions` 和 `POST image-submissions`；排空与备份覆盖上述隐藏目录/命名空间、原画布、通道任务、图片检查点及账务。
- **静态发布保留原客户端包字节**：同版本客户端下载包不能因 prebuild 重打 ZIP 被替换；线上 Chrome 桥接 0.1.10 原包必须保留（重新构建会打入新 client.js）。
- **项目备份仅保留最近两次发布点**：范围为 `/var/backups/dreamfactory`。清理前读回两份保留点，补齐兼容后端、业务元数据/检查点及必要恢复资料，排除运行引用、打开的文件与挂载依赖；只删除已核验的旧备份目录，不删除业务素材、客户端版本包或运行版本。旧文档中的备份路径可能已按此策略清理，以最新发布回执为准。
- **服务器维护替换文件**须保留 uid/gid/mode（服务账号 996:987、0600）并读回核对。
- **测试如实记录**：失败不计作通过，不放宽断言；既有失败按 `docs/workflow-test-failures.md` 与基线逐名对照。没有 Browser 插件时用已有 Playwright 做隔离浏览器验收，接口用 loopback 隔离夹具，不算生产真实生成。
- Windows 安装器为 NotSigned；更新清单的 Ed25519 签名不等于 Authenticode。

## 跨功能不变量（改代码前必读）

- **结果不明的上游写操作不重复执行**：创建、上传、提交等回执不明时只核对原记录/原节点，不重传、不新建替代对象、不自动重提付费生成。“停止”只结束本站等待，不代表上游已取消；停止后迟到的结果不得复活原任务。
- **缺失的视频提交编号**：查询 404 不能直接清除本机编号；仅在用户明确发送时，由服务器锁内核实并持久封存未受理编号，之后才能继续新提交。封存记录必须保留，迟到的原 POST 不得再次派发。
- **已受理任务冻结**原路由、凭据、请求体、幂等键和价格快照；后台改配置只影响新任务。重启只恢复有持久化记录的原任务，不重新生成。
- **计费**：每元 1,000,000 整数单位；billing 统一计价，wallet 独立幂等记账。平台/分组未定价拒绝外呼；缺真实用量待核对，不估算结算或自动超授权扣款。冻结原价，历史账务不自动重算，详见 `docs/model-billing.md`。
- **错误展示**：用户可见的生成错误统一走 `pkg/publicerr` 封闭文案（图片见 `pkg/publicerr/image_notices.json`），不暴露服务商名、URL、任务号或原始响应；管理员使用记录保留原始诊断。
- **安全边界**：用户自建模型/上游请求校验公网 IP、HTTPS、不跟随跨主机重定向；Cookie/凭据/签名 URL 不写日志、不进公开 DTO。后台与用户站会话隔离（后台 Cookie `__Host-qzt_admin_session`，独立主机）。
- **前端保存与运行**：画布编辑走现有保存队列，运行前先保存最新草稿；切换画布/关闭编辑器后迟到的响应必须被丢弃，不能写到别的画布或节点。
- **智能助手工具**：read 只读免确认；edit 必须预览、点击应用后执行，整组一步撤销；generate 必须单独确认，首批禁止注册。停止、断线和切换画布使未执行工具作废，不自动重发。代看助手仅以已验证管理员身份问答和计费，禁止写入被查看用户的数据。

## 文档索引

| 文档 | 内容 |
|------|------|
| `docs/configuration.md` | 根目录 `.env` 全部变量表 |
| `docs/deployment-aivideo.md` | 生产部署、每次发布回执、备份与回滚边界 |
| `docs/workflow-test-failures.md` | 工作流测试既有失败分析与基线 |
| `docs/workflow-performance.md` | 画布/工作流性能测量与优化 |
| `docs/node-task-submission.md` | 视频/图片单节点独立提交与增量存储 |
| `docs/canvas-management.md` | 画布菜单、回收站、四周浮层与命令窗口 |
| `docs/canvas-agent.md` | 智能助手技能、工具、对话与计费及验收 |
| `docs/canvas-batch.md` | 画布批量视频任务、豆包整批准备 |
| `docs/canvas-mentions.md` | 编辑栏 @ 引用来源 |
| `docs/image-naming-and-merge.md` | 图片命名、采用版本与确认合并 |
| `docs/reference-matching.md` | 参考图匹配与主体形象 |
| `docs/media-cache.md` | 画布媒体缓存、首屏与下载 |
| `docs/task-state-preview.md` | 任务块样式测试画布 |
| `docs/image-task-errors.md` | 图片错误提示、保存校验与取回诊断 |
| `docs/admin-usage-records.md` | 后台使用记录 |
| `docs/admin-console-contracts.md` | 后台预留功能（权限、审计、收支、公告）接口契约 |
| `docs/admin-model-pricing.md` | 模型价格与上游参考价 |
| `docs/model-billing.md` | 统一计量、价格发布、资金与迁移恢复 |
| `docs/model-routing.md` | 管理分组路由 |
| `docs/text-model-adapters.md` | 文本模型系列、协议与网关接入，续轮状态 |
| `docs/doubao-browser.md` | 豆包原生扩展与网站账号池（DB1/DB2） |
| `docs/doubao-host.md` | 服务器托管豆包浏览器（DB1） |
| `docs/doubao-canvas-protocol.md` | 画布协议 EXE / Chrome 桥接（DB3/DB4） |
| `docs/canvas-protocol-profiles.md` / `canvas-protocol-batch.md` | DB3/DB4 本地访客配置池与批量 |
| `docs/guest-seedance-plan.md` | 访客生成方案与验收证据 |
| `docs/image-tasks-api.md` / `gpt-image-tasks.md` / `xuetianai-images.md` / `image-provider-drivers.md` | 图片服务商协议与驱动 |
| `docs/seedance-video-api.md` / `yihong-seedance-api.md` / `miaowu-seedance-api.md` / `autodl-minimax-h3.md` / `video-provider-drivers.md` | 视频服务商协议与驱动 |
| `docs/public-seedance-api.md` | 对外 Seedance 开放 API |
| `docs/oss-storage.md` | OSS 资产存储 |
| `docs/security-review-2026-11-08.md` | 安全复核 |
| `docs/jimeng-canvas-style-reference.md` | 画布样式实测参考 |
| `docs/agent-notes/` | 原 AGENTS.md 正文归档（changelog-2026.md、feature-notes.md） |

## 常用命令

前端(在 `fronted/` 或 `admin/` 下执行):

```bash
npm run dev      # 开发服务器
npm run build    # tsc -b && vite build
npm run lint     # eslint
```

后端(在 `backend/` 下执行):

```bash
go run .           # 启动,默认 :8080,配置读取根目录 .env(见下节「环境配置」)
go build ./...     # 编译检查
go vet ./...       # 静态检查
go test ./...      # 测试
```

提交前自检:前端 `npm run lint && npm run build`;后端 `go vet ./... && go test ./... && go build ./...`。

## 环境配置(.env)

全部环境配置集中在**仓库根目录唯一的 `.env` 文件**中,前后端共用;禁止在子项目里另建
`.env`,禁止在代码里散落硬编码的端口/地址。

- `.env` 不提交版本库(根 `.gitignore` 已忽略);根目录 `.env.example` 是提交的模板,
  两者字段保持一致。**新增配置项时必须同步更新 `.env.example` 和 `docs/configuration.md` 变量表**。
- 后端:`internal/config.Load()` 启动时自动加载根目录 `.env`(依次尝试 `./.env`、`../.env`,
  已设置的系统环境变量始终优先于文件);业务代码依旧禁止读 `os.Getenv`,新变量一律先加进
  `Config` 结构体再使用。
- 前端:两个 Vite 项目的 `envDir` 都指向仓库根目录。只有 `VITE_` 前缀的变量会打进浏览器
  代码(经 `import.meta.env` 读取),**禁止把密钥、token 等敏感信息放进 `VITE_` 变量**;
  构建期变量(端口、代理目标)在 `vite.config.ts` 里经 `loadEnv` 读取。

全部变量见 `docs/configuration.md`（变量名、使用方、用途、默认值）。

## 前端目录规范(fronted/ 与 admin/ 通用)

两条核心规则:

1. **每个页面一个目录;子页面在主页面目录下建子目录**,可继续嵌套。
2. **三类代码分目录存放**:`.tsx`(视图)、`.ts`(逻辑)、`.css`(样式)**不得混放在同一目录**。
   tsx 只写视图;逻辑写在 `.ts` 文件里,由 tsx `import` 使用,禁止直接写在 tsx 内。

```
src/
├── pages/                          # 所有页面
│   └── home/                       # 一个页面 = 一个目录
│       ├── index.tsx               # 页面入口,页面目录根下唯一的文件
│       ├── components/             # 页面私有组件,只放 .tsx
│       │   └── Banner.tsx
│       ├── logic/                  # 本页面全部 .ts:hooks、事件处理、常量、类型
│       │   ├── useHome.ts          # 页面主 hook:状态 + 回调都从这里出
│       │   └── types.ts
│       ├── styles/                 # 本页面全部 .css
│       │   ├── home.module.css
│       │   └── banner.module.css
│       └── detail/                 # 子页面:目录结构与主页面完全相同
│           ├── index.tsx
│           ├── logic/
│           └── styles/
├── components/                     # 跨页面复用组件,一个组件一个目录,内部同样拆分
│   └── VideoCard/
│       ├── index.tsx
│       ├── logic/
│       └── styles/
├── api/                            # 后端接口封装,按后端模块分文件(user.ts、novel.ts …)
├── hooks/                          # 公共 hooks
├── utils/                          # 工具函数
├── types/                          # 公共类型定义
└── assets/                         # 静态资源
```

### tsx / ts / css 分离细则

- tsx 里只允许出现:Props 类型声明、调用从 `logic/` 导入的 hook、JSX(含简单条件渲染和列表
  `map`)、className 组合。
- tsx 里禁止出现:数据请求、`useEffect`、业务计算、工具函数、常量表、超过一行的事件处理函数
  ——这些全部写进 `logic/` 下的 `.ts` 文件,由 tsx 导入。
- 每个页面固定有一个主 hook(`logic/use<页面名>.ts`),集中管理该页面的状态与回调;
  tsx 顶部一行 `const { list, loading, onSearch } = useHome()` 拿到所需的一切。
- 样式一律 CSS Modules(`*.module.css`)放在 `styles/`,文件名与使用它的组件对应
  (`Banner.tsx` → `banner.module.css`);禁止内联 `style` 属性和 CSS-in-JS。
- 简单展示组件目录里可以只有 `index.tsx`(单一类型不算混放);一旦有逻辑或样式,
  就建 `logic/`、`styles/` 子目录,不许把 `.ts`/`.css` 和 `.tsx` 放在一起。
- 本项目 eslint 启用了 React Compiler 规则,两条硬约束(违反会 lint 报错):
  1. 主 hook 返回的对象里**不得包含 ref 对象**,也不得把它的属性直接传给 JSX 的 `ref=`;
     需要 DOM 句柄时在 hook 内部持有 ref,对外暴露回调式 setter(如 `setEditorEl(el)`),
     用到该回调 ref 的组件改用窄化 props 接收,不整包接收主 hook 对象。
  2. **effect 体内禁止同步 `setState`**;防抖、请求触发等一律写在事件处理函数里,
     不要用 `useEffect` 监听 state 变化来驱动。

### 其他约定

- 锦囊、角色卡、资产库与使用文档统一沿用画布的中性黑灰视觉，主题令牌位于 `fronted/src/styles/studioTheme.module.css`，由 `App.tsx` 限定到这四个页面；画布与登录页保持独立主题。页面工具栏与目录面板使用圆角、低对比边框，正文继续保留阅读排版；窄屏目录栏纵向布局，资产大图网格自适应列数。

- 页面目录名用小写 kebab-case(如 `novel-detail/`),组件文件用 PascalCase(如 `Banner.tsx`),
  hook 文件用 `useXxx.ts` 驼峰。
- 页面切换用全局左侧可收起导航（展开 240px、收起 64px；900px 以下自动使用图标导航，收起偏好本地保存；顶部隐藏按钮可完全隐藏导航并释放占位，左上角独立按钮恢复，左侧边缘无恢复标签，隐藏偏好本地保存）(`src/components/NavRail/`)+ 手写 hash 路由
  (`src/hooks/useHashRoute.ts`,如 `#/assets`);新增页面时在这两处各加一项,
  不引入 react-router(页面多到需要嵌套路由时再评估)。
  “画布”导航及使用文档内的“打开画布”通过原生链接在新标签页打开 `#/storyboard-flow`，保留原页面；
  画布路由独占浏览器页面，不挂载全局 NavRail，也不显示恢复导航按钮或预留侧栏占位，直接访问和刷新同样生效。
  画布编辑器右上角不放常驻按钮：主题、余额、模板设置等统一进 Ctrl/⌘+K 命令窗口（命令表 `logic/canvasCommands.ts`，新增操作加在这里），Ctrl/⌘+F 按需搜索，Ctrl/⌘+\ 隐藏浮层；进入画布时有画布就打开上次的画布；没有画布且无示例时自动新建“未命名画布”并打开；示例画布页保留主题按钮与余额徽标；仅当原画布被删除或无权访问时显示居中开始页（`components/CanvasStart`，不自动新建，无页头和右上角按钮）。主题与全局导航共用 App 主题状态及 `mojian-theme`。
- 用户端“使用文档”位于资产库下方，页面为 `fronted/src/pages/docs/`，按路由懒加载。
  `#/docs?topic=workflow&section=ports` 支持定位指南和章节；文案保存在 `logic/guides.ts`
  与 `logic/workflowGuide.ts`，覆盖各页面操作，提供全文搜索、目录和功能页跳转，新增功能时同步维护。
- 组件归属判断:只被一个页面用 → 放该页面的 `components/`;被多个页面用 → 提升到 `src/components/`。
- 请求不要在页面里直接写 `fetch`,统一走 `src/api/` 封装;`logic/` 里的 hook 调 `src/api/`,
  组件不直接碰网络层。

## 管理后台入口与路由

侧栏分组（hash 路由，`admin/src/utils/adminRoutes.ts` 为唯一路由表，`useAdminRoute` 用 replaceState 改写旧地址）：

| 分组 | 页面与地址 |
|---|---|
| 概览 | 数据概览 `#/overview`、收入与消费 `#/finance` |
| 用户与运营 | 用户管理 `#/users`、余额与兑换码 `#/wallet`、使用记录 `#/usage-records`（可带 `?status&from&to&userId` 初始筛选）、站内公告 `#/announcements` |
| 模型与渠道 | 服务商与价格 `#/providers/{text,image,video}`（缺省 image）、模型分组 `#/model-routes`、开放 API `#/video-api` |
| 豆包渠道 | 豆包账号池 `#/doubao-accounts` |
| 系统 | 系统设置 `#/settings/{concurrency,example,mail,registration}`、系统监控 `#/system-monitor`、操作审计 `#/audit-logs`、管理员与权限 `#/admin-roles/{roles,members}` |

- 旧地址长期兼容：`#/account-settings[/text|image|video]` → `#/providers/…`；`#/account-settings/doubao-pool`、`#/cookie-management` → `#/doubao-accounts`；`#/settings` → `#/settings/concurrency`；未知地址 → `#/overview`。
- 页面统一用 `admin/src/components/` 的 PageHeader / SectionCard / SubTabs / Toolbar / DataTable / EmptyState / ErrorBanner / Drawer；长表单用右侧抽屉，确认类保持居中 ConfirmDialog。主题三态存 `admin-theme`，侧栏折叠存 `admin-nav-collapsed`。
- 收入与消费、站内公告、操作审计、管理员与权限为「预览」：前端与契约已就绪，后端未实现时显示「后端未接入」；`GET /api/admin/me/permissions` 已接入（管理员同权，读取失败不放行）。契约见 `docs/admin-console-contracts.md`。

## 后端架构规范(backend/)

这是一个大型项目,后端按**高内聚模块 + 严格分层 + 接口隔离**组织。所有业务代码放在
`internal/` 下,天然禁止被外部仓库引用。

### 目录布局

### workflow 模块的分层目录

`backend/internal/modules/workflow/` 使用独立的 Go 包边界，根包只保留对外门面和构造函数：

```text
workflow/
├── module.go                  # 稳定公共 API 与模块入口
├── app/                       # Service、运行编排、管理路由与应用层测试
├── http/                      # 工作流 HTTP handler 与基础路由
├── domain/                    # DTO、错误、DAG/端口/结果与 contracts
│   ├── contracts/
│   └── graph/
├── repository/                # 工作流、模板、运行历史与服务商配置存储
│   └── providers/
├── providers/                 # AI、模型、路由、价格与上游公开信息
├── execution/                 # 并发闸门与工作流级执行锁
│   ├── ai/
│   ├── image/
│   ├── models/
│   ├── pricing/
│   └── routes/
└── internal/task/              # 任务契约、图片/视频/输入/输出驱动
    ├── image/
    │   ├── image_tasks/
    │   └── xuetianai_com/
    └── video/
        ├── minimax_h3/
        ├── nocannobb_com/
        ├── yihongapi_com/
        └── xuetianai_com/
```

新增上游时，应在 `internal/task/{image,video}/<主域名下划线>/` 建立独立驱动；协议常量和管理配置保持在应用层，驱动只实现对应上游的请求、轮询、下载与参数校验。`app` 通过领域 DTO、Provider 接口和任务契约调用这些实现，不直接把上游细节泄漏到根包。

```
backend/
├── main.go                    # 唯一组装点(composition root):加载配置 → 建依赖 → 装配模块 → 启动
├── go.mod                     # module backend
├── migrations/                # PostgreSQL 迁移脚本,按序号成对命名(up/down)
│   ├── 0001_create_users.up.sql
│   └── 0001_create_users.down.sql
└── internal/
    ├── config/                # 配置:启动时一次性解析为 Config 结构体
    ├── server/                # HTTP server 组装、优雅退出(graceful shutdown)
    ├── middleware/            # 横切中间件:请求日志、CORS、鉴权、panic 恢复、限流
    ├── database/              # pgxpool 连接池初始化 + 事务管理器 TxManager
    ├── pkg/                   # 与业务无关的通用库(不许 import modules/)
    │   ├── response/          # 统一响应输出
    │   ├── errs/              # 业务错误类型与错误码表
    │   ├── ctxutil/           # context 键值存取(当前登录用户等)
    │   └── pagination/        # 分页参数解析与列表结果
    └── modules/               # 业务模块,一个功能域一个目录
        └── <模块名>/
            ├── module.go      # 模块门面:New(...) + RegisterRoutes(...),模块对外的唯一入口
            ├── handler.go     # HTTP 层:解析参数、校验、调 service、写响应
            ├── service.go     # Service 接口 + 私有实现,业务逻辑与事务边界
            ├── repository.go  # Repository 接口 + 实现,只做数据读写
            ├── entity.go      # 数据库实体(不导出到模块外)
            ├── dto.go         # 对外的请求/响应结构体
            └── errors.go      # 本模块的哨兵错误与错误码
```

已有的业务模块:

- `workflow/` — 分镜工作流编排（画布、DAG 执行、文本/图片/视频任务、服务商驱动、路由、价格、豆包浏览器通道、画布协议）。错误码 6xxxx。
- `asset/` — 素材资产管理（目录、上传、Range 预览、下载标记；本地/PG/OSS 存储）。错误码 7xxxx。
- `remote/` — 远程 Linux 服务器 SSH/SFTP 接入（资产库使用，凭证不落库）。错误码 8xxxx。
- `user/` — 注册/登录/验证码/会话/个人邀请码。错误码 2xxxx。
- `admin/` — 管理后台聚合接口（统计、用户、使用记录、系统监控）。错误码 10xxxx。
- `preset/` — 锦囊：预设提示词与角色卡、人物关系图。错误码 12xxxx。
- `mailsettings/` — 平台 SMTP 配置。错误码 13xxxx。
- `wallet/` — 用户余额、兑换码与消费流水。错误码 14xxxx。
- `videoapi/` — 对外 Seedance 开放 API（`/v1/...`）。

各模块的详细行为（持久化表/文件、接口、边界条件）见 `docs/agent-notes/feature-notes.md` 及对应专题文档。

模块过大时在模块目录内部再拆子包(如 `novel/chapter/`),对外仍只经 `module.go` 一个门面。

### 封装铁律(最重要的一节)

1. **模块对外只暴露五样东西**:`New` 构造函数、`RegisterRoutes`、`Service` 接口、DTO、哨兵错误
   (如 `ErrNotFound`)。其余一律小写不导出,包括 service/repository 的实现结构体和所有 entity。
2. **entity 不出模块**:数据库实体绝不直接 JSON 序列化返回,必须在 service 层转换为 DTO;
   repository 的方法签名可以用 entity,service 对外的方法签名只能用 DTO 与基础类型。
3. **跨模块依赖用"消费者定义接口"**:模块 B 需要模块 A 的能力时,禁止 `import backend/internal/modules/a`。
   做法:在 B 中定义只含所需方法的小接口,`main.go` 组装时把 A 的 Service 传给 B。

   ```go
   // modules/novel/service.go —— novel 需要查用户,但绝不 import user 包
   type UserGetter interface {
       GetUserName(ctx context.Context, userID int64) (string, error)
   }
   func NewService(repo Repository, users UserGetter) Service { ... }

   // main.go —— 唯一知道所有模块的地方
   userMod := user.New(db)
   novelMod := novel.New(db, userMod.Service()) // user.Service 天然满足 novel.UserGetter
   ```

4. **构造函数注入,禁止全局状态**:依赖(db、logger、其他模块接口)全部经 `New` 参数传入。
   禁止包级可变变量、禁止 `init()` 做有副作用的事、禁止业务代码里读 `os.Getenv`(只有
   `internal/config` 可以)。
5. **依赖方向单向**:`handler → service → repository → database`。反向引用、跨层调用
   (handler 直接调 repository)一律禁止。`internal/pkg/` 不许 import 任何业务模块。
6. **接口定义在使用方**:service.go 里定义 `Repository` 接口并由本文件的实现满足;这样换存储、
   写 mock 都不动上层代码。

### 各层职责

| 层 | 允许做 | 禁止做 |
|----|--------|--------|
| handler | 解析路径/查询/请求体、参数校验、调 service、用 `response` 包写响应 | 业务逻辑、SQL、import `database` |
| service | 业务规则、权限判断、事务边界、entity↔DTO 转换、调其他模块接口 | import `net/http`、拼 SQL |
| repository | SQL / 数据读写、entity 映射 | 业务判断、调用其他模块 |

- 所有 service / repository 方法第一个参数必须是 `ctx context.Context`,并一路透传。
- 当前登录用户由鉴权中间件写入 context,业务代码经 `ctxutil.CurrentUser(ctx)` 读取,
  不许从 header 里自行解析。

### 路由与响应

- 每个模块在 `module.go` 的 `RegisterRoutes(mux *http.ServeMux)` 中注册本模块全部路由,
  `main.go` 逐模块调用;新增模块只改 `main.go` 一处。
- 路由用 Go 1.22+ 方法路由写法:`mux.HandleFunc("GET /api/novels/{id}", h.getNovel)`。
- 路径前缀:用户端 `/api/<资源>/...`,管理端 `/api/admin/...`。
- 所有响应统一经 `internal/pkg/response` 输出,禁止在 handler 里手写 `json.NewEncoder`:
  - 成功:`{"code": 0, "message": "ok", "data": ...}`
  - 列表:`data` 为 `{"list": [...], "total": n, "page": p, "pageSize": s}`,
    分页参数统一为 `page`(从 1 起)和 `pageSize`(默认 20,上限 100)。

### 错误处理

- 业务错误统一用 `internal/pkg/errs` 定义:`errs.New(code, message)`,常见类别提供构造器
  (`errs.NotFound`、`errs.InvalidParam`、`errs.Unauthorized`、`errs.Forbidden`)。
  错误码分段:0 成功;1xxxx 通用;2xxxx user;6xxxx workflow;7xxxx asset;
  8xxxx remote;10xxxx admin;12xxxx preset;3xxxx/4xxxx/5xxxx/9xxxx/11xxxx 已废弃(原
  novel/drama/workspace/category/community,分段保留不复用);新模块续段并在 `errs` 包注释中登记。
- handler 末尾统一 `response.Error(w, err)`:是 `errs` 错误则映射对应 HTTP 状态与 code,
  否则按 500 处理并只返回笼统信息(内部错误详情只进日志,不下发给客户端)。
- service / repository 返回错误必须带上下文包装:`fmt.Errorf("get novel %d: %w", id, err)`;
  判断错误用 `errors.Is` / `errors.As`,禁止字符串比对。
- 除 `main.go` 外禁止 `panic`、`log.Fatal`、`os.Exit`。

### 数据库(PostgreSQL)与事务

- 数据库统一使用 **PostgreSQL**;驱动固定为 `github.com/jackc/pgx/v5` + `pgxpool`
  (这是后端唯一预先批准的第三方依赖,不引入 ORM)。
- 连接串经环境变量 `DATABASE_URL`(配置在根目录 `.env`,见「环境配置」)进入
  `internal/config`;`internal/database` 负责创建 `*pgxpool.Pool`,业务代码不许自建连接。
- **迁移**:所有表结构变更写成 `backend/migrations/` 下的成对 SQL 文件,
  文件名 `<四位序号>_<说明>.up.sql` / `.down.sql`(golang-migrate 格式);
  禁止手改数据库结构、禁止在代码里 `CREATE TABLE`。
- **命名约定**:表名蛇形复数(`users`、`novel_chapters`);列名蛇形;主键
  `id BIGINT GENERATED ALWAYS AS IDENTITY`;每张表必带
  `created_at` / `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`;外键列 `<单数表名>_id`。
- **事务**:`internal/database` 提供 `TxManager`,暴露 `WithTx(ctx, func(ctx) error)`;
  事务边界只允许出现在 service 层,repository 从 ctx 中取事务句柄,不感知事务的开启与提交。
- SQL 一律用 `$1, $2` 参数占位,禁止字符串拼接用户输入。
- 禁止在循环里逐条查询(N+1),列表场景用批量查询;分页查询必须带 `ORDER BY` 保证结果稳定。

### 日志

- 统一用 `log/slog` 结构化日志,logger 经构造函数注入;禁止 `fmt.Println` / `log.Print` 调试残留。
- 请求日志中间件为每个请求生成 request id 并注入 ctx,业务日志从 ctx 取出携带,
  记录字段用 key-value(`slog.Int("userID", id)`),不拼字符串。
- 日志里禁止输出密码、token、完整手机号等敏感信息。

### 测试

- service 层是必测层:依赖全是本模块定义的小接口,用手写 mock 结构体即可,表驱动风格。
- repository 测试可依赖真实数据库时标记 `t.Skip` 于无环境场景,或放构建标签后置。
- 测试文件与被测文件同目录同包(`service_test.go` 挨着 `service.go`)。

### 新增模块检查清单

1. 建 `internal/modules/<名>/`,按上述七个文件组织;先写 `service.go` 的接口再写实现。
2. 需要别的模块能力 → 在本模块定义消费者接口,不 import 对方。
3. `errs` 错误码表登记新分段;`module.go` 暴露门面。
4. `main.go` 组装并 `RegisterRoutes`;前端在 `src/api/` 加对应文件。
5. `go vet ./... && go test ./... && go build ./...` 全绿。

## 通用约定

- 前后端接口路径必须以 `/api/` 开头。
- 代码注释、提交信息用中文;标识符(变量、函数、文件名)用英文。
- 不要引入新框架或大型依赖(如 gin、gorm、redux)前先与维护者确认;后端优先用标准库,
  唯一预批准的第三方依赖是 pgx/v5(PostgreSQL 驱动)。
