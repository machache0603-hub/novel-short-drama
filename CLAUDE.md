# CLAUDE.md

小说短剧平台。本文件与 `AGENTS.md` 内容一致,修改任意一份时必须同步另一份。

## 项目结构

| 目录 | 说明 | 技术栈 |
|------|------|--------|
| `fronted/` | 用户端前端(目录名拼写即如此,勿改名) | React 19 + TypeScript + Vite |
| `admin/` | 管理后台前端 | React 19 + TypeScript + Vite |
| `backend/` | 后端服务 | Go 1.26,标准库 `net/http`,数据库 PostgreSQL(驱动 pgx/v5) |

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
  两者字段保持一致。**新增配置项时必须同步更新 `.env.example` 和本节变量表**。
- 后端:`internal/config.Load()` 启动时自动加载根目录 `.env`(依次尝试 `./.env`、`../.env`,
  已设置的系统环境变量始终优先于文件);业务代码依旧禁止读 `os.Getenv`,新变量一律先加进
  `Config` 结构体再使用。
- 前端:两个 Vite 项目的 `envDir` 都指向仓库根目录。只有 `VITE_` 前缀的变量会打进浏览器
  代码(经 `import.meta.env` 读取),**禁止把密钥、token 等敏感信息放进 `VITE_` 变量**;
  构建期变量(端口、代理目标)在 `vite.config.ts` 里经 `loadEnv` 读取。

| 变量 | 使用方 | 用途 | 默认值 |
|------|--------|------|--------|
| `BIND_HOST` | backend | HTTP 监听地址；生产宿主机反向代理部署设为 `127.0.0.1` | 空（所有网卡） |
| `PORT` | backend | HTTP 监听端口 | `8080` |
| `CORS_ORIGINS` | backend | 允许携带 Cookie 跨域访问 API 的来源白名单,逗号分隔,禁止 `*` | `http://localhost:5173,http://localhost:5174` |
| `SESSION_COOKIE_SECURE` | backend | 会话 Cookie 是否仅通过 HTTPS 传输;生产必须开启 | `false` |
| `ADMIN_INIT_EMAIL` | backend | 首次无管理员时创建初始管理员所用邮箱 | `admin@qiongzhitang.local` |
| `ADMIN_INIT_PASSWORD` | backend | 首次无管理员时创建初始管理员所用密码;已有管理员时忽略 | 空(首次启动必须配置) |
| `ALLOW_DEV_CODE` | backend | 是否允许验证码写日志并通过 `devCode` 返回;仅本地联调可开启 | `false` |
| `WORKSPACE_ROOT` | backend | workspace 模块的本地根目录(未配数据库时的存储;配了则作为一次性导入源) | `./workspace` |
| `WORKFLOW_DATA` | backend | workflow 模块的数据目录(未配数据库时的存储;配了则作为一次性导入源) | `./workflow-data` |
| `WORKFLOW_USER_CONCURRENCY` | backend | 单用户跨工作流节点并发上限,范围 1–64 | `8` |
| `WORKFLOW_PROVIDER_CONCURRENCY` | backend | 同一服务商来源跨模型并发上限,范围 1–64 | `4` |
| `ASSET_DATA` | backend | asset 模块的文件系统回落目录(未配数据库时的存储) | `./asset-data` |
| `USER_DATA` | backend | user 模块的文件系统回落目录(未配数据库时的存储) | `./user-data` |
| `PRESET_DATA` | backend | preset 模块(锦囊)的文件系统回落目录 | `./preset-data` |
| `SMTP_HOST` | backend | 邮件发信 SMTP 服务器(邮箱验证码;留空走模拟) | 空 |
| `SMTP_PORT` | backend | SMTP 端口,465 走隐式 TLS,其余走 STARTTLS | `465` |
| `SMTP_USER` | backend | 发件邮箱账号 | 空 |
| `SMTP_PASS` | backend | SMTP 授权码(不是邮箱登录密码) | 空 |
| `SMTP_FROM` | backend | 发件人显示名 | `穹智堂` |
| `REMOTE_KNOWN_HOSTS` | backend | SSH 主机指纹文件路径;生产远程连接必须配置 | 空 |
| `REMOTE_ALLOW_PRIVATE` | backend | 是否允许远程连接内网/环回/链路本地地址 | `false` |
| `REMOTE_INSECURE_HOST_KEY` | backend | 是否跳过 SSH 主机指纹校验;仅本地联调可开启 | `false` |
| `AI_PROVIDER_<名字>` | backend | 平台 AI 多服务商写法,每行一家:`接口地址\|密钥\|模型1,模型2`(密钥留空拒绝执行) | 无 |
| `AI_API_BASE` | backend | 平台 AI 单服务商写法:OpenAI 兼容接口地址 | `https://api.deepseek.com/v1` |
| `AI_API_KEY` | backend | 单服务商的 API Key;留空时拒绝执行 | 空 |
| `AI_MODELS` | backend | 单服务商的模型 id 列表,逗号分隔(兼容旧的 `AI_MODEL`);用户自配置的模型存 `WORKFLOW_DATA/models.json` | `deepseek-chat` |
| `VIDEO_PROVIDER_<名字>` | backend | 平台视频生成服务商,每行一家:`协议\|接口地址\|密钥\|模型1,模型2`(支持 `autodl-minimax-h3`;缺密钥时拒绝生成，`mock` 不再对用户开放);用户自配置的视频模型存 `WORKFLOW_DATA/video-models.json` | 无 |
| `VIDEO_DNS_OVER_HTTPS` | backend | 视频 API/轮询/下载的 DNS JSON HTTPS 解析端点;代理 Fake-IP 环境可用 `https://1.1.1.1/dns-query`，必须使用公网 IP 且保留 TLS/公网校验;只发送待解析域名，不发送 Token 或提示词 | 空(系统 DNS) |
| `DATABASE_URL` | backend | PostgreSQL 连接串;配置后 workspace/workflow/asset 数据全部存数据库,留空各模块回落文件持久化 | 空(回落文件持久化) |
| `VITE_DEV_PORT` | fronted | 用户端开发服务器端口 | `5173` |
| `VITE_ADMIN_DEV_PORT` | admin | 管理后台开发服务器端口 | `5174` |
| `VITE_API_PROXY_TARGET` | fronted / admin | 开发代理:`/api` 转发目标 | `http://localhost:8080` |
| `PUBLIC_ORIGIN` | docker-compose | 生产外部 HTTPS 来源,同时用作 CORS 白名单 | 无(部署必填) |
| `HTTP_BIND` / `HTTP_PORT` | docker-compose | 宿主机网关监听地址与端口 | `127.0.0.1` / `8088` |
| `POSTGRES_USER` / `POSTGRES_DB` / `POSTGRES_PASSWORD` | docker-compose | 生产 PostgreSQL 账号、库名与密码 | 密码必填 |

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

- 编辑器、锦囊、角色卡、资产库与使用文档统一沿用画布的中性黑灰视觉，主题令牌位于 `fronted/src/styles/studioTheme.module.css`，由 `App.tsx` 限定到这五个页面；画布与登录页保持独立主题。页面工具栏与目录面板使用圆角、低对比边框，正文继续保留阅读排版；窄屏目录栏纵向布局，资产大图网格自适应列数。

- 页面目录名用小写 kebab-case(如 `novel-detail/`),组件文件用 PascalCase(如 `Banner.tsx`),
  hook 文件用 `useXxx.ts` 驼峰。
- 页面切换用全局左侧可收起导航（展开 240px、收起 64px；900px 以下自动使用图标导航，收起偏好本地保存；顶部隐藏按钮可完全隐藏导航并释放占位，左上角独立按钮恢复，左侧边缘无恢复标签，隐藏偏好本地保存）(`src/components/NavRail/`)+ 手写 hash 路由
  (`src/hooks/useHashRoute.ts`,如 `#/workbench`);新增页面时在这两处各加一项,
  不引入 react-router(页面多到需要嵌套路由时再评估)。
  “画布”导航及使用文档内的“打开画布”通过原生链接在新标签页打开 `#/storyboard-flow`，保留原页面；
  画布路由独占浏览器页面，不挂载全局 NavRail，也不显示恢复导航按钮或预留侧栏占位，直接访问和刷新同样生效。
- 用户端“使用文档”位于资产库下方，页面为 `fronted/src/pages/docs/`，按路由懒加载。
  `#/docs?topic=workflow&section=ports` 支持定位指南和章节；文案保存在 `logic/guides.ts`
  与 `logic/workflowGuide.ts`，覆盖各页面操作，提供全文搜索、目录和功能页跳转，新增功能时同步维护。
- 组件归属判断:只被一个页面用 → 放该页面的 `components/`;被多个页面用 → 提升到 `src/components/`。
- 请求不要在页面里直接写 `fetch`,统一走 `src/api/` 封装;`logic/` 里的 hook 调 `src/api/`,
  组件不直接碰网络层。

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

- `workspace/` — 服务器工作区文件管理(目录树、文件读写、搜索)。持久化:配置
  `DATABASE_URL` 时存 PostgreSQL(`workspace_entries` 表,首次启动自动从本地文件导入),
  留空回落到服务器文件系统(`WORKSPACE_ROOT`)。对应前端页面
  `fronted/src/pages/workbench/`(墨笺 · 创作工作台);本地目录来源会定时及在窗口重新聚焦时
  检查外部变更,同步目录树与已打开文件,同时对未保存内容做版本冲突保护。
- `workflow/` — 分镜工作流编排。根包 `module.go` 仅暴露稳定入口，应用编排位于 `app/`，纯领域规则位于 `domain/`，模型服务商适配位于 `providers/` 和 `internal/task/`；DAG 定义、无环校验、按依赖拓扑的异步执行引擎、共享记忆池、
  运行日志与轮询；AI 接入为 Provider 接口(多服务商 `AI_PROVIDER_*`,Anthropic 地址自动走
  Claude 原生协议,其余走 OpenAI 兼容接口,Key 留空拒绝执行);任务正文与隐藏任务指令分开保存,
  正文作为 user input,`NodeDTO.Instructions` 作为仅对当前任务生效的隐藏 system/project context（运行时初始化上下文,不显示在正文输入框）;
  连线只传递正文,任务之间只共享记忆池。节点类型经 `role` 分流:`image` 图片块(挂图片供下游在
  输入里用 `@` 引用,记号 `{{图片:节点ID:名称}}`)、`video` 视频生成块(统一输入 + 参考图 +
  参考音频附件 + 节点级生成参数(时长/宽高比/分辨率)→ 产物经 AssetWriter 消费者接口写回
  资产库「工作流产物」；图片和视频产物以任务标题加实际格式后缀命名，重名加序号且不覆盖旧资产，画布采用实际入库名称。`NodeRunDTO` 以 `outputAssetId`/`outputMime` 指向产物)。视频接入为
  多厂商抽象:`internal/task/video` 的 `Generator` 接口 + 按「协议」分流的 driver 工厂
  (`internal/task/video/generator.go` 的 `videoDrivers`,对用户开放 `autodl-minimax-h3`，并将
  `seedance-video-tasks`（xuetianai.com 的 `/api/v3`）与 `unified-video-tasks`（nocannobb.com 的 `/api/v1`）作为两个独立驱动，目录分别为 `internal/task/video/xuetianai_com/` 与 `internal/task/video/nocannobb_com/`；
  `mock` 仅供内部测试；
  H3 独立实现位于 `internal/task/video/minimax_h3/`，接入 AutoDL ComfyUI 的
  三模式共用系统密钥：`minimax_h3_lightx2v_no_pic` 文生视频（1～15 秒、480p/768p），
  `minimax_h3_lightx2v_v5` 全模态/多图参考（1～9 张、1～10 秒、480p/768p/1080p、可设 Seed），
  `minimax_h3_lightx2v` 首尾帧（明确选择两帧、1～15 秒、480p/768p、未开放 Seed）；均支持横/竖/方形。
  参考图采用官方在线调用支持的 Base64 Data URL，不公开私有资产、不要求额外 Token；
  当前三工作流不支持参考音频/视频。“全模态”在本项目明确指多图参考，不宣称完整即梦能力。
  独立驱动 `parameters.go` 提供能力 DTO 与参数校验；`video_references.go` 负责鉴权读取、去重及严格限额。
  使用 ComfyUI 分组原始 Token，提交一次后轮询并下载临时产物，缺密钥时报错；
  出站 HTTPS/公网地址校验、200MB 下载限制、30 分钟总时限；停止本地等待不代表远端任务取消。
  提交/轮询由 driver 内部封装，对 runner 保持同步语义；配置见 `docs/autodl-minimax-h3.md`)，视频模型注册表(`video_models.go`)
  与文本模型对称:平台 `VIDEO_PROVIDER_*` + 用户自配置(`/api/workflows/video-models`,
  存 `user_video_models` 表或 `video-models.json`),节点以 `model` 字段存视频模型引用。
  视频块空模型必须先配置（60019），内置模拟模型及公开 `mock` 协议已移除；旧模拟引用拒绝生成，不自动切换付费模型。
  模拟配置不再列出且禁止新建/更新，历史工作流与产物仍保留；列表返回 `ready/configError`，
  保存及执行前进行本地参数/Token 存在性检查（60020，不代表厂商鉴权已通过）。
  视频块左键进入 `VideoPromptDialog.tsx`（单一输入、附件与结果预览，无独立描述或风格字段）；
  普通任务使用 `TaskContentEditor.tsx`，视频使用 `VideoInputComposer.tsx`；均复用单一输入草稿，
  视频输入区支持上传/拖放/粘贴参考图、资产库选择、缩略图排序和 @ 引用，单张最多 5MB。
  参考图上传和预览位于提示词输入框上方，采用紧凑横排；无图时为 88px 方形上传入口。
  `VideoReferenceStack.tsx` 直接展示全部缩略图和文件名，多图在单行内横向滚动；
  已移除叠放展开、左右显示/隐藏按钮及相关状态，不再遮挡上传工具；保留引用、排序、移除与键盘操作。
  引用存为 `{{参考图:资产ID}}`，输入中的引用卡片与 @ 菜单显示文件原名；重排、同名图片仍按资产 ID 区分。
  普通任务和视频共用 `refInput.ts` 渲染文件名引用卡片，保留原名中的空格和特殊字符，悬停可查看完整名称；
  视频输入支持按文件名检索图片和本任务音频/文本附件，复用统一草稿，保存或重开仍显示文件名，模型的媒体能力限制不变。上传同名文件不覆盖旧资产。
  `VideoFramePicker.tsx` 支持指定与交换首尾帧；上传中和参考图缺失时不能发起生成。
  首尾帧浮动面板在提示词上方使用两个 48px 图片入口，中间交换顺序；点击入口上传、从资产库单选或复用已有参考图，缩略图支持更换与清除。上传与资产选择直接绑定所选帧，保留参考图校验，取消常驻大预览与下拉框。
  视频浮动输入器空态保持紧凑布局，缺少参考图通过禁用生成按钮及悬停提示反馈；右上角放大为视口居中 920×480（小屏自适应）的遮罩面板，素材分类筛选、底部参数和草稿共用，Esc 优先关闭菜单、再缩回面板。
  图片与视频全能参考的“＋”共用 ReferenceAddMenu，三项为上传参考内容、从资产库添加、从画布选择；画布列表仅显示其他图片块当前图片，按选择时的资产快照添加，保留大小和数量限制，图片块仍单图并保留历史。
  视频编辑器右侧嵌入 `VideoParameters.tsx`（模型、生成模式、时长、画幅、分辨率、支持的 Seed），
  模型选择仅显示名称，平台模型不拼服务商前缀，自定义名称原样保留；不显示来源角标与重复配置说明，保留异常和旧模拟已移除提示。
  H3 的已知技术工作流名称统一显示为 `MiniMax H3`，仅改变展示，不改写接口 ID、模型引用或生成模式。
  生成模式（文生视频 / 全模态 / 首尾帧）、视频时长、画面比例与分辨率在右侧同一行使用四个纯文字下拉菜单，
  控件只显示当前参数值，文字相对整个控件水平居中，不显示下拉箭头；省略可见字段标题并保留无障碍名称；时长选项随生成模式变化，
  默认参数保持空值语义，已有越界参数保留展示并提示重选，不因切换控件而改写历史配置。
  四项参数由 `VideoParameterSelect.tsx` 统一为一体式等宽参数栏，浅底、细分隔线和 36px 文字控件，
  模式轻微浮起，悬停及展开用主题色反馈；圆角菜单随最长选项文字自适应宽度，选项文字居中，选中勾固定靠右，适配明暗主题；
  菜单淡入滑动展开、退场后隐藏，退场期间禁用交互，兼容减少动态效果偏好；支持键盘导航、
  数字检索、选中标记与上下避让；Esc 仅收起已展开菜单，参数内 Delete 不触发画布删除。
  左侧保留统一输入与参考图，首尾帧模式下补充选帧区；`VideoEditorTools.tsx` 在弹窗标题栏内、任务标题与状态之间横排补充资料和高级设置入口。
  下拉面板默认隐藏、互斥展开、独立滚动，保留任务名称、连接点、记忆、视频文件与文本附件管理；
  点击编辑器其他区域、再次点击入口或按 Esc 收起，收起前提交草稿，Esc 不穿透关闭主编辑器。
  视频工作室桌面端采用双栏独立滚动、固定底部操作栏；窄屏改为单栏滚动，扩展入口在标题栏第二行排列，
  桌面弹窗最大 1320×920px，随窗口保留边距缩放；「视频模型」与「切换工作流」共用 `FlowSelect.tsx` 主题化菜单，支持选中标记、键盘检索、Esc 收起与禁用项说明，保留模型引用和工作流新建/切换逻辑。
  结果预览保留空态/运行中/失败提示；配色随全局明暗主题切换，仅调整展示，不改变生成与版本保留逻辑。
  左键、右键「编辑视频（输入 / 参数）」及配置校验入口均打开同一个编辑器，已移除独立参数页。
  关闭/保存先提交草稿，统一保存输入与参数且不会自动生成；公共展示逻辑在 `logic/useVideoEditor.ts`。
  右侧生成配置直接选择平台模型，或进入模型管理绑定，优先使用根 .env 配置，无需重复填写 Token；
  自定义模型表单默认收起，系统密钥只在后端使用、不继承到自定义接口；历史模拟 GIF 明确标识，
  不删除旧产物。局部重跑只预检实际执行节点，复用节点不自动重新生成。
  单节点/从此续跑只要求执行范围外、实际消费的直接上游已有完整成功输出；根输入可首次单跑，
  连接后的普通/万能任务在编辑器中只显示并编辑本块本地正文；直接文字上游在编辑器顶部按连线顺序显示为可引用卡片，运行时默认按顺序合并上游输出与本地正文；输入/输出直通块可直接编辑上游文字结果，保存至原结果记录并供下游使用；多上游分别编辑，示例仍只读；
  在正文中插入 `{{任务:节点ID:标题}}`（可通过 `@` 菜单或顶部卡片插入）时，只取所选直接文字上游，避免重复合并；
  当前任务 Instructions 仍作为隐藏 system context 传给该任务，不写入正文或上游输出；
  视频任务默认跟随上游，允许在视频输入框直接修改，通过独立 `videoInputOverride` 仅保存到当前块，
  不修改上游输出、其他分支或共享记忆；显式空字符串表示主动清空，缺省或 null 表示跟随上游。
  支持「恢复上游输入」，恢复前读取完整上游正文；保存、生成和新版本快照均使用当前有效输入。
  多上游按连线顺序以空行合并，不添加来源标题/分隔描述；无上游的起始任务只展示并编辑正文 Input，
  旧数据仅在 Input 为空时从 Instr 回落；Instructions 始终独立保存，编辑正文不会清空或显示它。
  右键菜单的「编辑任务」与「输入内容」合并为单一「编辑任务」入口，左键与设置按钮也打开同一窗口。
  普通、万能、输入、输出任务共用卡片下方浮动编辑器：素材“＋”、输入区、底部参数，右上角放大为居中遮罩面板并按素材分类筛选；模型仅用于普通/万能任务，透传任务无模型选择，名称、连接点、保存与续跑放进“···”，底栏保留记忆设置及历史输出。
  所有任务卡片统一为视频任务的 236px 宽度与 16:9 空态，图片加载后保留原图比例；普通、万能、输入、输出任务沿用同样的标题、渐变底色、细边框与选中轮廓，内部仅保留正文摘要，不显示模型和类型徽标。全部浮动编辑器共用圆角、间距、280px 最小高度（小屏受视口约束）、48px 素材缩略图和紧凑底栏，正文由外层单一滚动区承载，引用卡片不继承输入框高度；文字任务的直接上游卡片位于正文区上方，正文区不重复显示上游全文，输入/运行/历史语义不变。图片编辑器同样支持居中遮罩放大。
  浮动任务输入框默认紧凑高度，放大后随居中面板伸展，长内容在框内滚动，输入草稿不因放大/缩回丢失。
  所有任务输入框支持直接粘贴图片，`useTaskImagePaste.ts` 统一读取剪贴板图片、显示上传状态与错误；上传至「工作流附件」并保留原名，同名冲突新增资产，可编辑输入在粘贴位置插入缩略图引用，视频使用资产 ID 参考图记号并沿用格式/大小/数量校验。输入/输出结果编辑区直接修改原文字结果；普通输入框粘贴图片沿用附件处理；上传中阻止运行，异步完成后检查工作流与节点身份，关闭或切换编辑器不向其他输入框插入图片。
  普通任务底栏移除「历史输出」。所有生成任务块悬浮/键盘聚焦时在右上角显示生成数量，点击 NodeResultsPanel 打开当前结果，左下角上一项/下一项及当前/总数；图片、视频和文本结果同步展示各自的生成提示词、模型和参数，缺失快照明确提示。媒体可下载，文本可复制，Esc 或外部点击关闭。结果浏览不覆盖当前草稿。
  画布顶部不再展示模型管理按钮；AI 润色/生成弹窗内选择模型并可进入模型管理，选择不改变任务运行模型。
  AI 助手请求携带模型引用，后端校验当前用户可见模型；失效引用直接报错，不静默切换模型。关闭弹窗后忽略旧请求结果。
  保留附件和 @ 引用，失焦/保存/运行前提交草稿，普通/万能任务接入文字上游时正文仍可编辑且上游以顶部引用卡片呈现，视频可独立编辑；画布卡片只显示摘要，不内联编辑。
  本任务附件/角色资料与连线输入分离，作为模型上下文；下游与独立分支未完成不阻挡。未执行节点保留历史终态或 idle，
  不伪装为完成；编排边界在 `run_plan.go`，前端对应 `logic/runScope.ts`。
  持久化:配置 `DATABASE_URL` 时存 PostgreSQL(`workflows` /
  `workflow_runs` / `workflow_templates` / `user_models` / `user_video_models` 五张表,首次启动自动从旧 JSON 文件导入),
  定义与历史正文分开持久化；留空回落 JSON 文件(`WORKFLOW_DATA`,运行正文独立文件、最近十条摘要索引)。
  左侧原任务节点库改为 MCP 共享记忆池专用侧栏，移除侧栏任务列表、模板与操作说明；
  任务创建和模板复用仍通过画布右键菜单。记忆池在所有屏幕尺寸下覆盖于画布上方，展开、收起和拖拽调宽
  均不改变画布尺寸、视角或任务块位置；浮层外的画布仍可操作。共用一个 26px 方形箭头，始终竖直居中，
  展开后随浮层右缘移动并转向，收起后回到画布左缘；支持键盘焦点、Esc 收起与减少动态效果偏好。
  收起时保留记忆页签、筛选、滚动和编辑内容，隐藏内容不可聚焦或点击。
  记忆池提供条目、上下文、参数三个视图，展示有效条目数（键和值非空）、共享段字符数、当前任务读写声明、
  写入来源与更新时间，支持搜索、筛选、全文查看、复制、刷新与手动增删改；底部仅保留日志与历史。
  上下文预览按当前池内容生成，不代表历史请求快照；声明读取不等于实际读取记录，自动写入仍保留输出前 120 字。
  运行中禁止手动改写，切换工作流清理编辑态并忽略过期记忆响应；记忆展示逻辑在 `logic/memoryPool.ts`。
  底部历史面板使用可纵向滚动的自适应记录卡片，展示本地时间、状态、任务数及当前查看标记；支持刷新、加载/失败/空态。
  历史仅按需载入日志与输出，运行中禁用切换；列表请求按工作流隔离，过期响应不覆盖新页面。
  所有任务支持 `inputs` / `outputs` 命名接口（输入、输出各最多 8 个），每个接口以 `side`
  选择上/下/左/右位置（`top` / `bottom` / `left` / `right`），同一边输入输出混排防重叠；
  连线用 `fromPort` / `toPort` 指向具体接口，按所在边方向进出，位置调整不改变连线与执行依赖。
  旧图缺省为一个左侧输入/右侧输出，空数组表示禁用该类接口。输出均传递当前任务完整结果，
  同一上游的多接口连线只汇聚一次结果；删接口同步断开相关连线。图片/视频画布卡片无底部文字栏。
  所有类型任务的画布输入/输出连接点支持右键删除，菜单显示相关连线数量，只操作所点接口；
  默认接口与命名接口一致，删除连线与接口可一次撤销/重做。连接点支持键盘聚焦，Enter、Delete、
  Shift+F10 打开专用菜单，Esc 取消并返回连接点，保留输出端左键拖线。
  普通任务块底部统计与操作仅悬停或键盘聚焦时显示，不改变块尺寸；所有类型任务不再提供手动添加连接点入口。
  画布四边添加按钮和编辑器内添加输入/输出按钮均已移除；保留现有接口、连线及接口名称、位置与删除操作。
  视频右键菜单与编辑器的「重新生成」在原块旁新建独立版本（`logic/videoVersions.ts`），
  自动编号并避开现有块，保存当前完整输入、参考图、参数和接口快照，仅新增「原视频 → 新版本」连线，
  不再复制源头/上游到新版本的连线；继续生成形成版本链。连线 `kind=version` 用虚线展示版本来源，
  不是数据依赖：不将视频产物说明当作提示词、不继承父版本失败、不隐式扩大下游付费执行范围。
  新版本输入可独立编辑；普通数据连线默认接收直接上游输出，视频本块显式修改时使用独立输入。长提示词先读取完整正文，禁止用预览摘要生成。
  上游参考图按资产 ID 去重后保存到新版本附件，删除/更改原块附件不影响快照；缺少必要接口时补齐连接点。
  先提交输入草稿、保存新定义，再只运行新块（`mode=single`）；原视频及其他任务结果不覆盖，
  各版本资产随最新运行状态持久化，超过十条运行日志仍可恢复。显式整体/下游运行仍遵循其所选范围。
  首次生成仍在当前块执行，上传视频不视为生成产物；运行/提交期间防重复点击，不联动上下游任务。
  连接点位置下拉框固定 68px、靠近标签，不随接口卡片拉伸。
  任务编辑器与视频高级设置的输入/输出接口名称使用下拉菜单（编号名称、已有自定义名称与「自定义名称…」）；
  仅选择自定义时展开名称输入框，保存沿用草稿提交机制；名称变更不改变接口 ID 或已有连线。
  名称下拉框最大 96px，与连接点位置和删除按钮水平排列，窄屏可收缩；名称选择逻辑位于 `logic/usePortNamePicker.ts`。
  顶部工具栏「··· → 整理」按连线的最长路径层级从左到右排布，同级任务同列，父任务尽量居中于
  子任务；分支/汇合共用下游只排一次，独立任务组分隔，按实际卡片与接口尺寸避让。
  整理只调整坐标并自动保存、居中显示，不修改内容、模型、附件、连线或执行状态；再次整理位置稳定。
  整理作为完整编辑历史的一步保存位置与视角；后续编辑按顺序撤销，切换工作流清除旧撤销记录。
  版本连线参与视觉排布，重复接口连线去重；环图提示并保留现有位置。逻辑见 `logic/workflowLayout.ts`。


  图片块采用单张当前输出与块内历史（`imageHistory` / `imageCurrentId`），历史快照包含资产原名、来源、时间及可选生成提示词/模型/参数/参考图。
  `attachments` 只投影当前图，生图草稿 `image` 的提示词与参考图独立保存，不传给下游；旧多图块在读取时仅清理该块、相关连线与分组成员，原资产保留。
  单击图片块打开 `ImageTaskPanel.tsx` 旁侧编辑器，支持单张上传/拖放/粘贴/资产库选择、名称与历史切换；双击与单击使用同一编辑入口，不再打开大图。选中图片块后上方显示紧凑操作栏（任务编辑/历史/下载，纯引用块仅下载）。
  首次上传默认原文件名，自定义名字与切换历史独立；新上传保留旧图。历史不依赖运行日志，刷新后仍可恢复。
  下游连线及图片引用始终跟随当前图，旧文件名引用和视频上游历史资产记号兼容解析到当前图；切换不自动执行，不改变已有产物。
  已有当前图可直接作为单节点运行的边界输入，无需先运行图片块；空图无生图驱动时拒绝执行，运行期间禁止切换图片。
  生图已接入两个独立驱动：`internal/task/image/image_tasks/` 对应 `/api/v1/image-tasks`，
  `internal/task/image/xuetianai_com/` 对应 xuetianai OpenAI 图片接口；管理员配置并启用服务商后，
  图片块可选择模型生成，接口与持久化详见末尾“GPT Image 图片任务”。
  生成器契约位于 `internal/task/image/generator.go`，协议分发位于 `internal/task/image/protocol.go`；无新增环境配置。

  画布提供完整撤销/重做（最近 100 步，`logic/useWorkflowGraph.ts` / `editHistory.ts`），
  支持移动、连线、任务内容/附件/接口、删除、整理、分组及采用版本标记；同一操作内的节点与连线
  修改原子提交，拖动不按帧记录。Ctrl/⌘+Z 撤销，Ctrl/⌘+Shift+Z 或 Ctrl+Y 重做；
  文本框内保留原生文本撤销。新编辑清除重做分支，切换/刷新清空历史，运行产物不回滚。
  Ctrl/⌘ 点选或框选后可创建分组，编辑组名、拖动组标题整体移动、折叠/展开和解散；
  每个任务只属于一个组，折叠仅隐藏内部任务与内部连线，对外连线汇聚到组卡，不影响执行范围。
  分组经 WorkflowDTO.groups 保存（沿用 JSON 存储，无新增表），旧客户端未传 groups 时保留有效成员；
  删除任务同步清理分组成员，解散保留任务和连线。界面见 GroupFrame.tsx，几何逻辑见 workflowGroups.ts。
  画布左上搜索任务名称，Enter 或选择结果定位并高亮，折叠组内的命中任务自动展开；右下小地图
  展示任务与当前视野，支持点击定位、拖动、方向键平移和收起。导航见 FlowNavigation.tsx。
  顶部「检查」集中展示模型、参数、参考图/引用、连线及边界上游状态问题，并可定位任务；
  所有运行入口复用检查，按 single/downstream/全图限定执行节点，版本连线不扩展执行范围。
  静态检查不发起生成，服务商鉴权、文件读取与网络错误仍由执行时校验。见 runPreflight.ts。
  顶部及视频编辑器提供视频版本对比，按版本连线组成系列，可切换左右版本、同步播放/进度、
  比较提示词和参数差异，并标记采用版本（NodeDTO.videoPreferred，同系列最多一个，新增版本不继承）。
  新视频产物保存传入生成器的提示词、所选参数与素材原名快照（NodeRunDTO.videoSnapshot），不含密钥和
  媒体字节；列表省略提示词全文、标记 snapshotTruncated，比较时按需读取，后续编辑不改写生成快照。
  历史产物缺少快照时明确显示当前配置；采用标记不会发起生成或删除其他产物。
  普通与视频任务编辑器均提供「输入来源 / 差异」，按连线顺序展示上游全文、附件原名/来源、
  角色资料，以及视频局部输入与上游合并原文的差异；恢复只清除当前视频覆盖值，不改写上游。
  长文本差异采用线性首尾比较，高亮首个至末个修改之间的范围，不用截断摘要替代全文。
  拖拽任务块时按卡片真实尺寸显示水平/垂直中心线或边缘辅助线，屏幕 6px 内轻微吸附；
  每轴保留最近的一条并延伸至同线任务，位移、连线与辅助线共用帧更新，松手才提交坐标。
  Esc、窗口失焦或切换工作流取消本次拖拽并清除辅助线；不改动其他任务。
  视频画布卡片取消内边框，媒体等比 cover 铺满并裁切溢出，图片块和详细预览继续完整显示。
  画布按工作流 ID 在 localStorage 保存世界坐标中心与缩放（`mojian-flow-viewport-v1:`）；
  进入/切换优先恢复上次视角，无记录时按全部任务边界居中；支持窗口变化、离页保存及手动「居中显示全部任务」。
  每种任务块的后端处理逻辑必须放在 `backend/internal/modules/workflow/internal/task/<类型>/`
  的独立目录内，当前包括 `input` / `output` / `work` / `universal` / `image` / `video`；
  每目录包含 `service.go` 与单元测试，`contract/` 只定义内部 DTO、执行契约和共用提示词协议。
  `task_execution.go` 负责路由/依赖适配，`task_inputs.go` 负责公共附件与引用解析；
  `runner.go` 只处理公共执行流程、状态、记忆池及持久化，不再堆放任务类型的执行分支。
  子包禁止反向导入 workflow 父包或直接依赖其他业务模块；新类型须同步登记路由并添加测试。
  旧 role/IO 组合按原优先级兼容，不改变已保存工作流。扩展说明见 `internal/task/README.md`。
  运行采用就绪队列、用户/服务商并发上限；前端增量轮询并按需读取完整输出。验证说明见
  `docs/workflow-performance.md`。对应前端页面
  `fronted/src/pages/storyboard-flow/`(分镜工作流)。
- `remote/` — 远程 Linux 服务器接入(SSH/SFTP):用户填写 IP/域名 + 用户名 + 密码或私钥连接
  自有服务器,浏览目录、在线读写文件、上传下载、服务器端复制/移动、全文搜索。会话在内存中
  管理(凭证只用于建立连接,不落库、不写日志),前端拿到 session id 后经 `X-Remote-Session`
  头携带;闲置 45 分钟自动回收。错误码 8xxxx。被 workbench 与 assets 两个页面复用
  (前端公共组件 `fronted/src/components/RemoteConnect/`:连接表单 + 目录选择器,连上后从根
  目录 `/` 逐层选定「工作根目录」,两个页面各选各的,选定结果按页面存 sessionStorage;页面里
  的相对路径都以该目录为起点,目录树预取有层数与目录数上限,防止选到 `/` 时全盘递归)。
- `asset/` — 素材资产管理(目录可嵌套、图片/音频/视频等文件、标签、多文件与保留层级的
  文件夹上传、Range 拉流预览)。持久化:配置 `DATABASE_URL` 时存 PostgreSQL(`assets` 表,
  内容 BYTEA),留空回落本地文件系统(`ASSET_DATA`)。错误码 7xxxx。对应前端页面
  `fronted/src/pages/assets/`(资产库,双来源:服务器 / 本地目录)。

- `user/` — 用户模块:手机号 / 邮箱注册(验证码)、密码 / 验证码登录、找回密码、
  手机号 + 密码 + 邀请码注册(`/api/users/register/invite`,无需短信验证码,成功自动登录)。
  邀请码注册默认关闭,管理员在「系统设置」经 `/api/admin/registration-settings` 开关及设置/更换
  邀请码;邀请码区分大小写、8–64 位字母数字/短横线/下划线,可重复使用,只存加盐哈希。
  公开 `/api/users/registration-options` 仅返回开关。配置存 `registration_settings` 表或
  `USER_DATA/users.json` 的 `registration` 字段,重启保留;原有验证码注册与登录不受影响。
  会话管理(HttpOnly Cookie,服务端只存令牌哈希,兼容 Bearer API 客户端)。验证码:邮箱通道配置 `SMTP_*` 后走真实
  邮件(标准库 SMTP,`internal/pkg/mailer`),手机号未接入短信服务商、以及未配 SMTP 时
  默认拒绝发送,仅显式设置 `ALLOW_DEV_CODE=true` 时走模拟模式(写日志 + 响应携带
  `devCode`);密码 PBKDF2-SHA256(标准库 `crypto/pbkdf2`)。
  鉴权中间件 `middleware.Auth` 解析令牌后经 `ctxutil.CurrentUser(ctx)` 提供当前用户,
  业务资源路由统一强制登录。首次无管理员时使用 `ADMIN_INIT_EMAIL` /
  `ADMIN_INIT_PASSWORD` 创建初始管理员,不再提供硬编码默认密码。持久化:配置
  `DATABASE_URL` 时存 PostgreSQL(`users` / `user_sessions` 表),留空回落 JSON 文件
  (`USER_DATA`)。错误码 2xxxx。对应前端页面 `fronted/src/pages/auth/`(星穹门户)
  与 admin 登录页。
- `admin/` — 管理后台聚合接口(统计与用户管理),错误码 10xxxx。
  管理后台“系统监控”通过管理员专用 `GET /api/admin/system-monitor` 展示 CPU 使用率与负载、物理内存/Swap、本地磁盘容量和后端进程 RSS/Go 堆/运行时长。`internal/pkg/hoststats` 直接读取 Linux procfs 与 Statfs，无 shell 命令；CPU 按采样差值计算，采集结果共享缓存 2 秒，指标不可用时返回 null 和 warnings。前端位于 `admin/src/pages/dashboard/system-monitor/`，默认每 5 秒刷新，可暂停/手动刷新，隐藏标签和卸载时停止自动请求，失败保留上次数据并标记。只读监控不操作服务、不清理磁盘。
- `preset/` — 锦囊:常用预设提示词与按作品分类的角色卡(名字、别名、描述、多形象引用资产库 asset id,
  每张形象带备注与主形象标记)。角色卡支持人物关系图:`character_relations` 表存两两关系
  (双向各自称谓,如 A→B「父亲」/ B→A「女儿」,同一对角色仅一条、id 小者在前),
  `characters.rel_x/rel_y` 持久化关系画布节点坐标(无限画布,坐标可为负,DELETE position 移出画布);
  人物/场景/道具媒体目录绑定资产库当前打开的本地根目录及任意子目录,资产库更换根目录后
  通过共享 IndexedDB 句柄与同/跨页签通知同步切换;媒体按分类目录归档并在角色引用保存成功后清理旧文件，
  上传、粘贴与整理保留文件名，不再根据角色名/形象备注自动改名；同名冲突保留防覆盖处理。
  复制媒体同时写入通用预览与携带文件名、原始 MIME/字节的富文本，角色卡、工作流输入及资产库
  粘贴优先恢复原文件，支持跨页/跨标签；外部应用如何命名由其自身决定。
  角色分类支持新建、重命名和删除(删除时角色与画布参考图移入未分类);画布另支持按角色分类隔离的
  独立参考图贴片(`preset_canvas_images` 表,增删与坐标接口 `/api/presets/canvas-images`)。
  接口 `/api/presets/relations`(增删改)与 `/api/presets/characters/{id}/position`。角色卡供工作流经 `{{角色:名字}}` 引用(workflow 定义
  CharacterReader 消费者接口,main.go 适配注入),运行时注入描述文本与关系摘要,主形象作为
  参考图随任务下发。持久化:配置 `DATABASE_URL` 时存 PostgreSQL(`prompt_presets` / `character_categories` /
  `characters` / `character_images` / `character_relations` 等表),留空回落 JSON 文件
  (`PRESET_DATA`)。错误码 12xxxx。对应前端页面 `fronted/src/pages/presets/`
  (锦囊,hash 路由 `#/presets`;角色卡页含「详情 / 关系图」子页签,名册角色可拖入关系画布)。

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
  错误码分段:0 成功;1xxxx 通用;2xxxx user;5xxxx workspace;6xxxx workflow;7xxxx asset;
  8xxxx remote;10xxxx admin;12xxxx preset;3xxxx/4xxxx/9xxxx/11xxxx 已废弃(原
  novel/drama/category/community,分段保留不复用);新模块续段并在 `errs` 包注释中登记。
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

### 媒体画布浮动编辑器

图片和视频块使用简洁媒体卡片，名称显示在块上方；单击在卡片下方展开浮动输入面板，随卡片位置和缩放定位，靠近边界自动避让。视频模型、画幅、分辨率、模式、时长与生成箭头位于底部；名称、连接点、记忆和附件设置默认折叠。图片保留当前图上传、历史切换和独立生图草稿，未接入模型时禁止生成。点击画布空白或 Esc 收起并提交草稿。定位逻辑为 `useMediaCanvasEditor.ts`，公共样式为 `mediaCanvasEditor.module.css`。

媒体浮动输入器默认按 680×208 紧凑布局展示，左上角「＋」收纳上传和资产库，右上仅保留展开入口；底部依次为模型、组合尺寸菜单（画幅 / 分辨率 / 单次 1 个）、模式、时长、@ 引用及生成箭头。历史、保存和高级设置收纳于底部「···」菜单；图片生图仍未接入。暗色画布为纯色背景，视频空卡按 236×132.75 展示。

媒体编辑器菜单按 Chrome 实测值独立实现：`FlowSelect` / `VideoParameterSelect` 的 `canvas` 变体分别提供图文模型列表和模式菜单；`VideoSizeOptions` 为比例/分辨率分段单选，`VideoDurationOptions` 为滑杆与数值框。均保留模型能力校验和默认值语义，样式对照见 `docs/jimeng-canvas-style-reference.md`。

视频任务新建或打开时，空模型优先绑定可用的平台 H3（不替换已有或失效引用），空参数补齐为全能参考、5 秒、16:9、768p。常用模式为全能参考与首尾帧；保留历史明确的文生视频配置。模式切换后为不兼容的空参数补默认值，已设定且兼容的值保持不变。随机种子留空表示随机，首尾图片需实际选择。默认配置逻辑位于 `videoDefaults.ts`。


工作流画布布局：画布在独立标签页满窗口显示，不展示全局导航；顶栏悬浮于画布上方，左侧 48px 创建工具栏包含现有六类任务。顶栏更多菜单集中名称、整理、检查、版本对比、记忆池与删除；保存、运行、日志历史保留快捷入口。右键菜单按参考画布采用 240px 主菜单、200px 新建节点子菜单、36px 行高、13px 字号、12px 圆角；子菜单支持方向键及边缘避让。点阵间距随缩放变化，搜索位于右上，缩放在左下，小地图在右下。未实现的音频生成、时间线等不添加虚假入口。

文本模型不再公开内置模拟：列表无 mock，新任务不默认选 mock；旧 mock、失效引用及缺密钥明确拒绝执行，不静默切换付费模型。mockProvider 仅保留内部测试用途。连接点增加固定悬浮热区，未连接的连接点图标随鼠标偏移，拖线起点使用当前偏移；离开、松开、Esc 或失焦复位，不修改任务坐标或接口定义。已连接的端口保持固定以维持现有连线锚点。

画布连接点统一为每个任务左右各一个，中性圆形，左右均可拖出或接入；拖拽起点为上游、终点为下游，自动绑定内部逻辑接口。旧命名接口和执行依赖保留，上下接口显示汇聚到对应左右侧；不再在任务编辑器展示输入/输出接口设置。连线以 fromSide/toSide 持久化视觉侧边，缺省按旧接口归侧；支持重复/自环/环路检查、撤销重做，右键连接点只断开该侧连线，连接点本身始终保留。左键点击连线会在点击处显示剪刀，点击剪刀删除该条连线；右键点击连线显示“删除连线”菜单。

## Seedance 管理员视频模型配置

视频模型新增 `seedance-video-tasks` 协议，驱动位于 `backend/internal/modules/workflow/internal/task/video/xuetianai_com/`。9 个 Seedance 型号由 admin「视频模型」多服务商配置 API 地址、Key、开放型号及素材公网地址；新建默认停用，显式启用后用户通过稳定 `managed:<ID>:<model>` 引用选择。Key 留空保留、只回显脱敏；保存只校验，不调用付费 API。用户自定义协议列表不包含 Seedance；现有 H3 保留。持久化迁移 0024 `platform_video_providers`，无数据库回落 WORKFLOW_DATA/platform-video-providers.json（0600 原子写入）。停用阻止新运行，保留历史。

能力 DTO 提供首帧/首尾帧/全能参考的时长、分辨率、比例和素材数量范围；2.5 首帧模式 adaptive，R 线编辑/续写未开放。素材签名链接由鉴权读取资产后签发，绑定用户/资产，一小时有效，进程重启失效，当前仅单实例；公网路由仅放行有效签名媒体并复查权限。后台可配置本项目 HTTPS 公网根地址，未配置时仅文生视频可用。请求幂等键每次生成唯一，提交不自动重试，4 秒轮询，30 分钟超时，直链下载入资产库；下载不携带 API Key。详见 docs/seedance-video-api.md。

画布空白右键菜单已移除“AI 生成任务”，改为“上传图片”；左侧工具栏及画布文件拖放共用图片上传逻辑。批量上传每张图片创建一个独立图片块，采用文件名与当前图片历史，连线沿用现有参考机制；单张最多 5MB，支持 PNG/JPEG/WebP/GIF，批量创建可一次撤销。上传时记录工作流与打开序号，切换工作流后不向其他画布插入结果，生成入口等待上传结束。

画布上传/拖放现创建纯图像引用块（`role=image`、`imageDisplayOnly=true`），由 `ImageReferenceContent.tsx` 独立呈现，与图片生成任务的编辑入口隔离。左键选中、双击保持选中，右键查看/复制副本/下载/撤销重做/删除；无提示词、模型参数、历史或编辑按钮。标记经前后端 DTO 持久化，沿用图片附件、几何和连线执行管线，不改变旧图片任务。

画布素材上传支持图片、视频、音频混合拖放及文件选择，每个文件按落点创建独立素材块；图片最多 5MB、视频 200MB、音频 15MB、单批 250MB。音视频使用 `role=input`、`mediaDisplayOnly=true`，只有媒体预览和连线，无输入/模型编辑；双击播放、右键下载/复制/删除。标记持久化，独立 media 任务服务无需模型即可提供素材说明；视频生成读取直接连线素材，H3 不支持音视频参考时拒绝而不静默忽略。

画布左右连接点按即梦实测使用固定屏幕 20px 圆形加号，距块边缘 22px，40×80px 外侧热区；悬停/选中/拖线时显示，离开缩小隐去，热区内轻微跟随鼠标并自动回位。已连接仍保持同样加号，拖线预览对齐浮动位置，缩放不改变控件屏幕尺寸；遵循减少动态效果设置。

视频任务浮层素材行由 `ComposerMediaStrip.tsx` 呈现，48px 缩略图、8px 间距，追加入口位于末尾；文件名及来源悬停展示。`composerMedia.ts` 汇聚本任务与直接连线的音视频素材，按资产 ID 去重、排除版本边，展开后按类型筛选；提示词在下方独立滚动（14px/24px），底部模型参数固定。

媒体连线只供参考：图像与纯音视频块不参与上游正文合并；仅有媒体上游时保留本任务可编辑输入，混合连线只合并文字上游。前端 `assembleAutomaticInput` / `hasTextUpstream` 与后端 `textUpstreamIDs` 保持一致，素材读取和依赖关系保留。画布模型菜单宽 280px、选项高 48px，模式菜单宽 144px、时长菜单宽 260px。

视频输入的 @ 素材选择使用 `VideoMentionMenu.tsx` + `useVideoMentionPosition.ts`：240px 光标锚定浮层挂载至 body，自动避让视口，素材单行名称与 28px 缩略图，来源通过悬停查看；方向键/回车/Esc 和鼠标悬停共享选中状态，不撑高编辑器。


## 管理后台邮件服务配置

管理员「系统设置 → 邮件服务」管理 SMTP 开关、地址、端口、发件邮箱、授权码与名称。
`mailsettings/` 模块通过 `/api/admin/mail-settings` 提供管理员专用读写接口；授权码不回显，留空保留，
更换服务器或发件邮箱须重新输入。保存后验证码发送器实时读取快照，无需重启；关闭后邮箱验证码不可发送。
配置原子写入 `USER_DATA/smtp-settings.json`（0600，仅服务端可读）；即使使用 PostgreSQL，
此部署级配置仍保存在该私有文件中，备份须包含该文件。未保存后台配置时读取根 `.env` 的 SMTP 默认配置。
465 端口使用隐式 TLS，其余端口要求 STARTTLS，拒绝降级明文。


## 个人邀请码归属

注册页仅提供手机与邮箱验证码注册；`inviteCode` 是普通注册请求中的选填参数，用于关联邀请人，
不替代验证码。每个账号以 ID 派生稳定的公开个人邀请码（MJ-...，非鉴权凭据），用户端侧栏可复制，
后台用户管理展示个人邀请码与邀请人 ID。新用户创建时原子保存 `invitedBy`，历史账号缺省无邀请人，
不通过现有通用邀请码推断或回填关系。旧 `/api/users/register/invite` 路由已移除，旧全局邀请码配置不再影响注册。
PostgreSQL 的 `0005c_add_user_referral` 在管理员初始化前执行；JSON 文件持久化兼容新增字段。


## 管理员与用户端会话隔离

后台登录/校验/退出使用 `/api/admin/login`、`/api/admin/me`、`/api/admin/logout`；
HttpOnly Cookie `qzt_admin_session` 仅用于 `/api/admin/`，用户端继续使用 `qzt_session`。
后台接口不回退读取用户端 Cookie，普通用户不能建立后台会话；登录、退出互不覆盖。
后台收到会话过期或管理员权限失效响应时返回登录页。首次升级后后台需要重新登录。


## GPT Image 图片任务（2026-09-17）
管理员在“图片模型”配置图片任务服务商 API 根地址、Key 和 `gpt-image-2`，新配置默认停用，启用后对用户可选；保存只做本地配置校验，不调用付费接口。配置在 PostgreSQL `platform_image_providers` 表（迁移 0025）或 `platform-image-providers.json`（0600）持久化，API 不回传明文 Key。
图片任务使用 `/api/v1/image-tasks` 提交（唯一幂等键、n=1），每 4 秒轮询，鉴权下载同一服务商任务文件，转存资产库后追加 `imageHistory` 并选为当前图。当前图片、提示词与参考资料独立；重新生成保留历史，不创建模拟产物。支持文生图、多图参考（应用最多 14 张，单张 20MB、总计 80MB），参考图采用 Base64，合并已连线图片并按资产 ID 去重。界面上传入口仍沿用单图 5MB 限制。
画布选择比例与 1K/2K/4K，最长边分别 1024/2048/4096，避免计费档位错配。当前未开放蒙版、多张同时生成与回调；使用轮询。运行任务状态写入工作流，旧客户端自动保存会保留服务器新生成历史。每工作流同时一个图片生成任务，沿用用户/服务商并发配额。服务重启后中断等待会明确提示核对上游记录，不自动重提付费任务；本地等待上限 30 分钟。图片编辑器关闭后后台轮询可继续更新当前画布；重新打开可读取任务状态。

图片任务输入面板自动展示直接连线的当前图片和本任务参考图，顺序为本任务参考图、连线顺序，按资产 ID 去重，版本连线不参与。图片与视频共用 useVideoComposer、VideoMentionMenu 和 refInput，点击缩略图或输入 @ 可插入带缩略图、原文件名的原子引用卡片；引用按节点/资产 ID 持久化，生成前解析为实际参考图序号，失效引用在收费请求前拦截。旧 @图片N 可在对应参考仍存在时转换；连线本身不自动改写提示词。直接连线的参考不复制为固定附件，切换上游当前图立即跟随，断线后自动移除。

## 用户余额与生成计费（2026-09-18）

- `internal/modules/wallet` 提供用户余额、管理员充值/调整、一次性兑换码与消费流水。管理员在「用户管理 → 余额 / 充值」操作，兑换码管理入口同页；用户在侧边栏「我的余额」兑换。
- 金额以每元 1,000,000 个整数单位保存；充值、核销、流水写入原子提交。文件模式使用 `USER_DATA/wallets.json`（0600）；数据库使用 `wallet_accounts`，用户 ID 0 行专门保存兑换码哈希注册表。PostgreSQL 事务通过 advisory lock 串行化钱包写操作，兑换码核销与入账在同一事务内完成。
- 兑换码完整值仅创建时返回，不落盘，后续仅显示尾号；每码一次核销，可设置有效期或停用。管理员请求带幂等 ID；用户兑换同一个已归属自己的码返回现有余额，不重复充值。
- 生产组装通过 `workflow.SetBilling` 注入钱包接口。图片和视频提交前要求可用余额大于 0；接口返回 `billing.status=settled` 与 `customer_cost` 后扣减，`failed/not_billed` 记录零消费。费用缺失、超时或重启中断保留「待核对」，由管理员对照服务商账单补录（无扣费填 0）。结算即使发生在下载失败前也保留，不重复扣款。
- 此接口提交前没有报价接口，因此不保证余额能覆盖已提交任务的最终费用，返回预估费用后占用相应余额；预估尚未返回时占用当前可用余额。待核对任务保留占用，防止无报价时并发透支。实际结算允许余额变负；余额不足阻止后续媒体生成，需充值补足。并行任务各自结算。文本接口未提供价格时仅显示实际 token，不自行换算人民币。
- 任务编辑器的原 `details` 更多菜单移除，生成按钮左侧使用 `TaskUsage` 展示实际/预估费用与真实 token。未知用量不填 0，视频 `result.token` 是下载签名，绝不能作为用量。旧任务没有消费记录，不追溯扣款。
- `internal/pkg/meter` 只传递服务商费用与用量，不依赖业务模块；钱包保存完整消费记录，任务运行状态保存展示快照。管理员人工结算后以钱包流水为准。


生成结果历史独立于最近十次运行日志保存：NodeDTO.resultHistory 由服务端写入，保存画布时忽略客户端覆盖；GenerationID 去重局部运行复用结果，InputSnapshot 保存文本任务执行输入，视频继续保存 VideoSnapshot。列表只返回提示词/输出摘要，完整内容经 RunOutputs 按需读取，日志过期后从节点结果存档回读。图片沿用 imageHistory，数量只统计 generated；视频版本连线的同系列结果汇总展示。旧历史仅恢复当前仍保存的记录，缺失提示词不以当前输入补齐。前端逻辑 nodeResults.ts / useNodeResults.ts，展示 NodeResultsPanel.tsx。


## 管理员配置的默认示例画布

- 后台“系统设置 → 示例画布”选择来源用户和已有画布，发布独立只读快照，支持停用。发布前需保存源画布；任务正文、指令、当前结果与引用素材向登录用户展示，历史运行日志和计费用量不发布。运行中的源画布不能发布。
- 用户首次使用画布时显示已发布示例，仅可拖动、缩放与查看任务详情，不能修改、运行或复制；需手动点击“新建画布”创建空白画布。后续进入恢复上次打开的个人画布，记录按账号保存在本浏览器，切换与新建成功后更新；旧版记录仅在匹配本人画布时迁移。记录失效时打开其他已有画布，无画布则提示新建，不自动创建或退回示例。未配置示例时不自动创建工作流；管理员查看用户内容保持独立记录，仍直接进入该用户原有画布。
- 示例定义和素材在发布时生成快照，源画布后续修改或删除不改变已发布内容；媒体仅允许访问已发布快照明确引用的资产，停用后关闭读取。素材总量最多 200MiB，HTML/SVG 等活跃文档不在站点来源内直接展示。
- API：管理员 GET/PUT `/api/admin/example-canvas`；登录用户 GET `/api/workflows/example` 及带发布版本的 `/api/workflows/example/assets/{assetID}`。不存在复制或运行示例接口。
- 持久化：PostgreSQL 迁移 `0029_workflow_example` 的单行 JSONB 快照（包含媒体字节）；未配置数据库时为 `WORKFLOW_DATA/example-canvas.json`，0600 原子写入。备份需包含该文件。前端入口逻辑 `useCanvasEntry.ts`，原编辑器位于 `components/StoryboardFlowEditor.tsx`。


## 输入框运行边界修复

文字任务输入框及卡片运行从当前节点开始，仅沿点击时已有的数据连线执行下游；未连接节点和版本虚线分支不执行。运行前不再自动创建文本结果块或连线。显式 single 模式严格只运行一个节点，不额外运行历史 autoOutputFor 节点；已有正常连线在 downstream 模式下仍生效。视频独立版本与顶部整张工作流运行入口保留。运行 API 拒绝非法 JSON、错误模式及缺少起点的局部运行请求，不能因解析失败降级为全图执行。

### 文本任务自动创建场景图片

- 普通/万能任务仅在本块正文或隐藏指令明确要求生成图片时启用图片计划；先去除 @ 引用名称，避免引用资料触发生成，仅写提示词或明确否定不会生图。
- 模型返回结构化图片计划（最多12个），保留 name 名称与完整提示词，显式画幅写入图片参数；格式无效明确失败，不以普通文本或猜测计划冒充成功。
- 后端保存图片块后用首个已启用可用图片模型自动提交，复用图片生成的计费、并发、资产和历史管道。只提交本次新建节点，不额外启动其他工作流分支；提交失败保留块并显示原因，不自动重复扣费重试。
- 前端在运行结束后刷新新节点并轮询图片状态；保存请求 deletedNodeIds 区分显式删除与过期自动保存，防止覆盖服务端刚创建的块。AI 助手弹窗的“创建任务块”仍仅创建，维持其确认清单流程。

- 运行前检查的“重新检查”重新请求当前工作流与模型目录，只合并图片生成状态和结果，保留本地正文、参数与连线；显示加载、完成或失败反馈。关闭、定位或切换画布后忽略旧响应。无图片任务区分待生成、生成中、失败与纯素材缺失，检查本身不发起生图。

- 画布平移阻止原生文字选择；usePointerDrag 在节点/连线/框选等拖拽期间临时禁用全页选字及原生拖动，鼠标松开、Esc、失焦、新拖拽或卸载时释放，非拖拽时输入框选字和复制保持正常。样式位于 pointerDrag.module.css。

- 从连接点拖出连线后，可在目标任务块的标题、正文或媒体区域松开建立连接，按落点靠近的左右侧吸附；命中具体连接点优先采用该侧。预览与落点共用 canvasDropTarget，保留重复、自连接、环路校验及撤销，空白处松开不连线。

- 图片、视频与普通/万能任务底部操作栏提供“格式化”，formatTaskInput 仅按句末标点换行，保护引用记号、网址和代码块，不拆小数与画幅；通过原输入草稿/保存管道更新本块，加载、只读或上传时不修改内容，不调用模型。

- 只读上游输出也可点击底栏“格式化”，useTaskFormatting 仅调整当前展示、不保存或改写上游。有效 JSON 按层级缩进，通过原始 token 重排空白保留大整数、重复键与转义字符串；普通文本仍按句换行，非法 JSON 保留原文。

- 文字结果直接编辑：输入/输出块及历史自动结果块显示可编辑正文，修改现有结果 ID 的 Output，自动保存后下游使用修改结果；原运行日志和生成参数保留。运行中禁止编辑，多窗口冲突拒绝覆盖。JSON 格式化保存为结果正文，不调用模型；发布示例保持只读。
