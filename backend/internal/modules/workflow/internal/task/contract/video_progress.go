package contract

import "context"

// Kind distinguishes stage milestones, browser-reported generation percentages,
// uploaded-file counts, and indeterminate phases. Percentages alone never complete a task.
type VideoProgressDTO struct {
	GenerationStartedAt string  `json:"generationStartedAt,omitempty"`
	GenerationElapsedMs *int64  `json:"generationElapsedMs,omitempty"`
	GenerationAverageMs int64   `json:"generationAverageMs,omitempty"`
	Label               string  `json:"label,omitempty"`
	Phase               string  `json:"phase"`
	Progress            float64 `json:"progress"`
	Kind                string  `json:"kind"`
}

type videoProgressKey struct{}

func WithVideoProgress(ctx context.Context, observer func(VideoProgressDTO)) context.Context {
	return context.WithValue(ctx, videoProgressKey{}, observer)
}

func VideoStage(phase string) *VideoProgressDTO {
	values := map[string]int{"queued": 0, "preparing": 5, "provider_queue": 8, "submitting": 10, "accepted": 20, "generating": 35, "downloading": 80, "saving": 90, "done": 100}
	value, ok := values[phase]
	if !ok {
		return nil
	}
	return &VideoProgressDTO{Phase: phase, Progress: float64(value), Kind: "stage"}
}

func ReportVideoStage(ctx context.Context, phase string) {
	progress := VideoStage(phase)
	if progress == nil || ctx.Err() != nil {
		return
	}
	if observer, ok := ctx.Value(videoProgressKey{}).(func(VideoProgressDTO)); ok {
		observer(*progress)
	}
}

// Only validated, normalized task states reach this adapter. Unknown states never advance progress.
func ReportVideoStatus(ctx context.Context, status string) {
	switch status {
	case "queued":
		ReportVideoStage(ctx, "accepted")
	case "running":
		ReportVideoStage(ctx, "generating")
	case "succeeded":
		ReportVideoStage(ctx, "downloading")
	}
}
