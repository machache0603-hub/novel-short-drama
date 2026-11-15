package domain

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/meter"
)

// ImageDeliverySource is a private server checkpoint. Signed URLs, inline files
// and file-download credentials must never be included in public workflow DTOs.
type ImageDeliverySource = contract.ImageDeliverySource

type ImageDelivery struct {
	ID               string              `json:"id"`
	OwnerID          int64               `json:"ownerId"`
	WorkflowID       string              `json:"workflowId"`
	NodeID           string              `json:"nodeId"`
	UsageID          string              `json:"usageId,omitempty"`
	RequestID        string              `json:"requestId,omitempty"`
	Title            string              `json:"title"`
	CreatedAt        string              `json:"createdAt"`
	Source           ImageDeliverySource `json:"source"`
	Version          ImageVersionDTO     `json:"version"`
	Usage            *meter.Usage        `json:"usage,omitempty"`
	Attempts         int                 `json:"attempts"`
	LastError        string              `json:"lastError,omitempty"`
	Attachment       *AttachmentDTO      `json:"attachment,omitempty"`
	ValidationPolicy int                 `json:"validationPolicy,omitempty"`
	InvalidSHA256    string              `json:"invalidSha256,omitempty"`
	InvalidCount     int                 `json:"invalidCount,omitempty"`
	InvalidReason    string              `json:"invalidReason,omitempty"`
	ReviewRequired   bool                `json:"reviewRequired,omitempty"`
	Resolution       string              `json:"resolution,omitempty"`
	// ExpectedCurrentID 记录受理时图片块的当前选择；仅当用户期间未改选时新成品才成为当前图。
	// 旧记录缺省为 nil，保持原先“原任务成功即选中”的行为。
	ExpectedCurrentID *string `json:"expectedCurrentId,omitempty"`
}

// Legacy records remain unchanged and dormant until an administrator acts.
func (r ImageDelivery) NeedsReview() bool {
	return r.ReviewRequired || r.ValidationPolicy == 0 || r.Resolution == "refund_pending"
}

type ImageDeliveryReview struct {
	State     string `json:"state"`
	Reason    string `json:"reason,omitempty"`
	SHA256    string `json:"sha256,omitempty"`
	Failures  int    `json:"failures"`
	CanRetry  bool   `json:"canRetry"`
	CanRefund bool   `json:"canRefund"`
}
