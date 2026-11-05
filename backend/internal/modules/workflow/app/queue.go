package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/execution"
	"context"
)

func withRunQueue(ctx context.Context, r *liveRun, nodeID string) context.Context {
	return execution.WithQueueObserver(ctx, func(q *execution.QueueStatus) {
		r.mu.Lock()
		defer r.mu.Unlock()
		st := r.states[nodeID]
		if st == nil || r.status != "running" {
			return
		}
		if q != nil && ctx.Err() == nil && (st.Status == "queued" || st.Status == "running") {
			st.Queue = &domain.QueueStatusDTO{Position: q.Position, Total: q.Total}
		} else {
			st.Queue = nil
		}
		r.touch(nodeID)
	})
}

func (s *service) withImageQueue(ctx context.Context, jobID string) context.Context {
	return execution.WithQueueObserver(ctx, func(q *execution.QueueStatus) {
		if q == nil || ctx.Err() != nil {
			s.imageQueue.Delete(jobID)
			return
		}
		s.imageQueue.Store(jobID, domain.QueueStatusDTO{Position: q.Position, Total: q.Total})
	})
}

// Project after authorization and after persistence. Queue changes are kept in
// memory instead of rewriting every image/workflow file whenever a job moves.
func (s *service) projectImageQueue(node NodeDTO) NodeDTO {
	if node.ImageGeneration == nil {
		return node
	}
	state := *node.ImageGeneration
	state.Queue = nil
	if state.Status == "running" && !state.Paused {
		if value, ok := s.imageQueue.Load(state.ID); ok {
			q := value.(domain.QueueStatusDTO)
			state.Queue = &q
		}
	}
	node.ImageGeneration = &state
	return node
}
