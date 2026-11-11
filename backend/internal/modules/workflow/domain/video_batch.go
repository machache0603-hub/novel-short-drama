package domain

import "backend/internal/modules/workflow/internal/task/contract"

// VideoBatchDTO 记录普通画布节点的提交顺序，由服务端持有，不依赖有界运行历史。
type VideoBatchDTO struct {
	SubmitAll bool             `json:"submitAll,omitempty"`
	RetryEach bool             `json:"retryEach,omitempty"`
	Mode      string           `json:"mode,omitempty"`
	Phase     string           `json:"phase,omitempty"`
	ID        string           `json:"id"`
	Status    string           `json:"status"`
	Message   string           `json:"message,omitempty"`
	Version   uint64           `json:"version"`
	CreatedAt string           `json:"createdAt"`
	Items     []VideoBatchItem `json:"items"`
	// 豆包整批：画布成片达到该数量前，失败项自动在原节点重试；0 表示不自动重试。
	RetryTarget int `json:"retryTarget,omitempty"`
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
	Retries       int                        `json:"retries,omitempty"`
}

type VideoBatchRequest struct {
	SubmitAll  bool     `json:"submitAll,omitempty"`
	Mode       string   `json:"mode,omitempty"`
	ID         string   `json:"id"`
	PreviousID string   `json:"previousId,omitempty"`
	NodeIDs    []string `json:"nodeIds"`
	Regenerate bool     `json:"regenerate,omitempty"`
	// 缺省按 1 处理；显式 0 关闭自动重试。
	RetryTarget *int `json:"retryTarget,omitempty"`
}

type VideoBatchAction struct {
	ID     string `json:"id"`
	Action string `json:"action"`
	NodeID string `json:"nodeId,omitempty"`
}
