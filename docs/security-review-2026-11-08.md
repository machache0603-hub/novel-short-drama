# 2026-11-08 安全修复复核说明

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
2. 未知 Token 账单保守占用余额，可能降低同用户文本并发；没有可靠输出上限与准确预报价时不估算。已提交结果不明的账单留给管理员核对；用户取消不意味着上游没有费用。`wallet.BeginText` 在创建账单的同一事务写入 `keepOnInterrupt`，重启不会把已经使用的平台费用当作中断媒体任务退还；新增重启两次的幂等回归。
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
