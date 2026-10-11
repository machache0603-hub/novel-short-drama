package graph

import (
	"backend/internal/modules/workflow/domain"

	"crypto/sha256"
	"fmt"
)

func ArchiveNodeResults(wf *domain.WorkflowDTO, runs []domain.RunDTO) bool {
	changed := false
	for i := range wf.Nodes {
		node := &wf.Nodes[i]
		if node.Role == domain.RoleImage || node.ImageDisplayOnly || node.MediaDisplayOnly {
			continue
		}
		seen := make(map[string]bool)
		for _, result := range node.ResultHistory {
			seen[result.ID] = true
		}
		for j := len(runs) - 1; j >= 0; j-- {
			run := runs[j]
			state, ok := run.States[node.ID]
			if !ok || state.Status != "done" || (state.Output == "" && state.OutputAssetID == "") {
				continue
			}
			key := state.GenerationID
			if key == "" {
				key = state.OutputAssetID
			}
			if key == "" {
				key = fmt.Sprintf("legacy:%x", sha256.Sum256([]byte(node.ID+"\x00"+state.Output)))
			}
			if seen[key] {
				continue
			}
			state.GenerationID = key
			node.ResultHistory = append(node.ResultHistory, domain.NodeResultDTO{ID: key, RunID: run.ID, CreatedAt: run.StartedAt, State: state})
			seen[key] = true
			changed = true
		}
	}
	return changed
}

// Generation snapshots belong to the server; stale drafts must never replace them.
func PreserveNodeResults(incoming, stored []domain.NodeDTO) {
	history := make(map[string][]domain.NodeResultDTO)
	for _, node := range stored {
		history[node.ID] = node.ResultHistory
	}
	for i := range incoming {
		incoming[i].ResultHistory = history[incoming[i].ID]
		if incoming[i].ResultCurrentID != "" {
			exists := false
			for _, result := range incoming[i].ResultHistory {
				if result.ID == incoming[i].ResultCurrentID {
					exists = true
					break
				}
			}
			if !exists {
				for _, source := range stored {
					for _, result := range source.ResultHistory {
						if result.ID == incoming[i].ResultCurrentID {
							incoming[i].ResultHistory = append(append([]domain.NodeResultDTO(nil), incoming[i].ResultHistory...), result)
							exists = true
							break
						}
					}
					if exists {
						break
					}
				}
			}
		}
	}
}

// Only server-owned, successful history from this workflow can become current.
func SelectedNodeResult(node domain.NodeDTO, nodes []domain.NodeDTO) (domain.NodeRunDTO, bool) {
	if node.ResultCurrentID == "" {
		return domain.NodeRunDTO{}, false
	}
	for _, source := range nodes {
		for _, result := range source.ResultHistory {
			if result.ID == node.ResultCurrentID && result.State.Status == "done" {
				return result.State, true
			}
		}
	}
	return domain.NodeRunDTO{}, false
}
