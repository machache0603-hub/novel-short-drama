package workflow

// NodeDTO 工作流中的一个任务节点。
type NodeDTO struct {
	ID           string          `json:"id"`
	Title        string          `json:"title"`
	Icon         string          `json:"icon"` // 前端展示用图标标识
	IO           bool            `json:"io"`   // 输入/输出节点:不调用 AI,直接透传
	X            int             `json:"x"`    // 画布坐标
	Y            int             `json:"y"`
	Model        string          `json:"model"`                 // 第三方 AI 模型(展示名)
	Instructions string          `json:"instructions"`          // 本任务的指令(角色/约束,仅对本任务生效)
	Instr        string          `json:"instr"`                 // 本任务的提示词(要做什么)
	Input        string          `json:"input"`                 // 本任务的输入文本;留空则使用上游任务的输出
	InputMode    string          `json:"inputMode,omitempty"`   // auto/空:自动合并上游;override:仅使用可编辑的 Input
	Reads        []string        `json:"reads"`                 // 声明读取的记忆池键
	Writes       []string        `json:"writes"`                // 声明写入的记忆池键
	Attachments  []AttachmentDTO `json:"attachments,omitempty"` // 附件:引用资产库文件,运行时注入
	// Role 块类型:input / output / work / universal 仅前端展示用;
	// image(图片块,直通输出其图片附件)与 video(视频生成块)参与后端执行分流。
	Role string `json:"role,omitempty"`
	// Video 视频生成参数,仅 role=video 节点使用;此时 Model 存视频模型引用
	// (mock / platform:<服务商>:<id> / user:<id>,与文本模型引用同构但走视频注册表)。
	Video *VideoParamsDTO `json:"video,omitempty"`
}

// VideoParamsDTO 视频生成参数;零值/空串表示交给厂商默认,厂商不支持的参数由 driver 忽略。
type VideoParamsDTO struct {
	DurationSec int    `json:"durationSec,omitempty"` // 时长(秒)
	AspectRatio string `json:"aspectRatio,omitempty"` // 宽高比,如 16:9 / 9:16 / 1:1
	Resolution  string `json:"resolution,omitempty"`  // 分辨率档位,如 720p / 1080p
}

// 参与后端执行分流的块类型。
const (
	roleImage = "image" // 图片块:不调 AI,输出其图片附件清单,供下游 @ 引用
	roleVideo = "video" // 视频生成块:提示词 + 参考图 + 参考音频 → 视频产物存入资产库
)

// AttachmentDTO 节点附件:引用资产库中的一个文件。运行时按内容类型注入——
// 文本类全文并入任务输入,图片类交给支持视觉的模型,其余类型跳过并记日志。
type AttachmentDTO struct {
	AssetID string `json:"assetId"`
	Name    string `json:"name"`
	Kind    string `json:"kind"` // 资产库口径:img / audio / video / doc
	Mime    string `json:"mime,omitempty"`
	Size    int64  `json:"size,omitempty"`
}

// EdgeDTO 有向连线:From 的输出作为 To 的输入之一。
type EdgeDTO struct {
	From string `json:"from"`
	To   string `json:"to"`
}

// WorkflowDTO 工作流定义。
type WorkflowDTO struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Deprecated: 旧版的工作流级全局指令;指令已改为任务级(NodeDTO.Instructions),
	// 该字段仅用于加载旧数据时迁移(见 migrateGlobalInstr),迁移后清空。
	Instructions string    `json:"instructions,omitempty"`
	Nodes        []NodeDTO `json:"nodes"`
	Edges        []EdgeDTO `json:"edges"`
	UpdatedAt    string    `json:"updatedAt"`
}

// WorkflowListItem 列表项。
type WorkflowListItem struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	NodeCount int    `json:"nodeCount"`
	UpdatedAt string `json:"updatedAt"`
}

// WorkflowDetail 详情:定义 + 记忆池 + 最近一次运行快照。
type WorkflowDetail struct {
	Workflow WorkflowDTO   `json:"workflow"`
	Memory   []MemoryEntry `json:"memory"`
	LastRun  *RunDTO       `json:"lastRun,omitempty"`
}

// CreateReq 新建工作流请求(自动填充默认的分镜模板)。
type CreateReq struct {
	Name string `json:"name"`
}

// SaveReq 保存工作流定义请求(指令为任务级,随各节点一起提交)。
type SaveReq struct {
	Name  string    `json:"name"`
	Nodes []NodeDTO `json:"nodes"`
	Edges []EdgeDTO `json:"edges"`
}

// RunReq 启动运行请求;From 非空时从该节点重跑。
// Mode=single 只重跑当前节点;downstream/空则重跑当前及全部下游。
type RunReq struct {
	From string `json:"from,omitempty"`
	Mode string `json:"mode,omitempty"`
}

// MemoryUpsertReq 手动写入/更新记忆池条目。
type MemoryUpsertReq struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

// ModelDTO 可选模型(key 打码后返回)。
type ModelDTO struct {
	ID        string `json:"id,omitempty"` // 仅用户自配置模型有
	Ref       string `json:"ref"`          // 节点引用值:mock / platform:<id> / user:<id>
	Name      string `json:"name"`         // 展示名
	Source    string `json:"source"`       // builtin / platform / user
	Base      string `json:"base,omitempty"`
	Model     string `json:"model,omitempty"`
	KeyMasked string `json:"keyMasked,omitempty"`
}

// UserModelReq 新建/更新用户模型请求;更新时 Key 传空表示保持不变。
type UserModelReq struct {
	Name  string `json:"name"`
	Base  string `json:"base"`
	Model string `json:"model"`
	Key   string `json:"key"`
}

// VideoModelDTO 可选视频模型(key 打码后返回)。
type VideoModelDTO struct {
	ID        string `json:"id,omitempty"` // 仅用户自配置模型有
	Ref       string `json:"ref"`          // 节点引用值:mock / platform:<服务商>:<id> / user:<id>
	Name      string `json:"name"`         // 展示名
	Source    string `json:"source"`       // builtin / platform / user
	Protocol  string `json:"protocol"`     // 厂商协议(driver 标识)
	Base      string `json:"base,omitempty"`
	Model     string `json:"model,omitempty"`
	KeyMasked string `json:"keyMasked,omitempty"`
}

// VideoModelsResp 视频模型列表响应;Protocols 为已支持的厂商协议(供自配置下拉)。
type VideoModelsResp struct {
	List      []VideoModelDTO `json:"list"`
	Protocols []string        `json:"protocols"`
}

// UserVideoModelReq 新建/更新用户视频模型请求;更新时 Key 传空表示保持不变。
type UserVideoModelReq struct {
	Name     string `json:"name"`
	Protocol string `json:"protocol"`
	Base     string `json:"base"`
	Model    string `json:"model"`
	Key      string `json:"key"`
}

// TemplateDTO 任务模板(节点库条目)。
type TemplateDTO struct {
	ID           string `json:"id"`
	Title        string `json:"title"`
	Icon         string `json:"icon"`
	Model        string `json:"model"`
	Instructions string `json:"instructions"` // 任务指令(随模板一起复用)
	Instr        string `json:"instr"`        // 任务提示词
}

// TemplateReq 新建任务模板请求。
type TemplateReq struct {
	Title        string `json:"title"`
	Icon         string `json:"icon"`
	Model        string `json:"model"`
	Instructions string `json:"instructions"`
	Instr        string `json:"instr"`
}

// AssistReq AI 助手请求:mode=node 依描述生成任务节点;mode=polish 润色既有指令;
// mode=classify-preset-kind 检测导入资料属于人物、场景还是道具。
type AssistReq struct {
	Mode   string `json:"mode"`
	Prompt string `json:"prompt"`
	Instr  string `json:"instr"` // polish 模式:待润色的原指令
}

// AssistKindResult 一条导入资料的 AI 类型检测结果。
type AssistKindResult struct {
	Index  int    `json:"index"`
	Kind   string `json:"kind"` // character / scene / prop
	Reason string `json:"reason"`
}

// AssistResp AI 助手响应。
type AssistResp struct {
	Title string             `json:"title,omitempty"` // node 模式:任务名
	Instr string             `json:"instr"`
	Kinds []AssistKindResult `json:"kinds,omitempty"` // classify-preset-kind 模式
	Model string             `json:"model,omitempty"`
}

// NodeRunDTO 单节点运行状态。媒体类产物(如视频)存入资产库,
// OutputAssetID/OutputMime 指向产物文件,Output 仍为文本摘要。
type NodeRunDTO struct {
	Status        string `json:"status"` // queued / running / done / failed
	Output        string `json:"output"`
	OutputAssetID string `json:"outputAssetId,omitempty"`
	OutputMime    string `json:"outputMime,omitempty"`
	Tokens        int    `json:"tokens"`
	DurationMs    int64  `json:"durationMs"`
	Error         string `json:"error,omitempty"`
}

// LogEntry 运行日志行。
type LogEntry struct {
	Time    string `json:"time"`
	Level   string `json:"level"` // info / ok / error
	Message string `json:"message"`
}

// MemoryEntry MCP 共享记忆池条目。
type MemoryEntry struct {
	Key       string   `json:"key"`
	Value     string   `json:"value"`
	By        string   `json:"by"`     // 写入者(节点名)
	ReadBy    []string `json:"readBy"` // 声明读取该键的节点名
	UpdatedAt string   `json:"updatedAt"`
}

// RunDTO 一次运行的完整状态。
type RunDTO struct {
	ID         string                `json:"id"`
	Status     string                `json:"status"` // running / done / failed / stopped
	StartedAt  string                `json:"startedAt"`
	FinishedAt string                `json:"finishedAt,omitempty"`
	States     map[string]NodeRunDTO `json:"states"`
	Logs       []LogEntry            `json:"logs"`
	Memory     []MemoryEntry         `json:"memory"`
}
