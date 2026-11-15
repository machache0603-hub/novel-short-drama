package app

import (
	"context"
)

// deletedRunTargets 本次保存明确删除（deletedNodeIds）且最终不在画布上的节点，
// 仍在本站执行的普通运行与豆包单项任务编号。调用方在释放工作流锁后按原停止流程停止：
// 未提交的取消，已提交的结束本站等待，费用沿用原停止规则。
// 批次任务由 stopDeletedBatchItems 处理；图片任务继续出图并存入资产库，不在此停止。
func (s *service) deletedRunTargets(ctx context.Context, wf string, deleted []string, kept []NodeDTO) []string {
	canvasMu := s.canvasUserMutex(ctx)
	if len(deleted) == 0 {
		return nil
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return nil
	}
	present := make(map[string]bool, len(kept))
	for _, n := range kept {
		present[n.ID] = true
	}
	gone := map[string]bool{}
	for _, id := range deleted {
		if !present[id] {
			gone[id] = true
		}
	}
	if len(gone) == 0 {
		return nil
	}
	var targets []string
	s.mu.Lock()
	for id, r := range s.runs {
		if r.wfID != wf || r.ownerID != u.ID {
			continue
		}
		r.mu.Lock()
		if r.status == "running" {
			for nodeID, st := range r.states {
				if r.videoNodeID != "" && r.videoNodeID != nodeID {
					continue
				}
				if gone[nodeID] && st != nil && (st.Status == "running" || st.Status == "queued") {
					targets = append(targets, id)
					break
				}
			}
		}
		r.mu.Unlock()
	}
	s.mu.Unlock()
	if s.canvasVideos != nil {
		canvasMu.Lock()
		state, loadErr := s.loadCanvasState(ctx, u.ID)
		if loadErr == nil {
			for _, j := range state.Jobs {
				if j.WorkflowID == wf && gone[j.NodeID] && !canvasTerminal(j) {
					targets = append(targets, j.ID)
				}
			}
		}
		canvasMu.Unlock()
	}
	if s.browserVideos == nil {
		return targets
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err := s.userBrowserState(ctx, u.ID)
	if err != nil {
		return targets
	}
	for _, j := range state.Jobs {
		if (!j.Pool || j.OwnerID == u.ID) && j.WorkflowID == wf && j.Batch == nil && gone[j.NodeID] && !browserTerminal(j) {
			targets = append(targets, j.ID)
		}
	}
	return targets
}
