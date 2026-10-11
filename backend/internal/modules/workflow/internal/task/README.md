# 任务块实现

每种任务块使用一个独立 Go 包，实际执行代码和单元测试放在同一目录。
此目录位于 workflow 的 `internal` 边界内，不作为其他业务模块的公共 API。

```text
task/
├── input/       # 输入块：统一输入正文直通
├── output/      # 输出块：上游汇聚输入直通
├── work/        # 普通任务：用统一输入调用文本/视觉模型
├── universal/   # 万能任务：处理直接输入或上游输入，调用模型并输出
├── image/       # 图片块：生成挂载图片清单，供下游 @ 引用
├── video/       # 视频块：提示词、参考图/音频、生成参数、驱动及产物入库
│   └── minimax_h3/ # AutoDL H3：参数校验、异步生成、轮询、视频下载及测试
└── contract/    # 内部执行契约、请求/结果 DTO 与共用提示词协议
```

各任务包的 `service.go` 提供 `New(...)`，返回统一 `Service`：

- `Metadata(ctx, req)`：声明附件处理能力并生成开始执行日志。
- `Execute(ctx, req)`：执行本任务，返回结果、token、媒体资产引用与附加日志。

工作流父目录中的职责：

- `task_execution.go`：选择任务实现、构造请求和适配共用 AI 模型。
- `task_inputs.go`：附件读取、大小/数量限制、图片与角色引用解析。
- `runner.go`：运行状态、上游输入汇聚、记忆池与历史持久化；不再包含按任务类型执行的分支。
- `scheduler.go`：DAG 调度、依赖去重、并发限额与续跑。
- `video_adapter.go`：视频模型注册表到内部视频驱动的类型适配，不实现视频生成。

## 兼容约定

接口与数据库结构不变；自定义连接点只影响连线，不影响任务类型路由。
保持旧行为：图片/视频角色优先；其余任务仍先按 `IO` 标志判断直通。
没有 `role` 的旧任务回落到输入/输出或普通任务实现，不修改已有定义。
连线输入原文透传、图片/角色引用、多接口上游去重、记忆池和续跑继续由公共流程处理。
普通/万能任务有文字上游时，默认按连线顺序合并直接上游输出与本块 `Input`；正文含 `{{任务:节点ID:标题}}` 时只注入所选直接上游，避免重复合并。输入/输出直通任务仍只传递直接上游原文。本任务 `Instructions` 作为隐藏任务上下文（运行时初始化上下文）传给模型，不能混入连线 `Input`。
起始任务优先使用 `Input`，仅在旧数据缺少 `Input` 时回落 `Instr`。runner 将 `Instructions`、`Prompt` 与 `Input` 分开传入；本任务附件/角色资料放入 `ReferenceText`，不混入连线 `Input`。

## 新增任务类型

1. 新建一个目录，添加 `service.go` 和 `service_test.go`。
2. 在消费方定义所需的小接口，通过构造函数注入模型或资产能力。
3. 在 `task_execution.go` 的 `taskFor` 中登记路由及依赖组装；需要新限额类别时同步调度层。
4. 按需扩展内部 DTO。禁止反向导入 workflow 父包，或直接导入 asset/user 等业务模块。
5. 执行 `go vet ./...`、`go test ./...`、`go build ./...`；任务与执行器回归使用 `go test -race ./internal/modules/workflow/...`。

## 视频驱动

厂商实现放在 `video/<厂商或模型>/`，由 `video/generator.go` 注册协议工厂。
通过 `contract.VideoRequestDTO` 与 `contract.VideoMediaDTO` 传递请求及产物；
驱动不反向导入 `video` 或 `workflow`，不直接写资产库。资产写入仍由视频任务统一负责。
AutoDL H3 的配置、参数与验证范围见仓库根目录 `docs/autodl-minimax-h3.md`。
