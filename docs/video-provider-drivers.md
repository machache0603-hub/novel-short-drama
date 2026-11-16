# 视频上游驱动

项目目前把两套文档中的接口当作两个独立协议处理。它们不是同一个 API：

| 协议 | 驱动目录 | 入口 | 模型 |
| --- | --- | --- | --- |
| `seedance-video-tasks` | `backend/internal/modules/workflow/internal/task/video/xuetianai_com/` | `/api/v3/contents/generations/tasks`（兼容旧 `/api/v1`） | `seedance-2.0-guanfang`、`seedance-2.5-guanfang` |
| `unified-video-tasks` | `backend/internal/modules/workflow/internal/task/video/nocannobb_com/` | `https://nocannobb.com/api/v1/video-tasks` | Seedance K/C/Z、Grok、MiniMax H3、HappyHorse、Wan 3.0 共 13 个型号 |

两个目录各自负责请求体、提交、轮询、下载、错误处理和参数校验；公共调度层只依赖
`internal/task/video/Generator` 接口。管理员在「服务商与价格 → 视频服务商」选择接入协议后，
页面只展示该协议的模型。保存后再到「模型分组」绑定模型、配置优先级和故障阈值。

以后移除某个上游时，删除对应驱动目录，并在
`internal/task/video/generator.go`、`workflow/video_provider_admin.go`、
`workflow/model_routes_admin.go` 和管理端协议映射中移除注册项即可；不会影响另一个驱动。

## v3 提交响应与状态查询

`seedance-video-tasks` 的 `/api/v3/contents/generations/tasks` 兼容接口允许成功提交只返回 `id`。取得有效 ID 且响应没有错误后，继续查询同一任务；提交阶段不强制要求 `status`，也不伪造上游排队状态或重复提交。`/api/v1/video-tasks` 仍按其契约要求提交响应带状态。

查询阶段必须返回状态；缺失状态、未知状态或任务 ID 不匹配会明确报错。`id` 与 `task_id` 同时存在时必须一致，取消任务按终态处理。错误提示仅显示受限格式的状态名称，避免把密钥、签名下载地址或任意上游响应写入日志。

若旧版本在提交后立即报“返回未知状态”，先用错误中的任务 ID 查询上游；任务可能已被受理并最终生成成功，不应直接再次提交。确认成功后应及时保存成片。本地失败记录与上游最终状态需要分别核对，不因查询结果自动补扣款或改写历史。

提交仅返回 ID 的格式参考[火山创建视频任务文档](https://docs.volcengine.com/docs/ark/create-video-generation-task-api?lang=zh)；hub 的原生接口参考[官方视频 API 文档](https://hub.nocannobb.com/docs/tian/video-api)。
