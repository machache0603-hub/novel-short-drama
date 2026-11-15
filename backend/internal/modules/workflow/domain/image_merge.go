package domain

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"

	"backend/internal/pkg/errs"
)

// ImageMergeRequest 仅是本次保存的确认意图，不进入工作流持久化结构。
// 原生成版本仍归来源节点；目标只获得经服务器核验的资产版本副本。
type ImageMergeRequest struct {
	SourceNodeID    string              `json:"sourceNodeId"`
	TargetNodeID    string              `json:"targetNodeId"`
	SourceCurrentID string              `json:"sourceCurrentId"`
	TargetCurrentID string              `json:"targetCurrentId"`
	SourceTitle     string              `json:"sourceTitle"`
	TargetTitle     string              `json:"targetTitle"`
	Versions        []ImageMergeVersion `json:"versions"`
}

type ImageMergeVersion struct {
	SourceVersionID string `json:"sourceVersionId"`
	TargetVersionID string `json:"targetVersionId"`
}

// ImageMergeState 仅供一次合并保存的原子复核；标题、历史和运行状态也必须保持原样。
// 不替换任务内容版本，不落盘，不改变已受理请求的身份。
func ImageMergeState(node NodeDTO, incoming ...EdgeDTO) (string, error) {
	node.TaskRevision = ""
	edges := make([]EdgeDTO, 0, len(incoming))
	for _, edge := range incoming {
		if edge.Kind != "version" {
			edges = append(edges, edge)
		}
	}
	data, err := json.Marshal(struct {
		Node     NodeDTO
		Incoming []EdgeDTO
	}{node, edges})
	if err != nil {
		return "", err
	}
	digest := sha256.Sum256(data)
	return hex.EncodeToString(digest[:]), nil
}

var (
	ErrImageMergeInvalid = errs.InvalidParam(60057, "图片合并内容无效，请重新选择原图片块及其版本")
	ErrImageMergeBusy    = errs.Conflict(60058, "相关图片块或下游任务正在处理、已暂停或结果待核对，请处理原任务后再合并")
)
