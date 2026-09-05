# AGENTS.md

小说短剧平台。本文件与 `CLAUDE.md` 内容一致,修改任意一份时必须同步另一份。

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
| `PORT` | backend | HTTP 监听端口 | `8080` |
| `CORS_ORIGINS` | backend | 允许携带 Cookie 跨域访问 API 的来源白名单,逗号分隔,禁止 `*` | `http://localhost:5173,http://localhost:5174` |
| `SESSION_COOKIE_SECURE` | backend | 会话 Cookie 是否仅通过 HTTPS 传输;生产必须开启 | `false` |
| `ADMIN_INIT_EMAIL` | backend | 首次无管理员时创建初始管理员所用邮箱 | `admin@qiongzhitang.local` |
| `ADMIN_INIT_PASSWORD` | backend | 首次无管理员时创建初始管理员所用密码;已有管理员时忽略 | 空(首次启动必须配置) |
| `ALLOW_DEV_CODE` | backend | 是否允许验证码写日志并通过 `devCode` 返回;仅本地联调可开启 | `false` |
| `WORKSPACE_ROOT` | backend | workspace 模块的本地根目录(未配数据库时的存储;配了则作为一次性导入源) | `./workspace` |
| `WORKFLOW_DATA` | backend | workflow 模块的数据目录(未配数据库时的存储;配了则作为一次性导入源) | `./workflow-data` |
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
| `AI_PROVIDER_<名字>` | backend | 平台 AI 多服务商写法,每行一家:`接口地址\|密钥\|模型1,模型2`(密钥留空走模拟) | 无 |
| `AI_API_BASE` | backend | 平台 AI 单服务商写法:OpenAI 兼容接口地址 | `https://api.deepseek.com/v1` |
| `AI_API_KEY` | backend | 单服务商的 API Key;留空时其模型走内置模拟 | 空 |
| `AI_MODELS` | backend | 单服务商的模型 id 列表,逗号分隔(兼容旧的 `AI_MODEL`);用户自配置的模型存 `WORKFLOW_DATA/models.json` | `deepseek-chat` |
| `VIDEO_PROVIDER_<名字>` | backend | 平台视频生成服务商,每行一家:`协议\|接口地址\|密钥\|模型1,模型2`(协议为厂商 driver 标识,当前支持 `mock`;密钥留空走模拟);用户自配置的视频模型存 `WORKFLOW_DATA/video-models.json` | 无 |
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

- 页面目录名用小写 kebab-case(如 `novel-detail/`),组件文件用 PascalCase(如 `Banner.tsx`),
  hook 文件用 `useXxx.ts` 驼峰。
- 页面切换用全局左侧图标导航窄轨(`src/components/NavRail/`)+ 手写 hash 路由
  (`src/hooks/useHashRoute.ts`,如 `#/workbench`);新增页面时在这两处各加一项,
  不引入 react-router(页面多到需要嵌套路由时再评估)。
- 组件归属判断:只被一个页面用 → 放该页面的 `components/`;被多个页面用 → 提升到 `src/components/`。
- 请求不要在页面里直接写 `fetch`,统一走 `src/api/` 封装;`logic/` 里的 hook 调 `src/api/`,
  组件不直接碰网络层。

## 后端架构规范(backend/)

这是一个大型项目,后端按**高内聚模块 + 严格分层 + 接口隔离**组织。所有业务代码放在
`internal/` 下,天然禁止被外部仓库引用。

### 目录布局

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
- `workflow/` — 分镜工作流编排(DAG 定义、无环校验、按依赖拓扑的异步执行引擎、共享记忆池、
  运行日志与轮询);AI 接入为 Provider 接口(多服务商 `AI_PROVIDER_*`,Anthropic 地址自动走
  Claude 原生协议,其余走 OpenAI 兼容接口,Key 留空走内置模拟);指令与提示词均为任务节点级,
  任务之间只共享记忆池。节点类型经 `role` 分流:`image` 图片块(挂图片供下游在指令/提示词/
  输入里用 `@` 引用,记号 `{{图片:节点ID:名称}}`)、`video` 视频生成块(提示词 + 参考图 +
  参考音频附件 + 节点级生成参数(时长/宽高比/分辨率)→ 产物经 AssetWriter 消费者接口写回
  资产库「工作流产物」,`NodeRunDTO` 以 `outputAssetId`/`outputMime` 指向产物)。视频接入为
  多厂商抽象:`videoGenerator` 接口 + 按「协议」分流的 driver 注册表(`video.go` 的
  `videoDrivers`,当前仅内置 `mock` 模拟,产出占位动图;真实厂商 API 多为异步任务制,
  提交/轮询由 driver 内部封装,对 runner 保持同步语义),视频模型注册表(`video_models.go`)
  与文本模型对称:平台 `VIDEO_PROVIDER_*` + 用户自配置(`/api/workflows/video-models`,
  存 `user_video_models` 表或 `video-models.json`),节点以 `model` 字段存视频模型引用。
  持久化:配置 `DATABASE_URL` 时存 PostgreSQL(`workflows` /
  `workflow_templates` / `user_models` / `user_video_models` 四张表,首次启动自动从旧 JSON 文件导入),
  留空回落 JSON 文件(`WORKFLOW_DATA`)。对应前端页面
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
- `preset/` — 锦囊:常用预设提示词与按作品分类的角色卡(名字、别名、描述、多形象引用资产库 asset id,
  每张形象带备注与主形象标记)。角色卡支持人物关系图:`character_relations` 表存两两关系
  (双向各自称谓,如 A→B「父亲」/ B→A「女儿」,同一对角色仅一条、id 小者在前),
  `characters.rel_x/rel_y` 持久化关系画布节点坐标(无限画布,坐标可为负,DELETE position 移出画布);
  人物/场景/道具媒体目录绑定资产库当前打开的本地根目录及任意子目录,资产库更换根目录后
  通过共享 IndexedDB 句柄与同/跨页签通知同步切换;历史媒体按
  「角色名-形象名」整理并在角色引用保存成功后清理旧文件;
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
