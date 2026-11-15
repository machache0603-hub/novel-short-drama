package domain

import "backend/internal/pkg/errs"

// NodeVideoInputDraft 只描述本次输入涉及的草稿，版本来自上次服务器确认。
type NodeVideoInputDraft struct {
	Node         NodeDTO    `json:"node"`
	BaseRevision string     `json:"baseRevision,omitempty"`
	Incoming     *[]EdgeDTO `json:"incoming,omitempty"`
}

// NodeVideoSubmissionRequest 不接受整张画布；服务端仍会白名单合并可写字段。
type NodeVideoSubmissionRequest struct {
	SubmissionID string                `json:"submissionId"`
	Node         NodeDTO               `json:"node"`
	BaseRevision string                `json:"baseRevision,omitempty"`
	Inputs       []NodeVideoInputDraft `json:"inputs,omitempty"`
	Edges        []EdgeDTO             `json:"edges"`
}

// NodeVideoSubmissionDTO 的 accepted 表示本站受理，并不表示上游已经开始生成。
type NodeVideoSubmissionDTO struct {
	SubmissionID string            `json:"submissionId"`
	Status       string            `json:"status"`
	RunID        string            `json:"runId,omitempty"`
	NodeRevision string            `json:"nodeRevision,omitempty"`
	Revisions    map[string]string `json:"revisions,omitempty"`
	Message      string            `json:"message,omitempty"`
}

// NodeVideoSubmissionResolutionDTO 只在缺失编号已被持久封存时允许清除浏览器的原编号。
type NodeVideoSubmissionResolutionDTO struct {
	Closed     bool                   `json:"closed"`
	Submission NodeVideoSubmissionDTO `json:"submission"`
}

// 此标记只用于从未建立受理记录的编号，不表示取消过任何真实任务。
const NodeVideoSubmissionClosedMissingCode = "missing_submission_closed"

var (
	ErrInvalidNodeSubmission = errs.InvalidParam(60053, "任务提交内容无效，请检查当前任务及其输入")
	ErrNodeSubmissionReuse   = errs.Conflict(60054, "此提交编号已用于其他内容，请先核对原任务")
	ErrNodeSubmissionBusy    = errs.Conflict(60055, "此任务有提交结果待核对，请先检查原任务")
	ErrNodeSubmissionUnknown = errs.Conflict(60056, "提交结果暂无法确认，已保留原提交编号，请核对原任务")
)
