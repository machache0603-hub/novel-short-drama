package app

import (
	"math"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
)

// Official page module cF, 7j.0007839683.js, loaded by
// s2-canvas-infinite.4a7a638912.js; local evidence verified 2026-11-15.
// This is a time estimate, not upstream rendering progress.
const canvasGenerationAverageMs int64 = 120000

func canvasGenerationPercent(elapsedMs int64) float64 {
	return min(99, max(0, math.Floor(99*(1-math.Pow(10, -float64(max(0, elapsedMs))/float64(canvasGenerationAverageMs))))))
}

func canvasGenerationEstimate(start, now time.Time) *contract.VideoProgressDTO {
	elapsed := max(0, now.Sub(start).Milliseconds())
	return &contract.VideoProgressDTO{Phase: "canvas_generating", Kind: "browser", Label: "视频生成中", Progress: canvasGenerationPercent(elapsed),
		GenerationStartedAt: start.UTC().Format(time.RFC3339Nano), GenerationElapsedMs: &elapsed, GenerationAverageMs: canvasGenerationAverageMs}
}

func canvasEstimatedProgress(j domain.CanvasVideoJob, now time.Time) *contract.VideoProgressDTO {
	if j.Phase != "generating" || j.Reason != "" || j.Submission != "accepted" || !canvasHasReceipt(j.Checkpoint) || j.GenerationStartedAt == nil || j.GenerationStartedAt.IsZero() {
		return nil
	}
	return canvasGenerationEstimate(*j.GenerationStartedAt, now)
}

// Only project an already persisted estimate. Never invent a start for old tasks,
// append audit events, write the task, or query its original page.
func projectCanvasUsageEstimate(record *domain.UsageRecord, now time.Time) {
	p := record.Progress
	if record.ExecutionMode != "canvas_protocol_personal" || record.Status != "running" || p == nil || p.Phase != "canvas_generating" || p.GenerationStartedAt == "" {
		return
	}
	start, err := time.Parse(time.RFC3339Nano, p.GenerationStartedAt)
	if err != nil || start.IsZero() {
		return
	}
	estimate := canvasGenerationEstimate(start, now)
	copy := *p
	copy.Percent = &estimate.Progress
	copy.GenerationStartedAt, copy.GenerationElapsedMs, copy.GenerationAverageMs = estimate.GenerationStartedAt, estimate.GenerationElapsedMs, estimate.GenerationAverageMs
	record.Progress = &copy
}
