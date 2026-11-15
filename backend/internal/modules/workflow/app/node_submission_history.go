package app

import (
	"context"
	"errors"
	"slices"
	"strings"
)

// 显式保存可采用原API已保存的结果；客户端历史只提供定位，不提供可信内容。
// 用于“运行/资产已落盘、节点历史发布中断”窗口，不发起上游或重写运行记录。
func (s *service) restoreIndependentResultHistory(ctx context.Context, workflowID string, incoming, stored []NodeDTO) ([]NodeDTO, error) {
	repo, ok := s.repo.(independentRunRepository)
	if !ok {
		return stored, nil
	}
	known, positions := map[string]bool{}, map[string]int{}
	for i, node := range stored {
		positions[node.ID] = i
		for _, result := range node.ResultHistory {
			known[result.ID] = true
		}
	}
	type wantedResult struct {
		id, target string
		selected   bool
	}
	wanted := []wantedResult{}
	for _, node := range incoming {
		if node.ResultCurrentID != "" && !known[node.ResultCurrentID] {
			wanted = append(wanted, wantedResult{node.ResultCurrentID, node.ID, true})
		}
		for _, result := range node.ResultHistory {
			if !known[result.ID] && strings.HasPrefix(result.ID, "rn_") {
				wanted = append(wanted, wantedResult{result.ID, node.ID, false})
			}
		}
	}
	runs := map[string]RunDTO{}
	for _, candidate := range wanted {
		if known[candidate.id] {
			continue
		}
		runID, _, valid := strings.Cut(candidate.id, ":")
		if !valid || !strings.HasPrefix(runID, "rn_") {
			continue
		}
		run, loaded := runs[runID]
		if !loaded {
			var err error
			run, err = repo.LoadIndependentRun(ctx, workflowID, runID)
			if err != nil {
				if errors.Is(err, ErrRunNotFound) || errors.Is(err, ErrNotFound) {
					if candidate.selected {
						return nil, ErrRunNotFound
					}
					continue
				}
				return nil, err
			}
			runs[runID] = run
		}
		state, exists := run.States[run.VideoNodeID]
		if run.Status != "done" || !exists || state.Status != "done" || state.GenerationID != candidate.id || state.OutputAssetID == "" || !candidate.selected && run.VideoNodeID != candidate.target {
			if candidate.selected {
				return nil, ErrRunNotFound
			}
			continue
		}
		position, exists := positions[run.VideoNodeID]
		if !exists {
			position = len(stored)
			positions[run.VideoNodeID] = position
			stored = append(stored, NodeDTO{ID: run.VideoNodeID, Role: roleVideo})
		}
		stored[position].ResultHistory = append(slices.Clone(stored[position].ResultHistory), NodeResultDTO{ID: state.GenerationID, RunID: run.ID, CreatedAt: run.StartedAt, State: state})
		known[candidate.id] = true
	}
	return stored, nil
}
