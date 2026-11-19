package domain

import "backend/internal/modules/workflow/internal/task/contract"
import "backend/internal/pkg/meter"
import "backend/internal/pkg/rating"
import "encoding/json"

// NodeDTO 工作流中的一个任务节点。
type NodeDTO struct {
	TaskRevision  string                `json:"taskRevision,omitempty"`  // 独立任务内容版本，布局变化不推进。
	ImageCategory string                `json:"imageCategory,omitempty"` // 用户手动分类，优先于创建来源和自动识别
	ImagePreset   *ImagePresetOriginDTO `json:"imagePreset,omitempty"`   // 创建时的分类快照，不影响生成或任务命名
	ImageSubject  *ImageSubjectDTO      `json:"imageSubject,omitempty"`  // 用户标注的主体与形象，仅供参考图匹配，不影响生成
	// AutoOutputFor 标记展示文本任务输出的右侧输入块来源；保留旧字段兼容历史连线。
	// 仅自动创建的输入块使用；用户手动创建的块保持为空。
	AutoOutputFor      string              `json:"autoOutputFor,omitempty"`
	CanvasActionFor    string              `json:"canvasActionFor,omitempty"`
	ResultCurrentID    string              `json:"resultCurrentId,omitempty"`
	ResultHistory      []NodeResultDTO     `json:"resultHistory,omitempty"`
	ImageGeneration    *ImageGenerationDTO `json:"imageGeneration,omitempty"`
	MediaDisplayOnly   bool                `json:"mediaDisplayOnly,omitempty"` // 视频/音频引用素材，不调用生成模型
	ImageDisplayOnly   bool                `json:"imageDisplayOnly,omitempty"` // 纯图像引用块，无生成编辑器
	Image              *ImageConfigDTO     `json:"image,omitempty"`
	ImageHistory       []ImageVersionDTO   `json:"imageHistory,omitempty"`
	ImageCurrentID     string              `json:"imageCurrentId,omitempty"`
	VideoPreferred     bool                `json:"videoPreferred,omitempty"` // 采用版本标记，不影响运行依赖
	ID                 string              `json:"id"`
	Title              string              `json:"title"`
	TitleSource        string              `json:"titleSource,omitempty"` // user 为明确命名；旧记录缺省时不猜自动序号。
	Icon               string              `json:"icon"`                  // 前端展示用图标标识
	IO                 bool                `json:"io"`                    // 输入/输出节点:不调用 AI,直接透传
	X                  float64             `json:"x"`                     // 图片尺寸/自动整理可能产生小数坐标
	Y                  float64             `json:"y"`
	Model              string              `json:"model"`                        // 第三方 AI 模型(展示名)
	Instructions       string              `json:"instructions"`                 // 本任务的指令(角色/约束,仅对本任务生效)
	Instr              string              `json:"instr"`                        // 本任务的提示词(要做什么)
	Input              string              `json:"input"`                        // 本任务可编辑正文；有上游时默认与上游输出合并，{{任务:节点ID:标题}}可显式选择上游
	InputMode          string              `json:"inputMode,omitempty"`          // 兼容旧数据；普通文本任务的 override 表示保留本块正文，非 AI 直通块仍忽略本地覆盖
	VideoInputOverride *string             `json:"videoInputOverride,omitempty"` // 仅视频块使用；nil 跟随上游，空字符串表示本块主动清空
	Reads              []string            `json:"reads"`                        // 旧存档兼容字段，不再参与执行
	Writes             []string            `json:"writes"`                       // 旧存档兼容字段，不再参与执行
	Attachments        []AttachmentDTO     `json:"attachments,omitempty"`        // 附件:引用资产库文件,运行时注入
	// nil 兼容旧图的默认接口，空数组明确表示不提供该方向接口，不能使用 omitempty。
	Inputs  []PortDTO `json:"inputs"`
	Outputs []PortDTO `json:"outputs"`
	// Role 块类型对应 internal/task 下各自的实现目录；缺省/历史 IO 标志仍兼容旧执行规则。
	Role string `json:"role,omitempty"`
	// Video 视频生成参数,仅 role=video 节点使用;此时 Model 存视频模型引用
	// (mock / platform:<服务商>:<id> / user:<id>,与文本模型引用同构但走视频注册表)。
	Video *VideoParamsDTO `json:"video,omitempty"`
}

type ImagePresetOriginDTO struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// ImageSubjectDTO 图片所属主体（人物/场景/道具名）及形象。同一主体可有多张不同形象的图片；
// 关键词与默认标记只用于参考图匹配时选择形象，不参与生成请求或任务内容版本。
type ImageSubjectDTO struct {
	Name     string   `json:"name"`
	Look     string   `json:"look,omitempty"`
	Keywords []string `json:"keywords,omitempty"`
	Default  bool     `json:"default,omitempty"`
}

// ImageConfigDTO 当前生图草稿，与图片输出、历史快照分开持久化。
type ImageConfigDTO struct {
	Prompt      *string         `json:"prompt,omitempty"`
	References  []AttachmentDTO `json:"references,omitempty"`
	AspectRatio string          `json:"aspectRatio,omitempty"`
	Resolution  string          `json:"resolution,omitempty"`
	Quality     string          `json:"quality,omitempty"`
}
type ImageVersionDTO struct {
	SnapshotTruncated bool            `json:"snapshotTruncated,omitempty"` // 仅响应摘要；保存时必须恢复服务端原始快照。
	ID                string          `json:"id"`
	Attachment        AttachmentDTO   `json:"attachment"`
	CreatedAt         string          `json:"createdAt"`
	Source            string          `json:"source"`
	Prompt            string          `json:"prompt,omitempty"`
	Model             string          `json:"model,omitempty"`
	Params            *ImageConfigDTO `json:"params,omitempty"`
	References        []AttachmentDTO `json:"references,omitempty"`
}

// ModelRequestPriceDTO is retained for clients that only display per-request prices.
type ModelRequestPriceDTO struct {
	Min string `json:"min,omitempty"`
	Max string `json:"max,omitempty"`
}

// ModelPriceDTO contains site prices, never upstream costs or credentials.
// Token input/output rates are independent ranges in CNY per million tokens.
type ModelPriceDTO struct {
	Mode string `json:"mode"` // per_request / per_second / per_token
	ModelRequestPriceDTO
	Input  *ModelRequestPriceDTO `json:"input,omitempty"`
	Output *ModelRequestPriceDTO `json:"output,omitempty"`
}

type ImageModelDTO struct {
	PriceDescription *rating.Description            `json:"priceDescription,omitempty"`
	Capabilities     *contract.ImageCapabilitiesDTO `json:"capabilities,omitempty"`
	Price            *ModelPriceDTO                 `json:"price,omitempty"`
	RequestPrice     *ModelRequestPriceDTO          `json:"requestPrice,omitempty"`
	Icon             string                         `json:"icon,omitempty"`
	Ref              string                         `json:"ref"`
	Name             string                         `json:"name"`
	Ready            bool                           `json:"ready"`
}
type ImageModelsDTO struct {
	List    []ImageModelDTO `json:"list"`
	Message string          `json:"message"`
}

// VideoParamsDTO 视频生成参数；零值使用默认，不支持的参数在请求前拒绝。
type VideoParamsDTO struct {
	GenerateAudio     *bool  `json:"generateAudio,omitempty"`
	CameraMovement    string `json:"cameraMovement,omitempty"`
	Mode              string `json:"mode,omitempty"` // text / omni（全模态·多图参考）/ frames（首尾帧）
	Seed              *int64 `json:"seed,omitempty"` // nil 为随机；仅支持 seed 的模式使用
	FirstFrameAssetID string `json:"firstFrameAssetId,omitempty"`
	LastFrameAssetID  string `json:"lastFrameAssetId,omitempty"`
	DurationSec       int    `json:"durationSec,omitempty"` // 时长(秒)
	AspectRatio       string `json:"aspectRatio,omitempty"` // 宽高比,如 16:9 / 9:16 / 1:1
	Resolution        string `json:"resolution,omitempty"`  // 分辨率档位,如 720p / 1080p
}

// 参与后端执行分流的块类型。
const (
	RoleImage = "image" // 图片块:不调 AI,输出其图片附件清单,供下游 @ 引用
	RoleVideo = "video" // 视频生成块:提示词 + 参考图 + 参考音频 → 视频产物存入资产库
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

// PortDTO 任务的命名接口；输出接口均传递当前任务的完整结果。
type PortDTO struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Side string `json:"side,omitempty"` // left/right/top/bottom；旧数据为空时输入在左、输出在右
}

// EdgeDTO 有向连线:From 的指定输出作为 To 的指定输入之一。
type EdgeDTO struct {
	FromSide string `json:"fromSide,omitempty"` // 画布起点边，不改变依赖方向
	ToSide   string `json:"toSide,omitempty"`   // 画布终点边
	Kind     string `json:"kind,omitempty"`     // version 为视频版本关联，不作为任务数据依赖
	From     string `json:"from"`
	To       string `json:"to"`
	FromPort string `json:"fromPort,omitempty"` // 旧连线留空时使用首个输出接口
	ToPort   string `json:"toPort,omitempty"`   // 旧连线留空时使用首个输入接口
}

// WorkflowDTO 工作流定义。
type WorkflowDTO struct {
	PreviewKind string     `json:"previewKind,omitempty"`
	Groups      []GroupDTO `json:"groups,omitempty"`
	ID          string     `json:"id"`
	Name        string     `json:"name"`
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

// WorkflowDetail 详情:定义 + 最近一次运行快照。
type WorkflowDetail struct {
	HistoryIndexed bool        `json:"historyIndexed,omitempty"` // 节点已包含完整版本索引，无需再次读取运行历史。
	Workflow       WorkflowDTO `json:"workflow"`

	LastRun *RunDTO `json:"lastRun,omitempty"`
	// VideoRuns is a read-only, per-node projection. It is not a new job store.
	VideoRuns []RunDTO `json:"videoRuns,omitempty"`
}

// CreateReq 新建工作流请求(自动填充默认的分镜模板)。
type CreateReq struct {
	Name string `json:"name"`
}

// SaveReq 保存工作流定义请求(指令为任务级,随各节点一起提交)。
type ResultTextEdit struct {
	NodeID   string `json:"nodeId"`
	ResultID string `json:"resultId"`
	Before   string `json:"before"`
	Output   string `json:"output"`
}

type SaveReq struct {
	ImageMerges    []ImageMergeRequest `json:"imageMerges,omitempty"`
	NodeVersions   map[string]string   `json:"nodeVersions,omitempty"`
	ResultEdits    []ResultTextEdit    `json:"resultEdits,omitempty"`
	DeletedNodeIDs []string            `json:"deletedNodeIds,omitempty"`
	Groups         []GroupDTO          `json:"groups"`
	Name           string              `json:"name"`
	Nodes          []NodeDTO           `json:"nodes"`
	Edges          []EdgeDTO           `json:"edges"`
}

// GroupDTO 画布分组，只控制展示，折叠不影响组内任务执行。
type GroupDTO struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	NodeIDs   []string `json:"nodeIds"`
	Collapsed bool     `json:"collapsed"`
}

// RunReq 必须指定 From，仅运行当前任务或当前任务及下游。
// Mode=single 只重跑当前节点;downstream/空则重跑当前及全部下游。
type RunReq struct {
	From string `json:"from,omitempty"`
	Mode string `json:"mode,omitempty"`
}

// ModelDTO 可选模型(key 打码后返回)。
type ModelDTO struct {
	PriceDescription  *rating.Description     `json:"priceDescription,omitempty"`
	ReferencePrice    *rating.Version         `json:"referencePrice,omitempty"`
	ExecutionSettings *ModelExecutionSettings `json:"executionSettings,omitempty"`
	Price             *ModelPriceDTO          `json:"price,omitempty"`
	RequestPrice      *ModelRequestPriceDTO   `json:"requestPrice,omitempty"`
	ID                string                  `json:"id,omitempty"` // 仅用户自配置模型有
	Ref               string                  `json:"ref"`          // 节点引用值:mock / platform:<id> / user:<id>
	Name              string                  `json:"name"`         // 展示名
	Source            string                  `json:"source"`       // builtin / platform / user
	Base              string                  `json:"base,omitempty"`
	Model             string                  `json:"model,omitempty"`
	KeyMasked         string                  `json:"keyMasked,omitempty"`
	// 仅用户自配置模型：所属连接（同一地址与 Key 下的多个模型）、连接名称与系列/协议/能力配置。
	ConnectionID   string             `json:"connectionId,omitempty"`
	ConnectionName string             `json:"connectionName,omitempty"`
	Settings       *TextModelSettings `json:"settings,omitempty"`
}

// TextModelSettings 文本模型的系列、接口协议、网关预设、能力覆盖与思考参数（均为可选）。
type TextModelSettings struct {
	Family         string `json:"family,omitempty"`
	Protocol       string `json:"protocol,omitempty"`
	Gateway        string `json:"gateway,omitempty"`
	Tools          *bool  `json:"tools,omitempty"`
	Vision         *bool  `json:"vision,omitempty"`
	Effort         string `json:"effort,omitempty"`
	Thinking       string `json:"thinking,omitempty"`
	ThinkingBudget int    `json:"thinkingBudget,omitempty"`
}

// ModelExecutionSettings 是执行约束，调整计费模板不会覆盖这些字段。
type ModelExecutionSettings struct {
	MaxOutputTokens      int    `json:"maxOutputTokens,omitempty"`
	OutputTokenParameter string `json:"outputTokenParameter,omitempty"`
	SupportsTools        *bool  `json:"supportsTools,omitempty"`
}

// UserModelReq 新建/更新用户模型请求;更新时 Key 传空表示保持不变。
// ConnectionID 指向已有连接时，Key 留空沿用该连接的 Key；地址、Key 与网关在同一连接内同步。
type UserModelReq struct {
	ClearReferencePrice bool                    `json:"-"`
	ReferencePrice      *rating.Version         `json:"referencePrice,omitempty"`
	ExecutionSettings   *ModelExecutionSettings `json:"executionSettings,omitempty"`
	Name                string                  `json:"name"`
	Base                string                  `json:"base"`
	Model               string                  `json:"model"`
	Key                 string                  `json:"key"`
	ConnectionID        string                  `json:"connectionId,omitempty"`
	ConnectionName      string                  `json:"connectionName,omitempty"`
	Settings            *TextModelSettings      `json:"settings,omitempty"`
}

// VideoModelDTO 可选视频模型(key 打码后返回)。
type VideoModelDTO struct {
	ReferencePrice   *rating.Version         `json:"referencePrice,omitempty"`
	PriceDescription *rating.Description     `json:"priceDescription,omitempty"`
	ExecutionKind    string                  `json:"executionKind,omitempty"`
	Runtime          string                  `json:"runtime,omitempty"`
	ConnectionName   string                  `json:"connectionName,omitempty"`
	Price            *ModelPriceDTO          `json:"price,omitempty"`
	RequestPrice     *ModelRequestPriceDTO   `json:"requestPrice,omitempty"`
	Icon             string                  `json:"icon,omitempty"`
	ReferenceReady   *bool                   `json:"referenceReady,omitempty"`
	Modes            []contract.VideoModeDTO `json:"modes,omitempty"`
	DefaultMode      string                  `json:"defaultMode,omitempty"`
	Ready            bool                    `json:"ready"` // 基础配置已齐全，不代表已向厂商验证 Token 有效性
	ConfigError      string                  `json:"configError,omitempty"`
	ID               string                  `json:"id,omitempty"` // 仅用户自配置模型有
	Ref              string                  `json:"ref"`          // 节点引用值:mock / platform:<服务商>:<id> / user:<id>
	Name             string                  `json:"name"`         // 展示名
	Source           string                  `json:"source"`       // builtin / platform / user
	Protocol         string                  `json:"protocol"`     // 厂商协议(driver 标识)
	Base             string                  `json:"base,omitempty"`
	Model            string                  `json:"model,omitempty"`
	KeyMasked        string                  `json:"keyMasked,omitempty"`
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

// AssistReq AI 助手请求:mode=node 依描述生成任务节点;mode=create-nodes 生成一组画布节点;
// mode=polish 润色既有指令;
// mode=classify-preset-kind 检测导入资料属于人物、场景还是道具。
type AssistReq struct {
	Mode   string `json:"mode"`
	Model  string `json:"model,omitempty"` // node/polish 使用的模型引用，留空兼容默认模型
	Prompt string `json:"prompt"`
	Instr  string `json:"instr"` // polish 模式:待润色的原指令
}

// AssistNodeResult 是画布编排助手规划出的单个节点。它只描述节点定义，
// 不会在后端直接创建或执行任务，前端确认后再写入当前工作流。
type AssistNodeResult struct {
	Role         string `json:"role"` // image / video / work / universal
	Title        string `json:"title"`
	Prompt       string `json:"prompt"`
	Instructions string `json:"instructions,omitempty"`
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
	Nodes []AssistNodeResult `json:"nodes,omitempty"` // create-nodes 模式
	Kinds []AssistKindResult `json:"kinds,omitempty"` // classify-preset-kind 模式
	Model string             `json:"model,omitempty"`
}

// NodeRunDTO 单节点运行状态。媒体类产物(如视频)存入资产库,
// OutputAssetID/OutputMime 指向产物文件,Output 仍为文本摘要。
type NodeRunDTO struct {
	CanvasFailure     *CanvasVideoDiagnostic     `json:"canvasFailure,omitempty"` // Closed DB3/DB4 diagnostic; display only.
	ErrorCode         string                     `json:"errorCode,omitempty"`     // Public projection only; never controls execution.
	VideoFailureCode  string                     `json:"videoFailureCode,omitempty"`
	VideoRetryRunID   string                     `json:"videoRetryRunId,omitempty"`
	Queue             *QueueStatusDTO            `json:"queue,omitempty"`
	VideoProgress     *contract.VideoProgressDTO `json:"videoProgress,omitempty"`
	GenerationID      string                     `json:"generationId,omitempty"`
	InputSnapshot     *InputSnapshotDTO          `json:"inputSnapshot,omitempty"`
	Usage             *meter.Usage               `json:"usage,omitempty"`
	VideoSnapshot     *VideoSnapshotDTO          `json:"videoSnapshot,omitempty"`
	SnapshotTruncated bool                       `json:"snapshotTruncated,omitempty"`
	OutputTruncated   bool                       `json:"outputTruncated,omitempty"`
	Status            string                     `json:"status"` // idle(未参与局部运行) / queued / running / done / failed
	Output            string                     `json:"output"`
	OutputAssetID     string                     `json:"outputAssetId,omitempty"`
	OutputMime        string                     `json:"outputMime,omitempty"`
	Tokens            int                        `json:"tokens"`
	DurationMs        int64                      `json:"durationMs"`
	Error             string                     `json:"error,omitempty"`
}

type InputSnapshotDTO struct {
	Prompt string `json:"prompt"`
	Model  string `json:"model"`
}

// VideoSnapshotDTO 是生成时的实际提示词与所选参数，后续编辑任务不会改写历史快照。
type VideoSnapshotDTO struct {
	Prompt     string         `json:"prompt"`
	Model      string         `json:"model"`
	Params     VideoParamsDTO `json:"params"`
	References []string       `json:"references"`
}

// RunSummaryDTO 历史列表不包含节点正文、记忆和日志。
type RunSummaryDTO struct {
	ID        string `json:"id"`
	Status    string `json:"status"`
	StartedAt string `json:"startedAt"`
	NodeCount int    `json:"nodeCount"`
}

// LogEntry 运行日志行。
type LogEntry struct {
	Time    string `json:"time"`
	Level   string `json:"level"` // info / ok / error
	Message string `json:"message"`
}

// MemoryEntry 仅用于保留旧存档；新任务不再读取或写入共享记忆。
type MemoryEntry struct {
	Key       string   `json:"key"`
	Value     string   `json:"value"`
	By        string   `json:"by"`     // 写入者(节点名)
	ReadBy    []string `json:"readBy"` // 声明读取该键的节点名
	UpdatedAt string   `json:"updatedAt"`
}

// RunDTO 一次运行的完整状态。
type RunDTO struct {
	AcceptedBilling map[string]map[string]rating.Version `json:"acceptedBilling,omitempty"`
	FrozenExecution map[string]json.RawMessage           `json:"frozenExecution,omitempty"`
	VideoNodeID     string                               `json:"videoNodeId,omitempty"`
	ID              string                               `json:"id"`
	Status          string                               `json:"status"` // running / done / failed / stopped
	StartedAt       string                               `json:"startedAt"`
	FinishedAt      string                               `json:"finishedAt,omitempty"`
	States          map[string]NodeRunDTO                `json:"states"`
	Logs            []LogEntry                           `json:"logs"`
	Memory          []MemoryEntry                        `json:"memory,omitempty"`
}

// ImageGenerationDTO is server-owned; clients cannot forge task state.
type ImageGenerationDTO struct {
	Model      string          `json:"model,omitempty"`     // Submitted model, independent of the next draft.
	ErrorCode  string          `json:"errorCode,omitempty"` // Public projection, derived from private diagnostics.
	NoticeCode string          `json:"noticeCode,omitempty"`
	Queue      *QueueStatusDTO `json:"queue,omitempty"`
	Paused     bool            `json:"paused,omitempty"`
	CanPause   bool            `json:"canPause,omitempty"`
	// Progress is a server pipeline milestone, not upstream inference telemetry.
	// 100 and ResultAssetID are only published with the persisted canvas result.
	Progress      int          `json:"progress"`
	ProgressKind  string       `json:"progressKind,omitempty"`
	ResultAssetID string       `json:"resultAssetId,omitempty"`
	Phase         string       `json:"phase,omitempty"`
	Notice        string       `json:"notice,omitempty"`
	Usage         *meter.Usage `json:"usage,omitempty"`
	ID            string       `json:"id"`
	Status        string       `json:"status"`
	Error         string       `json:"error,omitempty"`
}

// NodeResultDTO preserves generation results independently of the short run-log window.
type NodeResultDTO struct {
	ID        string     `json:"id"`
	RunID     string     `json:"runId"`
	CreatedAt string     `json:"createdAt"`
	State     NodeRunDTO `json:"state"`
}

// RunUpdateDTO is an incremental, retryable runtime snapshot.
// Logs / LogOffset 仅保留空值兼容未刷新的旧页面；画布已移除日志传输。
type RunUpdateDTO struct {
	ID        string                `json:"id"`
	Version   uint64                `json:"version"`
	Reset     bool                  `json:"reset"`
	Status    string                `json:"status"`
	States    map[string]NodeRunDTO `json:"states"`
	Logs      []LogEntry            `json:"logs"`
	LogOffset int                   `json:"logOffset"`
}
