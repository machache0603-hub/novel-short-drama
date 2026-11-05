package domain

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/meter"
)

// ImageDeliverySource is a private server checkpoint. Signed URLs, inline files
// and file-download credentials must never be included in public workflow DTOs.
type ImageDeliverySource = contract.ImageDeliverySource

type ImageDelivery struct {
	ID         string              `json:"id"`
	OwnerID    int64               `json:"ownerId"`
	WorkflowID string              `json:"workflowId"`
	NodeID     string              `json:"nodeId"`
	UsageID    string              `json:"usageId,omitempty"`
	RequestID  string              `json:"requestId,omitempty"`
	Title      string              `json:"title"`
	CreatedAt  string              `json:"createdAt"`
	Source     ImageDeliverySource `json:"source"`
	Version    ImageVersionDTO     `json:"version"`
	Usage      *meter.Usage        `json:"usage,omitempty"`
	Attempts   int                 `json:"attempts"`
	LastError  string              `json:"lastError,omitempty"`
	Attachment *AttachmentDTO      `json:"attachment,omitempty"`
}
