package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"context"
)

func videoProgressContext(ctx context.Context, r *liveRun, nodeID string) context.Context {
	return contract.WithVideoProgress(ctx, func(progress contract.VideoProgressDTO) {
		r.mu.Lock()
		defer r.mu.Unlock()
		state := r.states[nodeID]
		if ctx.Err() != nil || r.status != "running" || state == nil || (state.Status != "queued" && state.Status != "running") {
			return
		}
		// Replace the pointer so snapshots returned to polling clients remain immutable.
		if previous := state.VideoProgress; previous != nil && previous.Progress >= progress.Progress {
			return
		}
		state.VideoProgress = &progress
		r.touch(nodeID)
	})
}
