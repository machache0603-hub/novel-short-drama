# Go Backend

启动服务：

```bash
go run .
```

默认监听 `http://localhost:8080`，可以通过 `PORT` 环境变量修改端口。

健康检查：

```text
GET /api/health
```

`/api/health` 为就绪检查（配置 PostgreSQL 时会执行 Ping）；`GET /api/live` 为单纯的进程存活检查。
