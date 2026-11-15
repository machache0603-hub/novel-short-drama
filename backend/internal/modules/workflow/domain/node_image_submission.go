package domain

// NodeImageSubmissionRequest 只携带当前图片块及其直接参考来源的草稿。
// 生成状态、生成历史、费用和执行许可始终由服务端读取，客户端值会被白名单合并覆盖。
type NodeImageSubmissionRequest struct {
	SubmissionID string                `json:"submissionId"`
	Node         NodeDTO               `json:"node"`
	BaseRevision string                `json:"baseRevision,omitempty"`
	Inputs       []NodeVideoInputDraft `json:"inputs,omitempty"`
	// 省略或 null 表示沿用服务器已保存的入边；显式空数组表示断开全部普通入边。
	Edges []EdgeDTO `json:"edges"`
}

// NodeImageSubmissionDTO 的 accepted 只表示本站已受理并固定原 img_ 任务，
// 不表示上游已经开始或完成生成；pending／unknown 不能当作明确失败。
type NodeImageSubmissionDTO struct {
	SubmissionID string            `json:"submissionId"`
	Status       string            `json:"status"`
	GenerationID string            `json:"generationId,omitempty"`
	NodeRevision string            `json:"nodeRevision,omitempty"`
	Revisions    map[string]string `json:"revisions,omitempty"`
	Message      string            `json:"message,omitempty"`
}

// NodeImageStateDTO 是状态轮询的最小投影：不含提示词、历史快照或参考素材。
type NodeImageStateDTO struct {
	NodeID          string              `json:"nodeId"`
	Missing         bool                `json:"missing,omitempty"`
	TaskRevision    string              `json:"taskRevision,omitempty"`
	ImageCurrentID  string              `json:"imageCurrentId,omitempty"`
	ImageGeneration *ImageGenerationDTO `json:"imageGeneration,omitempty"`
}

// NodeImageResultDTO 只返回指定原任务的一条历史版本及当前选择，供前端增量合并。
type NodeImageResultDTO struct {
	NodeID          string              `json:"nodeId"`
	TaskRevision    string              `json:"taskRevision,omitempty"`
	ImageCurrentID  string              `json:"imageCurrentId,omitempty"`
	Attachments     []AttachmentDTO     `json:"attachments,omitempty"`
	ImageGeneration *ImageGenerationDTO `json:"imageGeneration,omitempty"`
	Version         *ImageVersionDTO    `json:"version,omitempty"`
}

// NodeSubmissionKindImage 标记图片受理记录；视频旧记录不带 kind，二者分开存放。
const NodeSubmissionKindImage = "image"
