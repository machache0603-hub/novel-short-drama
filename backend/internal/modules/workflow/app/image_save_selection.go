package app

import (
	"backend/internal/modules/workflow/domain"
	"slices"
)

func invalidImageNode(node NodeDTO, reason, stage string) error {
	return &domain.ImageStateError{Reason: reason, NodeID: node.ID, Stage: stage,
		HistoryCount: len(node.ImageHistory), HasCurrent: node.ImageCurrentID != "",
		CurrentInHistory: node.ImageCurrentID != "" && slices.ContainsFunc(node.ImageHistory, func(v ImageVersionDTO) bool { return v.ID == node.ImageCurrentID })}
}

func selectedImageVersion(node NodeDTO) (ImageVersionDTO, bool) {
	for _, v := range node.ImageHistory {
		if v.ID != "" && v.ID == node.ImageCurrentID && v.Attachment.Kind == "img" && v.Attachment.AssetID != "" {
			return v, true
		}
	}
	return ImageVersionDTO{}, false
}

// 仅同一已授权画布内的现存同 ID 节点可作权威来源。完整有效的用户选择不改；
// 空草稿、未知版本、资产冲突、多个无选择版本及不同节点/类型均不猜测恢复。
func repairIncomingImageSelections(incoming, stored []NodeDTO) map[string]bool {
	byID := make(map[string]NodeDTO, len(stored))
	for _, node := range stored {
		byID[node.ID] = node
	}
	repaired := map[string]bool{}
	for i, node := range incoming {
		if _, valid := selectedImageVersion(node); valid || node.Role != roleImage || (node.ImageCurrentID == "" && len(node.ImageHistory) == 0) {
			continue
		}
		old, exists := byID[node.ID]
		if !exists || old.Role != roleImage || old.ImageDisplayOnly != node.ImageDisplayOnly {
			continue
		}
		// 有新生成生命周期时，旧选择仍可保存，但不能借此切换/复活旧任务。
		if node.ImageGeneration != nil && (old.ImageGeneration == nil || node.ImageGeneration.ID != old.ImageGeneration.ID) {
			continue
		}
		versions := make(map[string]ImageVersionDTO, len(old.ImageHistory))
		valid := true
		for _, v := range old.ImageHistory {
			if v.ID == "" || v.Attachment.Kind != "img" || v.Attachment.AssetID == "" || (v.Source != "upload" && v.Source != "asset" && v.Source != "generated") || v.SnapshotTruncated {
				valid = false
				break
			}
			if _, duplicate := versions[v.ID]; duplicate {
				valid = false
				break
			}
			versions[v.ID] = v
		}
		seen := map[string]bool{}
		for _, v := range node.ImageHistory {
			known, ok := versions[v.ID]
			if !ok || seen[v.ID] || v.Source != known.Source || v.Attachment.Kind != "img" || v.Attachment.AssetID != known.Attachment.AssetID {
				valid = false
				break
			}
			seen[v.ID] = true
		}
		if !valid {
			continue
		}
		id := node.ImageCurrentID
		if id == "" {
			if len(node.ImageHistory) != 1 {
				continue
			}
			id = node.ImageHistory[0].ID
		}
		version, ok := versions[id]
		if !ok || len(node.Attachments) > 1 || (len(node.Attachments) == 1 && (node.Attachments[0].Kind != "img" || node.Attachments[0].AssetID != version.Attachment.AssetID)) {
			continue
		}
		node.ImageHistory = slices.Clone(node.ImageHistory)
		if !seen[id] {
			node.ImageHistory = append(node.ImageHistory, version)
		}
		node.ImageCurrentID, node.Attachments = id, []AttachmentDTO{version.Attachment}
		incoming[i], repaired[node.ID] = node, true
	}
	return repaired
}

func imageSelectionRepairs(nodes []NodeDTO, repaired map[string]bool) domain.CanvasSaveResult {
	result := domain.CanvasSaveResult{}
	for _, node := range nodes {
		if !repaired[node.ID] {
			continue
		}
		history := slices.Clone(node.ImageHistory)
		for i := range history {
			v := &history[i]
			if v.Prompt != "" || v.Model != "" || v.Params != nil || len(v.References) > 0 {
				v.SnapshotTruncated = true
				v.Prompt, v.Model, v.Params, v.References = "", "", nil, nil
			}
		}
		result.ImageRepairs = append(result.ImageRepairs, domain.ImageSelectionRepair{NodeID: node.ID, ImageCurrentID: node.ImageCurrentID, ImageHistory: history, Attachments: slices.Clone(node.Attachments)})
	}
	return result
}
