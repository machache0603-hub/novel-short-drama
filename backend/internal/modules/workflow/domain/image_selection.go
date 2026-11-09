package domain

// 仅回传本次保存修复的图片版本关联，不回传或替换当前编辑草稿。
type ImageSelectionRepair struct {
	NodeID         string            `json:"nodeId"`
	ImageCurrentID string            `json:"imageCurrentId"`
	ImageHistory   []ImageVersionDTO `json:"imageHistory"`
	Attachments    []AttachmentDTO   `json:"attachments"`
}

type CanvasSaveResult struct {
	ImageRepairs []ImageSelectionRepair `json:"imageRepairs,omitempty"`
}
