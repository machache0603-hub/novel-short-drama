# 环境配置变量表

全部配置集中在仓库根目录唯一的 `.env`（模板 `.env.example`）。规则见 AGENTS.md「环境配置(.env)」。新增变量时同步更新 `.env.example` 与本表。

| 变量 | 使用方 | 用途 | 默认值 |
|------|--------|------|--------|
| `BROWSER_HOST_SOCKET` | backend | 云端浏览器 Unix socket；留空禁用托管，电脑扩展保持可用 | 空 |
| `BROWSER_HOST_ORIGIN` | backend / browser host | 网站 HTTPS 来源，管理 WebSocket 严格同源 | 空 |
| `BROWSER_HOST_DATA` | browser host | 私密浏览器配置与登录状态目录 | `./browser-host-data` |
| `BIND_HOST` | backend | HTTP 监听地址；生产宿主机反向代理部署设为 `127.0.0.1` | 空（所有网卡） |
| `ADMIN_ORIGIN` | backend / docker-compose | 独立后台 HTTPS 来源（例如 https://admin.aivideo.qiongzt.com），启用 Secure Cookie 后必填且不能与用户站同主机 | 空（仅本地开发） |
| `TRUSTED_PROXY_CIDRS` | backend | 允许提供 X-Real-IP 的额外代理 CIDR，逗号分隔，禁止全网；Docker 模板固定为网关 IP | 空（默认仅信任回环） |
| `PORT` | backend | HTTP 监听端口 | `8080` |
| `CORS_ORIGINS` | backend | 允许携带 Cookie 跨域访问 API 的来源白名单,逗号分隔,禁止 `*` | `http://localhost:5173,http://localhost:5174` |
| `SESSION_COOKIE_SECURE` | backend | 会话 Cookie 是否仅通过 HTTPS 传输;生产必须开启 | `false` |
| `ADMIN_INIT_EMAIL` | backend | 首次无管理员时创建初始管理员所用邮箱 | `admin@qiongzhitang.local` |
| `ADMIN_INIT_PASSWORD` | backend | 首次无管理员时创建初始管理员所用密码;已有管理员时忽略 | 空(首次启动必须配置) |
| `ALLOW_DEV_CODE` | backend | 是否允许验证码写日志并通过 `devCode` 返回;仅本地联调可开启 | `false` |
| `WORKFLOW_DATA` | backend | workflow 模块的数据目录(未配数据库时的存储;配了则作为一次性导入源) | `./workflow-data` |
| `WORKFLOW_USER_CONCURRENCY` | backend | 单用户跨工作流节点并发初始值,范围 1–64；后台保存后优先采用持久化设置 | `8` |
| `WORKFLOW_PROVIDER_CONCURRENCY` | backend | 同一服务商来源跨模型并发初始值,范围 1–64；后台保存后优先采用持久化设置 | `4` |
| `ASSET_DATA` | backend | asset 模块的文件系统回落目录(未配数据库时的存储) | `./asset-data` |
| `ASSET_STORAGE` | backend | 资产正文存储：local 为原文件/数据库，oss 为同地域私有 OSS；启用后后台迁移旧正文 | `local` |
| `OSS_BUCKET` | backend | OSS Bucket 名称，不能填 Endpoint | 空 |
| `OSS_REGION` | backend | Bucket 地域 ID，例如 cn-hangzhou | 空 |
| `OSS_ENDPOINT` | backend | 与地域一致的 HTTPS 内网 Endpoint，禁止公网回落 | 空 |
| `OSS_PREFIX` | backend | 本应用对象前缀，须与 RAM 策略及现有资产索引一致 | `aivideo` |
| `OSS_ACCESS_KEY_ID` / `OSS_ACCESS_KEY_SECRET` | backend | RAM 用户访问凭证，仅后端使用，不记录到日志 | 空 |
| `OSS_SESSION_TOKEN` | backend | 可选 STS Token；普通 AccessKey 留空，不自动续签 | 空 |
| `USER_DATA` | backend | user 模块的文件系统回落目录(未配数据库时的存储) | `./user-data` |
| `PRESET_DATA` | backend | preset 模块(锦囊)的文件系统回落目录 | `./preset-data` |
| `SMTP_HOST` | backend | 邮件发信 SMTP 服务器(邮箱验证码;留空走模拟) | 空 |
| `SMTP_PORT` | backend | SMTP 端口,465 走隐式 TLS,其余走 STARTTLS | `465` |
| `SMTP_USER` | backend | 发件邮箱账号 | 空 |
| `SMTP_PASS` | backend | SMTP 授权码(不是邮箱登录密码) | 空 |
| `SMTP_FROM` | backend | 发件人显示名 | `漫剧造梦场` |
| `REMOTE_KNOWN_HOSTS` | backend | SSH 主机指纹文件路径;生产远程连接必须配置 | 空 |
| `REMOTE_ALLOW_PRIVATE` | backend | 是否允许远程连接内网/环回/链路本地地址 | `false` |
| `REMOTE_INSECURE_HOST_KEY` | backend | 是否跳过 SSH 主机指纹校验;仅本地联调可开启 | `false` |
| `AI_PROVIDER_<名字>` | backend | 平台 AI 多服务商写法,每行一家:`接口地址\|密钥\|模型1,模型2`(密钥留空拒绝执行) | 无 |
| `AI_API_BASE` | backend | 平台 AI 单服务商写法:OpenAI 兼容接口地址 | `https://api.deepseek.com/v1` |
| `AI_API_KEY` | backend | 单服务商的 API Key;留空时拒绝执行 | 空 |
| `AI_MAX_OUTPUT_TOKENS` | backend | 平台 OpenAI 兼容文本请求默认最大输出 Token，范围 1–65536，可在模型价格按服务商/型号覆盖；与封顶报价使用同一值，原生 Anthropic 未覆盖时为 16000；不是售价 | `8192` |
| `AI_MODELS` | backend | 单服务商的模型 id 列表,逗号分隔(兼容旧的 `AI_MODEL`);用户自配置的模型存 `WORKFLOW_DATA/models.json` | `deepseek-chat` |
| `VIDEO_PROVIDER_<名字>` | backend | 平台视频生成服务商,每行一家:`协议\|接口地址\|密钥\|模型1,模型2`(支持 `autodl-minimax-h3`;缺密钥时拒绝生成，`mock` 不再对用户开放);用户自配置的视频模型存 `WORKFLOW_DATA/video-models.json` | 无 |
| `VIDEO_DNS_OVER_HTTPS` | backend | 视频 API/轮询/下载的 DNS JSON HTTPS 解析端点;代理 Fake-IP 环境可用 `https://1.1.1.1/dns-query`，必须使用公网 IP 且保留 TLS/公网校验;只发送待解析域名，不发送 Token 或提示词 | 空(系统 DNS) |
| `DATABASE_URL` | backend | PostgreSQL 连接串;配置后 workflow/asset 数据存数据库（OSS 原件仍存对象存储）,留空各模块回落文件持久化 | 空(回落文件持久化) |
| `VITE_DEV_PORT` | fronted | 用户端开发服务器端口 | `5173` |
| `VITE_ADMIN_DEV_PORT` | admin | 管理后台开发服务器端口 | `5174` |
| `VITE_API_PROXY_TARGET` | fronted / admin | 开发代理:`/api` 转发目标 | `http://localhost:8080` |
| `PUBLIC_ORIGIN` | backend / docker-compose | 用户站外部来源及只读代看跳转来源，生产为 HTTPS 且与后台不同主机 | `http://localhost:5173`（部署必填） |
| `HTTP_BIND` / `HTTP_PORT` | docker-compose | 宿主机网关监听地址与端口 | `127.0.0.1` / `8088` |
| `POSTGRES_USER` / `POSTGRES_DB` / `POSTGRES_PASSWORD` | docker-compose | 生产 PostgreSQL 账号、库名与密码 | 密码必填 |
