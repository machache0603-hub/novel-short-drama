# 视频上游驱动

项目目前把两套文档中的接口当作两个独立协议处理。它们不是同一个 API：

| 协议 | 驱动目录 | 入口 | 模型 |
| --- | --- | --- | --- |
| `seedance-video-tasks` | `backend/internal/modules/workflow/internal/task/video/xuetianai_com/` | `/api/v3/contents/generations/tasks`（兼容旧 `/api/v1`） | `seedance-2.0-guanfang`、`seedance-2.5-guanfang` |
| `unified-video-tasks` | `backend/internal/modules/workflow/internal/task/video/nocannobb_com/` | `https://nocannobb.com/api/v1/video-tasks` | Seedance K/C/Z、Grok、MiniMax H3、HappyHorse、Wan 3.0 共 13 个型号 |

两个目录各自负责请求体、提交、轮询、下载、错误处理和参数校验；公共调度层只依赖
`internal/task/video/Generator` 接口。管理员在「账号设置 → 视频服务商」选择接入协议后，
页面只展示该协议的模型。保存后再到「管理分组」绑定模型、配置优先级和故障阈值。

以后移除某个上游时，删除对应驱动目录，并在
`internal/task/video/generator.go`、`workflow/video_provider_admin.go`、
`workflow/model_routes_admin.go` 和管理端协议映射中移除注册项即可；不会影响另一个驱动。
