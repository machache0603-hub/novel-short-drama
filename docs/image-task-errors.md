# 图片任务错误提示与官方文档（2026-11-09）

## 实现边界

- 35 类封闭文案、匹配规则和文档白名单集中在 `backend/internal/pkg/publicerr/image_notices.json`，Go 内嵌、用户端直接引用同一份。错误类型只影响展示，不参与退款或选择服务商。
- 图片提交、读取、暂停和恢复接口增加安全的 `errorCode`；图片状态及历史运行在用户 HTTP 投影前分类，仍保留原始持久化诊断和管理员记录。前端兼容旧错误字符串，未知错误使用固定提示，不展示任意响应、地址、状态码或凭证。
- 可识别的 GPT Image 型号显示完整 OpenAI 官方网址；链接可换行，在新标签页打开并设置 `noopener noreferrer`。Gemini、未知型号和本站余额、登录、存储等问题不错误附加 OpenAI 文档。链接表示官方参考，不声称本次请求由 OpenAI 官方直接受理。
- 新图片生成状态保存提交时的模型引用；编辑下一次草稿不改变上一笔错误的文档归属。旧记录缺少此字段时兼容当前模型引用。
- 仅在收到明确 `moderation_details.moderation_stage=input/output` 时细分输入/输出审核；未提供时只显示通用内容检查提示，不推测某张参考图或具体元素违规。
- 本站余额优先按本地业务码区分；上游 quota 与 429 限流分别处理，任务编号中夹带 401/403/429 不当作状态码。
- 下载、保存和待核对提示保持中性，任务阶段和原请求身份不变。后台继续原任务的轮询/下载/保存，通知持久化失败不影响执行。前端发送响应丢失时查询原节点，不伪造失败后鼓励再次生成。
- 卡片使用既有尺寸，常见内容审核提示与完整网址可同时展示，长说明在卡片内部滚动；链接点击不会拖动节点或打开编辑栏。全状态测试画布新增 35 个对应示例，不创建真实生成记录。

## 文案表

| 类型 | 标题 | 完整正文 | 官方文档（仅适用型号） |
|---|---|---|---|
| `content` | 未通过内容检查 | 本次生成未通过内容检查，请检查提示词和参考素材，调整后重试。 | https://developers.openai.com/api/docs/guides/image-generation#content-moderation |
| `content_input` | 输入内容未通过检查 | 提示词或参考素材未通过内容检查，请调整输入内容后重试。 | https://developers.openai.com/api/docs/guides/image-generation#content-moderation |
| `content_output` | 生成结果未通过检查 | 生成的图片未通过内容检查，暂时无法展示。请调整生成要求后重试。 | https://developers.openai.com/api/docs/guides/image-generation#content-moderation |
| `prompt_empty` | 请填写提示词 | 当前提示词为空，请填写希望生成的图片内容后再发送。 | — |
| `prompt_long` | 提示词过长 | 提示词超过当前模型允许的长度，请精简内容后重试。具体上限以当前模型的页面提示为准。 | https://developers.openai.com/api/docs/guides/image-generation |
| `parameters` | 生成参数不支持 | 当前模型不支持所选的比例、分辨率或质量组合，请调整参数后重试。 | https://developers.openai.com/api/docs/guides/image-generation |
| `reference_count` | 参考图数量过多 | 参考图数量超过当前模型允许的上限，请减少参考图后重试。具体数量以本站当前模型提示为准。 | https://developers.openai.com/api/docs/guides/image-generation |
| `reference_size` | 参考素材超过限制 | 参考素材的文件大小、总大小或像素数量超过当前限制，请根据页面提示压缩、缩小或减少参考图后重试。 | https://developers.openai.com/api/docs/guides/image-generation |
| `reference_invalid` | 参考图片无法读取 | 部分参考图片无法读取，可能存在格式不支持或文件损坏。请重新导出为当前模型支持的格式后上传。 | https://developers.openai.com/api/docs/guides/image-generation |
| `reference_missing` | 参考素材不可用 | 部分参考素材已被删除或无法访问，请移除不可用素材，重新选择后再发送。 | — |
| `model_missing` | 请选择生图模型 | 当前任务尚未选择生图模型，请选择一个可用模型后再发送。 | — |
| `model_unavailable` | 当前模型不可用 | 当前模型暂时无法使用，请选择其他可用模型，或联系本站客服处理。 | https://developers.openai.com/api/docs/guides/error-codes |
| `service_access` | 生成服务访问异常 | 当前模型服务暂时无法访问，请联系本站客服处理。无需修改提示词或重复提交。 | https://developers.openai.com/api/docs/guides/error-codes |
| `service_quota` | 当前模型服务暂不可用 | 当前模型的服务额度暂不可用，该问题需要由本站处理。请联系本站客服，或选择其他可用模型。 | https://developers.openai.com/api/docs/guides/error-codes |
| `rate_limit` | 请求过于频繁 | 当前生成请求较多，请稍后再试，避免连续点击发送。若已有任务正在处理，请先查看任务状态。 | https://developers.openai.com/api/docs/guides/rate-limits |
| `service_busy` | 生成服务暂时繁忙 | 生成服务暂时无法处理本次请求，请稍后重试。若持续出现，请联系本站客服。 | https://developers.openai.com/api/docs/guides/error-codes |
| `service_connection` | 暂时无法连接生成服务 | 本站与生成服务的连接出现异常，请稍后查看任务状态。若持续出现，请联系本站客服。 | https://developers.openai.com/api/docs/guides/error-codes |
| `submission_unknown` | 提交结果待确认 | 本次请求等待响应超时，暂时无法确认是否已受理。请继续检查原任务，勿重复提交，以免重复生成或产生费用。 | https://developers.openai.com/api/docs/guides/error-codes |
| `progress_unavailable` | 暂时无法获取任务进度 | 原任务已保留，但暂时无法获取最新进度。请稍后继续检查，无需重新发送生成请求。 | — |
| `result_unknown` | 任务结果待核对 | 本次任务返回的信息暂时无法确认，请联系本站客服并提供本站任务编号。核对完成前请勿重复提交。 | — |
| `result_missing` | 暂未取得生成图片 | 本次任务已报告生成完成，但本站尚未取得有效图片。请继续检查原任务，或联系本站客服核对，勿重复生成。 | — |
| `download_failed` | 生成图片获取失败 | 本次任务的图片获取中断，请重试获取原任务结果。无需重新生成图片。 | — |
| `result_expired` | 原任务图片暂不可用 | 原任务图片已过保留期或暂时无法获取，请联系本站客服核对恢复方式。重新生成前请先确认原任务及费用状态。 | — |
| `result_invalid` | 生成图片校验失败 | 返回的图片未通过格式或完整性检查，暂时无法展示。请重新获取原任务结果；若仍失败，请联系本站客服。 | — |
| `save_failed` | 生成图片保存失败 | 图片已生成，但尚未成功保存到本站。请重试保存原任务结果，勿重复生成。若持续失败，请联系本站客服。 | — |
| `node_changed` | 任务状态已变更 | 当前任务节点已不存在或状态已发生变化，请刷新画布查看最新状态。若正在寻找生成结果，请联系本站客服核对。 | — |
| `balance` | 可用余额不足 | 当前可用余额不足以提交本次任务，请充值或等待正在运行的任务结算后再试。余额及预占金额可在钱包中查看。 | — |
| `billing_review` | 本次任务费用待核对 | 本次任务的费用暂未核清，请查看账单或联系本站客服。实际扣费、预占释放和退款情况以钱包记录为准。 | — |
| `session` | 登录已过期 | 请重新登录后查看任务状态。若本次请求已经发出，请先确认原任务结果，再决定是否重新提交。 | — |
| `offline` | 与本站的连接已中断 | 请检查网络连接，恢复后查看原任务状态。连接中断不代表生成失败，请勿连续重复提交。 | — |
| `concurrency` | 等待可用生成名额 | 当前运行中的任务已达到并发上限，请等待其他任务完成后继续。 | — |
| `duplicate` | 任务已提交 | 该任务已有正在处理的请求，请查看当前进度，无需再次发送。 | — |
| `paused` | 任务已暂停 | 本次任务已暂停。需要继续时，请恢复检查原任务，无需重新提交生成请求。 | — |
| `stopped` | 任务已停止 | 本站已停止处理或等待本次任务。若生成请求已经发出，最终结果及费用仍以核对记录为准。 | — |
| `unknown` | 生成遇到异常 | 本次生成遇到暂未识别的异常，请联系本站客服并提供本站任务编号。重新提交前，请先确认原任务状态。 | https://developers.openai.com/api/docs/guides/error-codes |

## 验证

- 后端新增分类矩阵（含 35 类和边界条件）、明确审核阶段、流水线阶段与 API 投影测试；原图下载重试测试继续断言只提交一次、保留历史和收费记录。
- Ubuntu：`go vet ./...`、`go test ./...`、`go build` 全部通过；Windows vet/build 通过，完整测试只有既有 `mailsettings/TestSaveReloadAndSecret` 因 POSIX 权限语义失败，Ubuntu 同项通过。
- 用户端、管理端 lint/build 通过；`image-errors`、`site-errors`、`task-state-preview` 共 8 项测试通过，其中逐项覆盖全部 35 种文案。
- Playwright CLI 使用独立本地 HTTP 夹具和浏览器，35 种提示以及链接、旧记录脱敏、Gemini 无 OpenAI 链接、下载保留 80% 原任务、暂停无进度、390px 浅色布局共 41 项验证通过，无页面异常、无真实生成请求。Browser 插件的 browser skill 未提供，采用项目现有 Playwright。
- 额外全量运行旧 `workflow-performance`：198 通过、13 失败；在修改前提交 `3632d97` 的独立临时目录复跑，同样 198/13，失败名称一致。此次未改动这些过期夹具与旧断言，不能声称该脚本全绿。
- 构建保留已有 CSS highlight 和大块资源提示；本次没有数据库迁移、环境变量、Nginx、后台发布或豆包托管服务改动。前端 Docker 构建显式复制唯一的共享文案 JSON，CI 增加上述三组轻量回归。

官方依据：[图片审核说明](https://developers.openai.com/api/docs/guides/image-generation#content-moderation)、[API 错误](https://developers.openai.com/api/docs/guides/error-codes)、[限流说明](https://developers.openai.com/api/docs/guides/rate-limits)。2026-11-09 核对。

## 上线记录

- 功能提交：`9814fb0`；发布目录：`/var/www/DreamFactoryOfAnimation/releases/20261109-image-notices-9814fb0`。
- 使用最终源码在 Ubuntu 上重新通过 vet、全量测试及编译后发布后端和用户端；后端二进制 SHA256：`802309131fd998ea0c6819bb26d5749abe2c48787ae52c5fd7f59288dc02680e`。
- 公网健康检查 HTTP 200；公网首页、入口脚本 `index-Dzd8TWoD.js` 与包含文案及官方链接的 `http-n5hXpDPd.js` 均与本地构建产物逐字节一致。
- 发布前核对全部 18 个工作流及持久队列，无正在执行的生成；3 笔暂停图片任务和 1 笔节点已删除的待核记录在发布后保持原状态，没有恢复或重复提交。
- 管理端首页、浏览器扩展 ZIP、环境文件和 Nginx 配置校验值不变；豆包托管服务进程未重启。没有发起真实生成。
- 兼容旧 `managed-image:<服务商ID>:gpt-image-*` 引用的官方链接；完成及重启中断状态保留原模型快照。相关单元测试通过。
