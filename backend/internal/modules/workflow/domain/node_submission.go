package domain

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"slices"

	"backend/internal/pkg/errs"
	"backend/internal/pkg/rating"
)

// NodeTaskContext 仅包含目标任务真正可能读取的入边、透传输入和显式图片引用。
// 它不是可交给整图运行入口的工作流定义。
type NodeTaskContext struct {
	WorkflowID     string             `json:"workflowId"`
	OwnerID        int64              `json:"-"`
	Name           string             `json:"name"`
	PreviewKind    string             `json:"previewKind,omitempty"`
	UpdatedAt      string             `json:"updatedAt"`
	Node           NodeDTO            `json:"node"`
	Nodes          map[string]NodeDTO `json:"nodes"`
	Edges          []EdgeDTO          `json:"edges"`
	ContentVersion string             `json:"contentVersion"`
	LastRunID      string             `json:"lastRunId,omitempty"`
	RunIDs         []string           `json:"runIds,omitempty"`
	Batch          *VideoBatchDTO     `json:"batch,omitempty"`
	ReviewNodeIDs  []string           `json:"reviewNodeIds,omitempty"`
}

// NodeTaskOverview 是状态投影所需的轻量定义，不含历史输入快照。
type NodeTaskOverview struct {
	WorkflowID    string             `json:"workflowId"`
	OwnerID       int64              `json:"-"`
	Name          string             `json:"name"`
	PreviewKind   string             `json:"previewKind,omitempty"`
	UpdatedAt     string             `json:"updatedAt"`
	Nodes         map[string]NodeDTO `json:"nodes"`
	LastRunID     string             `json:"lastRunId,omitempty"`
	RunIDs        []string           `json:"runIds,omitempty"`
	Batch         *VideoBatchDTO     `json:"batch,omitempty"`
	ReviewNodeIDs []string           `json:"reviewNodeIds,omitempty"`
}

// NodeVideoStatusContext 只投影请求的节点和它们的当前运行；不复制全画布节点表。
type NodeVideoStatusContext struct {
	WorkflowID  string             `json:"workflowId"`
	OwnerID     int64              `json:"-"`
	PreviewKind string             `json:"previewKind,omitempty"`
	Nodes       map[string]NodeDTO `json:"nodes"`
	Runs        []RunDTO           `json:"runs"`
	LegacyRuns  []RunDTO           `json:"legacyRuns"`
}

type NodeDraftPatch struct {
	Node            NodeDTO   `json:"node"`
	BaseRevision    string    `json:"baseRevision"`
	Incoming        []EdgeDTO `json:"incoming,omitempty"`
	ReplaceIncoming bool      `json:"replaceIncoming,omitempty"`
}

// NodeSubmissionRecord 是本站受理的持久证据；它不代表上游已接受生成。
type NodeSubmissionRecord struct {
	Billing         *rating.Settlement `json:"billing,omitempty"`
	FrozenExecution json.RawMessage    `json:"frozenExecution,omitempty"`
	// Kind 为空表示既有视频记录；图片记录为 image 且存放在独立命名空间，互不重新解释。
	Kind           string           `json:"kind,omitempty"`
	DispatchIntent bool             `json:"dispatchIntent,omitempty"`
	SubmissionID   string           `json:"submissionId"`
	NodeID         string           `json:"nodeId"`
	PayloadHash    string           `json:"payloadHash"`
	RunID          string           `json:"runId,omitempty"`
	Channel        string           `json:"channel,omitempty"`
	Phase          string           `json:"phase"`
	CreatedAt      string           `json:"createdAt"`
	UpdatedAt      string           `json:"updatedAt"`
	Snapshot       *NodeTaskContext `json:"snapshot,omitempty"`
	ErrorCode      string           `json:"errorCode,omitempty"`
	ErrorMessage   string           `json:"errorMessage,omitempty"`
}

var (
	ErrNodeWorkflowPreview    = errs.InvalidParam(60032, "这是任务块样式测试画布，仅供查看，不执行生成或保存编辑")
	ErrNodeConflict           = errs.Conflict(60050, "此任务的内容或输入已在其他页面更新，请核对最新内容后重新提交")
	ErrNodeSubmissionNotFound = errs.NotFound(60051, "未找到本次提交记录")
	ErrNodeSubmissionConflict = errs.Conflict(60052, "此提交编号已用于其他内容，请核对原任务")
)

// NodeTaskRevision 排除标题、布局及服务端历史正文；采用版本及其输入身份仍参与校验。
func NodeTaskRevision(node NodeDTO, incoming ...EdgeDTO) string {
	node.TaskRevision = ""
	node.Title, node.Icon, node.ImageCategory = "", "", ""
	node.TitleSource = ""
	node.X, node.Y = 0, 0
	node.ResultHistory, node.ImageHistory, node.ImageGeneration = nil, nil, nil
	node.ImagePreset, node.ImageSubject = nil, nil
	edges := make([]EdgeDTO, 0, len(incoming))
	for _, edge := range incoming {
		if edge.Kind == "version" {
			continue
		}
		edge.FromSide, edge.ToSide = "", ""
		edges = append(edges, edge)
	}
	node.Inputs = slices.Clone(node.Inputs)
	node.Outputs = slices.Clone(node.Outputs)
	for i := range node.Inputs {
		node.Inputs[i].Side = ""
	}
	for i := range node.Outputs {
		node.Outputs[i].Side = ""
	}
	data, err := json.Marshal(struct {
		Node     NodeDTO
		Incoming []EdgeDTO
	}{node, edges})
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}
