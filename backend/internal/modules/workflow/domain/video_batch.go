package domain

import "backend/internal/modules/workflow/internal/task/contract"

// VideoBatchDTO 记录普通画布节点的提交顺序，由服务端持有，不依赖有界运行历史。
type VideoBatchDTO struct {
	Mode      string           `json:"mode,omitempty"`
	Phase     string           `json:"phase,omitempty"`
	ID        string           `json:"id"`
	Status    string           `json:"status"`
	Message   string           `json:"message,omitempty"`
	Version   uint64           `json:"version"`
	CreatedAt string           `json:"createdAt"`
	Items     []VideoBatchItem `json:"items"`
}

type VideoBatchItem struct {
	StopRequested bool                       `json:"stopRequested,omitempty"`
	Prepared      bool                       `json:"prepared,omitempty"`
	Verified      bool                       `json:"verified,omitempty"`
	Submitted     bool                       `json:"submitted,omitempty"`
	Progress      *contract.VideoProgressDTO `json:"progress,omitempty"`
	NodeID        string                     `json:"nodeId"`
	Title         string                     `json:"title"`
	Status        string                     `json:"status"`
	RunID         string                     `json:"runId,omitempty"`
	Message       string                     `json:"message,omitempty"`
}

type VideoBatchRequest struct {
	Mode       string   `json:"mode,omitempty"`
	ID         string   `json:"id"`
	PreviousID string   `json:"previousId,omitempty"`
	NodeIDs    []string `json:"nodeIds"`
	Regenerate bool     `json:"regenerate,omitempty"`
}

type VideoBatchAction struct {
	ID     string `json:"id"`
	Action string `json:"action"`
	NodeID string `json:"nodeId,omitempty"`
}
