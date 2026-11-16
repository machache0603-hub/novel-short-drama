# Seedance 统一视频 API · v1

此接口供外部程序调用本站已发布的 Seedance 模型。调用方只使用本站的公开模型 ID、参数和素材格式，不需要上游 Key，也不需要区分易红、喵呜、雪天或统一视频任务协议。

生产根地址：`https://aivideo.qiongzt.com`。本地或其他部署使用该实例自己的根地址。机器可读规范：`GET /v1/openapi.json`（无需登录，可导入支持 OpenAPI 3 的工具）。

## 用户创建 API 密钥

登录用户端后，打开左侧「开放 API」（`#/api-access`）。填写密钥名称，创建并复制自己的 Key；账号归属由登录会话确定，用户不能指定他人账号。完整 Key 仅创建时显示一次，关闭后无法再次查看，服务器只保存哈希。每个账号最多保留 20 个有效 Key，遗失或不再使用时在列表中撤销后重建。撤销不取消已受理任务，可使用同账号的其他有效 Key 查询和下载。

该页面同时提供可用公开模型、统一接入步骤、curl 示例、素材说明及完整文档入口。创建和撤销 Key 不产生生成费用；外部调用使用该账号已有余额、本站价格和素材权限。

自助管理接口位于 `/api/video-api/keys`（GET 列表、POST `{name}` 创建）、`/api/video-api/keys/{id}`（DELETE 撤销）及 `/api/video-api/models`（GET 公开模型）。这些网页接口使用登录会话和标准 `code/data` 响应，不接受生成用 API Key 来管理密钥，也不向管理员只读代看窗口开放。

## 管理员发布模型

1. 在“服务商与价格 → 视频服务商”配置上游地址、Key、模型和本站售价；需要参考素材的 URL 型上游还应配置本站公网素材地址。
2. 在“模型分组”启用相应的 Seedance 模型路由组。
3. 进入“开放 API”，点击同步可用分组，或手动创建映射。公开模型 ID 发布后不能改名；可编辑名称、启停和目标路由组。例如将 `seedance-fast` 从 A 路由改为 B 路由，用户仍传 `seedance-fast`。
4. 用户可在自己的“开放 API”页面创建 Key；管理员同页仍可为指定用户创建或撤销 Key。每用户 20 个有效 Key 的新建限制共用，已有超出上限的历史 Key 不自动撤销。

同步只补充尚未映射的已发布 Seedance 路由，不覆盖已有公开 ID、人工映射或停用状态。尚未配置、停用、缺少本站价格的模型不会对外可调用。没有通用的“所有 Seedance 都支持所有参数”：更换路由时，应选择能力兼容的模型，保留调用者正在使用的时长、分辨率和素材能力。已受理任务使用受理时的路由和价格快照，不被后续映射修改影响。

在映射表点击「查看上游与价格」，或编辑映射时展开上游信息，可查看对应路由的服务商、精确提交型号、优先级、停用／熔断状态，以及独立显示的本站售价和实时上游参考价。报价来自本次公开数据或明确价格接口，注明币种、分组、来源与获取时间；无法确认时显示无法获取，不用历史价格补值。该信息只对管理员开放，不改变调用方公开模型 ID，也不泄漏上游 Key。某次请求实际使用的渠道见「使用记录」。

API Key 使用绑定用户的余额和素材权限，可以独立撤销；停用用户后该账户的 Key 不能继续调用。撤销 Key 阻止新的访问，已受理任务继续完成。密钥保存在调用方服务端，不应放进网页、分享链接或公开仓库。

## 通用约定

- 鉴权：`Authorization: Bearer <本站 API Key>`。
- JSON 使用 UTF-8。响应直接返回对象，不包含网页 API 的 `code/data` 包装。
- 新任务必须带 `Idempotency-Key`，建议 UUID。网络重试保持同一键、同一请求体；同一账户重试返回原任务，换请求体返回 `409 idempotency_conflict`。不同新任务使用新键。
- 一律使用本站返回的 `id` 查询任务。不要把上游任务号填入本站查询路径。
- 每 5 秒查询一次即可。生成较慢时持续查询原任务，不要因等待时间长而创建新任务。
- 模型支持范围通过 `GET /v1/models` 获取。未知字段、不支持的参数或素材会拒绝，不会静默丢弃。

## 接口

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/v1/models` | 可调用模型及能力 |
| POST | `/v1/uploads` | 上传本地素材 |
| POST | `/v1/videos` | 提交异步生成任务 |
| GET | `/v1/videos/{id}` | 查询任务 |
| GET | `/v1/videos/{id}/content` | 下载本站保存的成片，支持 Range |
| GET | `/v1/openapi.json` | OpenAPI 接口规范 |

## 统一请求

```json
{
  "model": "seedance-fast",
  "prompt": "图中的人物在海边慢慢转身，镜头缓慢推近",
  "duration": 5,
  "resolution": "720p",
  "aspect_ratio": "16:9",
  "media": [
    {"type": "reference_image", "file_id": "as_上传接口返回的ID"}
  ]
}
```

这里的 `seedance-fast` 是示例公开 ID，实际使用 `/v1/models` 返回的值。

| 字段 | 规则 |
| --- | --- |
| `model` | 必填，本站公开 ID，大小写保持一致 |
| `prompt` | 必填，非空，最多 30000 个 Unicode 字符；还需符合该模型 `prompt_max` |
| `duration` | 整数秒；省略或 0 使用该模型默认值，具体区间/档位以模型能力为准 |
| `resolution` | 如 `480p`、`720p`；以模型能力返回值为准 |
| `aspect_ratio` | 如 `16:9`、`9:16`；以模型能力返回值为准 |
| `mode` | 可省略，按素材自动选择；显式支持 `text`、`omni`、`first`、`frames` |
| `media` | 统一素材数组，见下文 |
| `generate_audio` | 可选布尔值，仅支持声音开关的模型可传 |
| `camera_movement` | 可选，仅模型能力明确支持的运镜取值可传 |

`mode` 自动推断：无素材为 `text`，普通参考素材为 `omni`，单首帧为 `first`，首尾帧为 `frames`。本版本不开放整段编辑、续写、回调或任意上游参数透传，避免将厂商字段变成客户端依赖。

模型 `capabilities.modes` 给出支持的模式、时长范围和离散档位、分辨率、画幅、提示词上限及媒体数量。一个模式若有多条能力组合，请选择其中一条完整组合，不要拼接不同组合的上限。

## 统一素材

每项必须包含 `type`，以及 `url` 或 `file_id` 中的一个：

| `type` | 含义 |
| --- | --- |
| `reference_image` | 参考图片 |
| `reference_video` | 参考视频 |
| `reference_audio` | 参考音频 |
| `first_frame` | 首帧图，最多 1 张 |
| `last_frame` | 尾帧图，最多 1 张，须同时提供首帧 |

```json
{
  "media": [
    {"type": "reference_image", "url": "https://your-files.example/ref.png"},
    {"type": "reference_video", "file_id": "as_视频文件ID"},
    {"type": "reference_audio", "file_id": "as_音频文件ID"}
  ]
}
```

仅在所选模型同时支持这些类型时才可这样混合。首尾帧不能与 `reference_*` 混用。统一入口最高接受参考图 30 张、参考视频 10 段、参考音频 10 段，具体模型限制通常更低。

- `url` 必须为无需登录的公网 HTTPS 文件直链；拒绝私网、本机地址及重定向到私网的链接。本站读取素材时不会向素材地址转发 API Key。
- 本地文件通过 `POST /v1/uploads` 上传，multipart 字段名为 `file`。返回的 `id` 填入 `file_id`。文件属于 Key 绑定用户，其他用户不能引用。
- 通用格式为 PNG/JPEG/WebP 图片、MP4/MOV 视频、MP3/WAV 音频。上传和生成均限制图片最多 5 MiB、音频 15 MiB、视频 100 MiB；生成时每次素材总计最多 250 MiB。
- 文件还需符合具体模型的像素、时长、数量与组合要求；素材过期、删除或无法读取时会失败，不自动忽略该素材。
- 本站负责转换成各上游的 `image_urls`、`images`、`video`、`audio`、`media`、首尾帧字段或上传接口，调用方保持上述统一格式。

## 任务响应与下载

提交成功返回 HTTP 202：

```json
{
  "id": "video_0123456789abcdef",
  "object": "video",
  "model": "seedance-fast",
  "status": "queued",
  "created_at": 1790000000
}
```

| 状态 | 处理 |
| --- | --- |
| `queued` | 已受理、等待执行名额，继续查询 |
| `in_progress` | 正在处理素材或生成，继续查询 |
| `completed` | 成片已保存，使用 `content_url` 或 `/content` 下载 |
| `failed` | 查看 `error.code` 和 `error.message`，必要时联系管理员查看使用记录 |
| `interrupted` | 本站等待中断或已受理的上游结果待核对；保存原 ID 联系管理员，不要自动重提 |

生成完成后，本站先下载并保存到绑定用户的“工作流产物”资产，再对外返回完成状态。下载仍需本站 Key，同一用户可用其其他有效 Key 查询和下载。与上游临时直链不同，本站下载路径不会泄漏上游地址或凭据；删除本站资产后文件将不可下载。

## Python 调用示例

需安装 `requests`。将本站 Key 放在调用机器的 `VIDEO_API_KEY` 环境变量中；`VIDEO_MODEL` 填后台公开 ID。

```python
import os
import time
import uuid
import requests

base = os.environ.get("VIDEO_API_BASE", "https://aivideo.qiongzt.com").rstrip("/")
headers = {"Authorization": "Bearer " + os.environ["VIDEO_API_KEY"]}
model = os.environ["VIDEO_MODEL"]

# 查看支持的模型和参数，不产生生成费用。
r = requests.get(base + "/v1/models", headers=headers, timeout=30)
r.raise_for_status()
print(r.json())

# 可选：上传一张参考图。文生视频时删除这段及 body 中的 media。
with open("reference.png", "rb") as file:
    r = requests.post(base + "/v1/uploads", headers=headers,
                      files={"file": ("reference.png", file, "image/png")}, timeout=300)
r.raise_for_status()
file_id = r.json()["id"]

body = {
    "model": model, "prompt": "图中的人物在海边慢慢转身，镜头缓慢推近",
    "duration": 5, "resolution": "720p", "aspect_ratio": "16:9",
    "media": [{"type": "reference_image", "file_id": file_id}],
}
# 将幂等键与请求保存在你的业务订单中；超时重试必须复用，不能重新生成 UUID。
idem = str(uuid.uuid4())
r = requests.post(base + "/v1/videos",
                  headers={**headers, "Idempotency-Key": idem}, json=body, timeout=120)
r.raise_for_status()
task_id = r.json()["id"]
print("本站任务 ID:", task_id)

deadline = time.monotonic() + 95 * 60
while time.monotonic() < deadline:
    time.sleep(5)
    r = requests.get(f"{base}/v1/videos/{task_id}", headers=headers, timeout=30)
    if r.status_code == 429 or r.status_code >= 500:
        continue  # 查询临时失败，继续查询同一 ID。
    r.raise_for_status()
    task = r.json()
    if task["status"] == "completed":
        break
    if task["status"] in ("failed", "interrupted"):
        raise RuntimeError(f"{task_id}: {task.get('error')}")
else:
    raise TimeoutError(f"继续查询原任务 {task_id}，不要创建重复任务")

with requests.get(f"{base}/v1/videos/{task_id}/content",
                  headers=headers, stream=True, timeout=600) as r:
    r.raise_for_status()
    with open("result.mp4", "wb") as out:
        for chunk in r.iter_content(1024 * 1024):
            out.write(chunk)
```

## 费用、队列与记录

任务使用现有动态并发队列，遵守管理员设置的用户并发与服务商并发；排队不会重复发起上游任务。开放 API 入口另设每用户最多 64 个待完成任务、全站最多 512 个，超过返回 429。有效 Key 每分钟最多 1200 次请求，上传最多同时处理 2 个。

按次和按秒的已知本站价格在付费提交前原子预留，余额不足不会提交上游；不同分辨率使用对应售价。按 Token 价格只按真实用量结算，无法提前确认完整金额；实际结算仍可能超过预估。任务失败沿用现有本站退款/释放预留规则，重复处理不重复退款。本站退款与上游扣费是两套账；`interrupted` 尤其需要管理员核对原上游任务。

每个已通过参数检查并受理的生成任务在“使用记录”记录排队、执行、路由、上游回执与失败原因，标题包含本站任务 ID。API 输出不暴露原始上游错误中的凭据。鉴权失败和被拒绝的 HTTP 请求通过服务访问日志排查。

## 部署和恢复

- 模块：`backend/internal/modules/videoapi/`；工作流桥接：`workflow/app/external_video*.go`；模块间 DTO 在 `main.go` 转换。
- 无数据库时持久化为 `WORKFLOW_DATA/video-api/video-api.json`，0600 原子写入，需纳入数据备份；PG 使用迁移 `0032_video_api` 的 `video_api_state`。
- 当前调度器支持单实例，PG 用专属连接 advisory lock 禁止同一库启动第二个调度器；文件模式使用操作系统文件锁防止同一数据目录被两个调度器同时打开，进程退出后自动释放。扩容需先改造分布式任务接管与持久化执行快照。
- 任务状态、幂等关系和公开模型映射持久保存。重启后未完成任务标为 `interrupted`，不会自动重复 POST 上游；管理员在使用记录找到原上游任务号核对，避免重复费用。
- Nginx 必须将 `/v1/` 转发到后端，不能回退为前端 HTML。仓库两种部署配置已包含该位置；无需新增环境变量。

新增上游驱动时实现其参数/媒体适配与能力声明，保留这里的 v1 契约。需要不兼容的外部变化时新建版本或新的公开模型 ID，不改变既有调用格式。
