package app

import (
	"context"
	"slices"
)

// 保留当前草稿和轻量版本索引，旧版本的生成正文/参考素材快照按需读取。
// 不把摘要当作可编辑字段，不截断当前草稿，避免自动保存覆盖用户正文。
func (s *service) GetCanvas(ctx context.Context, id string) (WorkflowDetail, error) {
	detail, err := s.getPreview(ctx, id, true)
	if err != nil {
		return WorkflowDetail{}, err
	}
	detail.HistoryIndexed = true
	for i := range detail.Workflow.Nodes {
		node := &detail.Workflow.Nodes[i]
		node.ImageHistory = slices.Clone(node.ImageHistory)
		for j := range node.ImageHistory {
			v := &node.ImageHistory[j]
			if v.Prompt != "" || v.Model != "" || v.Params != nil || len(v.References) > 0 {
				v.SnapshotTruncated = true
				v.Prompt, v.Model, v.Params, v.References = "", "", nil, nil
			}
		}
	}
	// 首次打开/刷新需要恢复新API的持久原运行；进度热轮询仍只读活动节点。
	if _, ok := s.repo.(nodeVideoStatusRepository); ok {
		positions := make(map[string]int, len(detail.Workflow.Nodes))
		ids := []string{}
		for i, node := range detail.Workflow.Nodes {
			positions[node.ID] = i
			if node.Role == roleVideo && !node.MediaDisplayOnly {
				ids = append(ids, node.ID)
			}
		}
		for first := 0; first < len(ids); first += 256 {
			last := min(first+256, len(ids))
			runs, err := s.NodeVideoRuns(ctx, id, ids[first:last])
			if err != nil {
				return WorkflowDetail{}, err
			}
			for _, run := range runs {
				replaced := false
				for i, previous := range detail.VideoRuns {
					if previous.VideoNodeID == run.VideoNodeID {
						detail.VideoRuns[i] = run
						replaced = true
						break
					}
				}
				if !replaced {
					detail.VideoRuns = append(detail.VideoRuns, run)
				}
				if run.Status != "done" {
					continue
				}
				state, exists := run.States[run.VideoNodeID]
				position, present := positions[run.VideoNodeID]
				if !present || !exists || state.Status != "done" || state.OutputAssetID == "" || state.GenerationID != run.ID+":"+run.VideoNodeID {
					continue
				}
				node := &detail.Workflow.Nodes[position]
				known := false
				for _, result := range node.ResultHistory {
					if result.ID == state.GenerationID {
						known = true
						break
					}
				}
				if !known {
					// 资产及原运行已可靠保存，缺失的显示历史可只读投影，不能重提生成。
					node.ResultHistory = append(slices.Clone(node.ResultHistory), NodeResultDTO{ID: state.GenerationID, RunID: run.ID, CreatedAt: run.StartedAt, State: state})
				}
			}
		}
	}
	return detail, nil
}

// 仅返回指定节点的一个结果，文字结果以已编辑的持久历史为准。
func (s *service) ResultDetail(ctx context.Context, id, nodeID, resultID string) (NodeDTO, error) {
	if _, err := workflowUser(ctx); err != nil {
		return NodeDTO{}, err
	}
	f, err := s.loadDefinition(ctx, id)
	if err != nil {
		return NodeDTO{}, err
	}
	for _, node := range f.Workflow.Nodes {
		if node.ID != nodeID {
			continue
		}
		result := NodeDTO{ID: nodeID, Role: node.Role}
		for _, version := range node.ImageHistory {
			if version.ID == resultID {
				result.ImageHistory = []ImageVersionDTO{version}
				return result, nil
			}
		}
		for _, version := range node.ResultHistory {
			if version.ID == resultID {
				result.ResultHistory = []NodeResultDTO{version}
				return result, nil
			}
		}
	}
	return NodeDTO{}, ErrRunNotFound
}

// 复制节点也可以携带同一张历史图片的摘要；只能恢复同一画布内、同资产的快照。
func restoreImageSnapshots(incoming, stored []NodeDTO) error {
	versions := make(map[string]ImageVersionDTO)
	for _, node := range stored {
		for _, v := range node.ImageHistory {
			versions[v.ID] = v
		}
	}
	for i := range incoming {
		incoming[i].ImageHistory = slices.Clone(incoming[i].ImageHistory)
		for j, v := range incoming[i].ImageHistory {
			if !v.SnapshotTruncated {
				continue
			}
			full, ok := versions[v.ID]
			if !ok || full.Attachment.AssetID != v.Attachment.AssetID || full.SnapshotTruncated {
				return invalidImageNode(incoming[i], "snapshot_restore_mismatch", "snapshot_restore")
			}
			incoming[i].ImageHistory[j] = full
		}
	}
	return nil
}
