# Workflow providers

这里存放跨任务类型的服务商抽象：

- `ai/`：文本/视觉模型 Provider、OpenAI 兼容与 Anthropic 协议实现。
- `models/`：平台与用户模型注册表、密钥校验和模型引用解析。
- `image/`：图片模型发现、上游公开计费表解析和协议能力查询。
- `pricing/`：本站按次/按 Token 价格结构与校验。
- `routes/`：模型路由组注册表、优先级和熔断状态。

具体图片/视频上游协议属于 `internal/task/image` 或 `internal/task/video` 的独立驱动目录。
