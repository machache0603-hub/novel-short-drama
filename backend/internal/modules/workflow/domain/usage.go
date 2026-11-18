package domain

import (
	"backend/internal/pkg/meter"
	"strings"
)

// UsageRecord 独立于画布历史保存，每次实际执行或提交拒绝对应一条记录。
type UsageRecord struct {
	ID             string               `json:"id"`
	RequestID      string               `json:"requestId,omitempty"`
	UserID         int64                `json:"userId"`
	UserName       string               `json:"userName"`
	Kind           string               `json:"kind"`
	Title          string               `json:"title"`
	Model          string               `json:"model,omitempty"`
	Provider       string               `json:"provider,omitempty"`
	WorkflowID     string               `json:"workflowId,omitempty"`
	NodeID         string               `json:"nodeId,omitempty"`
	RunID          string               `json:"runId,omitempty"`
	Status         string               `json:"status"`
	CreatedAt      string               `json:"createdAt"`
	StartedAt      string               `json:"startedAt,omitempty"`
	FinishedAt     string               `json:"finishedAt,omitempty"`
	DurationMs     int64                `json:"durationMs"`
	Error          string               `json:"error,omitempty"`
	Usage          *meter.Usage         `json:"usage,omitempty"`
	WalletTracked  bool                 `json:"walletTracked"`
	Historical     bool                 `json:"historical,omitempty"`
	Events         []UsageEvent         `json:"events,omitempty"`
	ExecutionMode  string               `json:"executionMode,omitempty"`
	Progress       *UsageProgress       `json:"progress,omitempty"`
	Browser        *BrowserUsage        `json:"browser,omitempty"`
	Canvas         *CanvasUsage         `json:"canvas,omitempty"`
	InternalReason string               `json:"internalReason,omitempty"`
	ImageDelivery  *ImageDeliveryReview `json:"imageDelivery,omitempty"`
	Agent          *AgentUsage          `json:"agent,omitempty"`
}

// AgentUsage 把一次智能助手模型调用关联到对话、助手消息和本轮第几次调用（只含编号，不含正文）。
type AgentUsage struct {
	ThreadID  string `json:"threadId"`
	MessageID string `json:"messageId,omitempty"`
	Round     int    `json:"round,omitempty"`
}

// CanvasUsage 仅保存 DB3/DB4 的审计投影，不含凭据或媒体地址，也不是任务检查点。
type CanvasUsage struct {
	LogVersion        int                    `json:"logVersion,omitempty"`
	SnapshotOnly      bool                   `json:"snapshotOnly,omitempty"`
	ConnectionID      string                 `json:"connectionId,omitempty"`
	ConnectionName    string                 `json:"connectionName,omitempty"`
	Runtime           string                 `json:"runtime,omitempty"`
	ClientVersion     string                 `json:"clientVersion,omitempty"`
	CheckpointStage   string                 `json:"checkpointStage,omitempty"`
	Submission        string                 `json:"submission"`
	SubmissionGranted bool                   `json:"submissionGranted,omitempty"`
	Paused            bool                   `json:"paused,omitempty"`
	ReferenceCount    int                    `json:"referenceCount"`
	UploadedCount     int                    `json:"uploadedCount"`
	RegisteredCount   int                    `json:"registeredCount"`
	TaskIDs           CanvasVideoTaskIDs     `json:"taskIds,omitempty"`
	Diagnostic        *CanvasVideoDiagnostic `json:"diagnostic,omitempty"`
	LoggedPercent     *float64               `json:"loggedPercent,omitempty"`
}

// Percent is an explicit time estimate when estimate metadata is present,
// otherwise the last browser percentage, or 100 after result publication.
// Unknown preparation/transfer percentages stay absent.
// Paused/failed/cancelled records omit it entirely.
type UsageProgress struct {
	GenerationStartedAt string          `json:"generationStartedAt,omitempty"`
	GenerationElapsedMs *int64          `json:"generationElapsedMs,omitempty"`
	GenerationAverageMs int64           `json:"generationAverageMs,omitempty"`
	Phase               string          `json:"phase"`
	Label               string          `json:"label"`
	Percent             *float64        `json:"percent,omitempty"`
	Queue               *QueueStatusDTO `json:"queue,omitempty"`
	UpdatedAt           string          `json:"updatedAt"`
}

type BrowserUsage struct {
	ReferenceTimings  []ReferenceTiming `json:"referenceTimings,omitempty"`
	ConnectionID      string            `json:"connectionId,omitempty"`
	ConnectionName    string            `json:"connectionName"`
	LastSeen          string            `json:"lastSeen,omitempty"`
	CanvasSaved       bool              `json:"canvasSaved"`
	SubmissionStarted bool              `json:"submissionStarted"`
	ReferenceCount    int               `json:"referenceCount"`
}

type UsageEvent struct {
	Time    string `json:"time"`
	Level   string `json:"level"`
	Message string `json:"message"`
}

type UsageFilter struct {
	Query, Kind, Status, From, To string
	Category, Model, Channel      string
	UserID                        int64
	Page, PageSize                int
	// AfterCreatedAt / AfterID 是按“创建时间倒序、编号倒序”遍历时的游标：只返回排在该记录之后的记录（不含它本身），
	// 用于只读报告的稳定分页，新写入的记录不会让后续页重复或漏项。
	AfterCreatedAt, AfterID string
}

const AgentToolUsageTitle = "智能助手 · 工具"

// Category 按记录口径分类。助手的工具审计沿用原 kind，单独归入系统记录。
func (r UsageRecord) Category() string {
	switch r.Kind {
	case "agent":
		if r.Title == AgentToolUsageTitle && r.Agent == nil && r.Usage == nil {
			return "system"
		}
		return "text"
	case "text", "assist":
		return "text"
	case "workflow":
		return "system"
	default:
		return r.Kind
	}
}

// VideoChannel 以已保存的通道或模型引用为依据。缺少运行时的画布协议
// 记录无法区分 DB3/DB4，历史型号名也不足以确认执行渠道。
func (r UsageRecord) VideoChannel() string {
	if r.Kind != "video" {
		return ""
	}
	switch {
	case r.ExecutionMode == "pool_browser", strings.HasPrefix(r.Model, "browser:pool:"):
		return "db1"
	case r.ExecutionMode == "personal_browser", strings.HasPrefix(r.Model, "browser:"):
		return "db2"
	case r.ExecutionMode == "canvas_protocol_personal", strings.HasPrefix(r.Model, "canvas-protocol:"):
		if r.Canvas != nil && r.Canvas.Runtime == "electron" {
			return "db3"
		}
		if r.Canvas != nil && r.Canvas.Runtime == "chrome" {
			return "db4"
		}
		return "unknown"
	}
	subject := ""
	if r.Usage != nil && r.Usage.Billing != nil && r.Usage.Billing.Quote != nil {
		subject = r.Usage.Billing.Quote.Subject
	}
	for _, prefix := range []string{"route-video:", "platform:", "managed:", "user:"} {
		if strings.HasPrefix(r.Model, prefix) || strings.HasPrefix(subject, prefix) {
			return "api"
		}
	}
	if strings.HasPrefix(r.Provider, "vp_") || strings.Contains(r.Provider, " vp_") || strings.HasPrefix(r.Title, "开放 API · ") && r.RunID != "" && r.RunID == r.NodeID {
		return "api"
	}
	return "unknown"
}

type UsagePage struct {
	List     []UsageRecord `json:"list"`
	Total    int           `json:"total"`
	Page     int           `json:"page"`
	PageSize int           `json:"pageSize"`
}
