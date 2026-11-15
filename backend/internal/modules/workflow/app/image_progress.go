package app

import (
	"backend/internal/pkg/publicerr"
	"context"
	"time"
)

// These are milestones in our delivery pipeline, not an estimate of upstream
// inference work or time remaining. Do not advance them using a timer.
func imagePhaseProgress(phase string) (int, bool) {
	switch phase {
	case "queued":
		return 0, true
	case "submitting":
		return 10, true
	case "generating":
		return 30, true
	case "downloading":
		return 80, true
	case "saving":
		return 90, true
	case "publishing":
		return 95, true
	}
	return 0, false
}

// Presentation-only checkpoint. Failure to save a notice must never interrupt
// the original submission, change billing, or release the node's worker lock.
func (s *service) updateImageNotice(ctx context.Context, workflowID, nodeID, jobID, code string) {
	updateCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	message := publicerr.ImageMessage(code)
	_, _ = s.updateImageJob(updateCtx, workflowID, nodeID, jobID, func(n *NodeDTO) bool {
		g := n.ImageGeneration
		if g.Status != "running" || g.Notice == message {
			return false
		}
		g.Notice = message
		return true
	})
}

func advanceImagePhase(state *ImageGenerationDTO, phase string) bool {
	progress, ok := imagePhaseProgress(phase)
	if state == nil || state.Status != "running" || !ok {
		return false
	}
	previous, _ := imagePhaseProgress(state.Phase)
	// A legacy checkpoint may not have a numeric progress value. Preserve its
	// stage as well so a restarted delivery never moves a visible bar backwards.
	if progress < max(previous, state.Progress) {
		return false
	}
	changed := state.Progress != progress || state.Phase != phase || state.ProgressKind != "stage" || state.Notice != "" || state.Error != "" || imageDeliveryPhase(phase) && (state.Paused || state.CanPause)
	state.Progress, state.ProgressKind, state.Phase = progress, "stage", phase
	state.Notice, state.Error = "", ""
	if imageDeliveryPhase(phase) {
		state.Paused, state.CanPause = false, false
	}
	return changed
}

func imageDeliveryPhase(phase string) bool {
	return phase == "downloading" || phase == "saving" || phase == "publishing"
}

func (s *service) updateImagePhase(ctx context.Context, workflowID, nodeID, jobID, phase string) {
	updateCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	// Presentation updates must not abort or resubmit a paid request.
	_, _ = s.updateImageJob(updateCtx, workflowID, nodeID, jobID, func(n *NodeDTO) bool {
		return advanceImagePhase(n.ImageGeneration, phase)
	})
}

type imageProgressKey struct{}
type imageProgressObserver func(string)

func withImageProgress(ctx context.Context, report imageProgressObserver) context.Context {
	return context.WithValue(ctx, imageProgressKey{}, report)
}

func reportImagePhase(ctx context.Context, phase string) {
	if report, ok := ctx.Value(imageProgressKey{}).(imageProgressObserver); ok {
		report(phase)
	}
}
