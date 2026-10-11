# Workflow application facade

`app` 目录直接承载工作流应用层实现与测试。这里的文件共享同一个私有 `service` 状态，
因此不再为了目录层级创建伪包；已经具备清晰边界的领域、HTTP、Provider、存储和执行基础设施
放在同级的独立目录中。
它负责 HTTP handler、运行计划、执行调度、数据迁移和服务门面，只通过 `domain` 中的 DTO/规则、
`providers` 中的 Provider，以及 `internal/task` 中的任务契约调用外部能力。

对外入口在上一级 `workflow/module.go`：根包只做稳定 API 转发，避免服务器和其他模块依赖应用层私有实现。
新增上游实现应放在 `internal/task/image/<主域名下划线>/` 或
`internal/task/video/<主域名下划线>/`，不要把厂商请求代码重新放回 `app`。
