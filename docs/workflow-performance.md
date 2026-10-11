# 大工作流性能优化与验证

## 备份与迁移

优化前源码备份提交：`d03bc1f`。本次修改在该提交之后。

数据库迁移：`backend/migrations/0023_split_workflow_runs.up.sql`，
对应的 down 脚本会把运行历史和最近运行重新合并回旧 JSON。
本地升级前数据库备份存于 `.local-backups/20260905-workflow-performance/database.dump`，
该目录不进入 Git，备份包含业务数据，请妥善保管。

现有数据库升级/回滚演练在事务中完成并回滚：2 条历史成功迁移，
最近运行指针无缺失，回滚后的工作流 JSON 与升级前完全一致。
正式升级后原有 1 个工作流与 2 条历史保留。

## 实现范围

- 可视区域裁剪节点和连线，保留屏外选中/重命名节点；低倍率减少卡片内容。
- 节点卡片与连线独立记忆化，事件和回调 ref 稳定；图索引、视图派生显式缓存。
- 节点库、模板和日志虚拟滚动；关闭抽屉时卸载其内容。
- 拖动和缩放按帧合并，节点使用 transform，重绘仅遍历相邻连线。
- 指令/输入编辑器本地草稿，失焦、关闭、保存、运行时提交；保存队列串行化。
- 自动保存用对象引用判断修改，不周期性 JSON 序列化；保存请求体上限从 2 MiB 提升到 16 MiB。
- 运行增量接口携带版本、变更节点和追加日志；单请求链、隐藏暂停、取消旧响应。
- 轮询/详情仅含输出预览，打开任务、复制和导出时按需读取完整正文；历史列表只取摘要。
- PostgreSQL 历史独立存入 `workflow_runs`；文件回落使用独立运行文件、摘要索引和原子替换。
- 就绪队列调度；用户和服务商并发额度分别默认 8、4，可通过根 `.env` 调整。
- 持久化锁按用户和工作流隔离，不同工作流不再争用一把全局写锁。

新增接口均在现有鉴权之后：

- `GET /api/workflows/{id}?preview=1`
- `GET /api/workflows/{id}/runs/{runId}/updates?since=0&offset=0`
- `POST /api/workflows/{id}/runs/{runId}/outputs`，请求体 `{ "nodes": ["nodeId"] }`
- `GET /api/workflows/{id}/history?summary=1`
- `GET /api/workflows/{id}/history/{runId}`

旧完整查询接口仍兼容。增量游标只在成功应用响应后推进；相同游标可重复读取，
无效版本或日志偏移要求客户端重置。完整输出缓存只属于当前运行，切换运行后释放。

## 验证

前端：`npm run test:workflow`、`npm run lint`、`npm run build`。
管理端：`npm run lint`、`npm run build`。
后端：`go vet ./...`、`go test ./...`、`go build ./...`、
`go test -race ./internal/modules/workflow`。

显式数据库集成测试：在 backend 下运行
`go test -tags integration ./internal/modules/workflow -run TestPostgresSplitArchive -count=1`。
需要根 `.env` 的数据库已迁移；只创建并清理测试自己的工作流。

本次可复现的验证结果：

- 1000 节点 SSR 测试视口挂载 43 张卡片，包含一个屏外选中节点。
- 1000 节点单元测试，未变化增量 DTO 为 115 字节，不重复传输正文。
- HTTP 联调保存定义 4,024,525 字节，1000 个 IO 节点完成；未变化响应含统一包装共 156 字节。
- 该运行的历史列表摘要为 133 字节；指定节点正文与输入逐字一致。
- 文件历史迁移、十条保留窗口、跨用户隔离、增量重试、取消与并发额度均有回归测试。

以上是逻辑、SSR、接口和数据库测试，不是浏览器帧率测量。
当前没有可用的交互浏览器会话，实际设备的拖拽帧率与视觉效果仍需人工验收。
构建保留已有的 `::highlight` CSS 压缩器提示，与工作流优化无关。
