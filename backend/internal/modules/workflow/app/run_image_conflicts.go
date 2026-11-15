package app

import "context"

// Independent image jobs share execution capacity, not the whole canvas reservation.
// A node queued/running in the immutable workflow execution cannot be sent twice.
func (s *service) workflowNodeRunActive(owner int64, workflowID, nodeID, exceptRun string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, run := range s.runs {
		if run.ownerID != owner || run.wfID != workflowID || run.id == exceptRun {
			continue
		}
		if run.videoNodeID != "" && run.videoNodeID != nodeID {
			continue
		}
		run.mu.Lock()
		state := run.states[nodeID]
		active := run.status == "running" && state != nil && (state.Status == "queued" || state.Status == "running")
		run.mu.Unlock()
		if active {
			return true
		}
	}
	return false
}

// Called under the workflow lock after resolving this run's execution scope.
// A paused request keeps its node reservation to prevent duplicate billing,
// but a drained request outside this scope must not reserve the entire canvas.
func (s *service) imageJobsConflictWithRun(owner int64, workflowID string, nodes []NodeDTO, retained map[string]NodeRunDTO) bool {
	byID := make(map[string]NodeDTO, len(nodes))
	for _, node := range nodes {
		byID[node.ID] = node
		// 有持久证据的中断任务不再占用画布；它在下一次显式提交时落盘清理。
		if _, skipped := retained[node.ID]; !skipped && node.ImageGeneration != nil && node.ImageGeneration.Status == "running" && !s.imageJobOrphaned(context.Background(), owner, workflowID, node.ID, node.ImageGeneration) {
			return true
		}
	}
	conflict := false
	s.imageJobs.Range(func(key, value any) bool {
		job, ok := key.(imageJobKey)
		if !ok || job.userID != owner || job.workflowID != workflowID {
			return true
		}
		generation, valid := value.(string)
		node, exists := byID[job.nodeID]
		if !exists {
			// 任务块已删除的图片继续出图并存入资产库，完成时不再写画布定义，不阻挡同画布其他运行。
			return true
		}
		state := node.ImageGeneration
		_, skipped := retained[job.nodeID]
		if valid && skipped && state != nil && state.ID == generation && state.Status == "running" && state.Paused && !imageDeliveryPhase(state.Phase) {
			if raw, exists := s.imageControls.Load(generation); exists {
				control := raw.(*imageJobControl)
				control.mu.Lock()
				idle := control.paused && len(control.workers) == 0
				control.mu.Unlock()
				if idle {
					return true
				}
			}
		}
		conflict = true
		return false
	})
	return conflict
}
