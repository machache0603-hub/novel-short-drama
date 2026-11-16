# 图片上游驱动

图片生成目前由两个独立协议驱动：

| 协议 | 驱动目录 | 接口 | 模型 |
| --- | --- | --- | --- |
| `image-tasks` | `backend/internal/modules/workflow/internal/task/image/image_tasks/` | 异步 `POST /api/v1/image-tasks`，提交后轮询 | `gpt-image-2`、`b/gpt-image-2` |
| `xuetianai` | `backend/internal/modules/workflow/internal/task/image/xuetianai_com/` | OpenAI 兼容 `/v1/images/generations`、`/v1/images/edits` | `gpt-image-2` |

两个驱动分别拥有请求体、参考图编码、超时、轮询/同步响应、下载和计费处理。公共工作流层只使用
`internal/task/contract` 中的图片 DTO，不依赖任一上游的 HTTP 格式。管理员在“服务商与价格 → 图片服务商”
选择协议后填写 URL、Key 和型号，再到“模型分组”绑定模型。

以后删除或替换某个图片上游时，移除对应目录，并在
`internal/task/image/protocol.go` 的协议注册处删除工厂即可，不会影响另一个驱动。
