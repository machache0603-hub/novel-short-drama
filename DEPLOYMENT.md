# 部署指南

生产组合由 PostgreSQL、Go 后端和 Nginx 网关三个容器组成。用户端位于 `/`，管理后台位于 `/admin/`，API 位于 `/api/`，三者同源以避免 Cookie 与 CORS 额外风险。

## 首次启动

1. 复制并编辑根目录配置：`cp .env.example .env`。
2. 至少设置下列值：
   - `POSTGRES_PASSWORD`：数据库强密码。
   - `ADMIN_INIT_PASSWORD`：首个管理员的强密码，首次登录后立即更换。
   - `PUBLIC_ORIGIN`：外部 HTTPS 地址，例如 `https://writer.example.com`。
   - `SESSION_COOKIE_SECURE=true`。
3. 启动：`docker compose up -d --build`。
4. 检查：`docker compose ps`，再访问 `http://127.0.0.1:8088/healthz`与 `http://127.0.0.1:8088/api/health`。后者是就绪检查，会同时确认 PostgreSQL 可用；`/api/live` 仅检查后端进程存活。

默认只监听 `127.0.0.1:8088`，应在宿主机 Caddy/Nginx/云负载均衡器上终止 TLS，并将 `X-Forwarded-Proto: https` 传入。如果容器网关要直接暴露，显式设置 `HTTP_BIND=0.0.0.0`，但仍建议在前方配置 HTTPS。

## 数据、备份与恢复

- PostgreSQL 位于 `postgres-data` 命名卷，业务数据以它为主。
- `app-data` 保留文件回落目录和 SSH `known_hosts`。
- 备份示例：`docker compose exec -T db pg_dump -U qiongzhitang -Fc qiongzhitang > backup.dump`。
- 恢复前先停止写入，使用 `pg_restore`完成后再启动 backend。

## SSH 远程连接

容器内 `/data/known_hosts` 默认为空，所以远程连接会安全失败，不会跳过主机指纹。核对目标服务器指纹后，将记录写入该文件；不要在生产打开 `REMOTE_INSECURE_HOST_KEY`。

## 更新与回滚

更新前先备份数据库，然后执行 `docker compose build --pull` 和 `docker compose up -d`。后端会以单迁移事务自动应用未执行的 SQL。代码回滚不会自动回滚数据库；涉及破坏性 schema 变更时，必须先验证对应 `.down.sql` 和备份可恢复性。
