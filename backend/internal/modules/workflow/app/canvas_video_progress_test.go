package app

import (
	"encoding/json"
	"math"
	"testing"

	"backend/internal/modules/workflow/domain"
)

func TestCanvasVideoUploadProgressUsesOriginalUploadReceipts(t *testing.T) {
	job := domain.CanvasVideoJob{Phase: "preparing", References: []domain.CanvasVideoReference{
		{AssetID: "video", SHA256: "video-hash", ReferenceIndex: 0},
		{AssetID: "image", SHA256: "image-hash", ReferenceIndex: 1},
		{AssetID: "last", SHA256: "last-hash", ReferenceIndex: 2},
	}}
	if progress := canvasJobProgress(job); progress.Kind != "upload" || progress.Progress != 0 || progress.Label != "上传素材 0/3" {
		t.Fatal(progress)
	}
	job.Checkpoint = &domain.CanvasVideoCheckpoint{References: []domain.CanvasVideoReferenceCheckpoint{
		{AssetID: "video", SHA256: "video-hash", ReferenceIndex: 0, Phase: "registered"},
		{AssetID: "image", SHA256: "image-hash", ReferenceIndex: 1, Phase: "intent"},
	}}
	before, _ := json.Marshal(job)
	progress := canvasJobProgress(job)
	if progress.Label != "上传素材 1/3" || math.Abs(progress.Progress-100.0/3) > 0.0001 {
		t.Fatal(progress)
	}
	after, _ := json.Marshal(job)
	if string(before) != string(after) {
		t.Fatal("progress projection changed the original job")
	}
	job.Checkpoint.References[0].SHA256 = "changed"
	if canvasJobProgress(job).Progress != 0 {
		t.Fatal("another file's receipt advanced progress")
	}
}

func TestCanvasVideoUploadedFilesNeverCompleteGeneration(t *testing.T) {
	job := domain.CanvasVideoJob{Phase: "preparing", NodeID: "node", Run: RunDTO{Status: "running", States: map[string]NodeRunDTO{}}, References: []domain.CanvasVideoReference{{AssetID: "image", SHA256: "hash"}}, Checkpoint: &domain.CanvasVideoCheckpoint{References: []domain.CanvasVideoReferenceCheckpoint{{AssetID: "image", SHA256: "hash", Phase: "uploaded"}}}}
	view := canvasRun(job)
	if view.Status != "running" || view.States["node"].Status != "running" || view.States["node"].VideoProgress.Progress != 100 || view.States["node"].VideoProgress.Kind != "upload" {
		t.Fatal(view)
	}
	for _, phase := range []string{"submitting", "accepted", "generating", "downloading", "saving"} {
		job.Phase = phase
		progress := canvasJobProgress(job)
		if progress.Label != "视频生成中" || progress.Kind != "indeterminate" || progress.Progress != 0 {
			t.Fatalf("%s: %#v", phase, progress)
		}
	}
}

func TestCanvasVideoNativeGenerationProgressPinsReceiptAndNeverCompletes(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "chrome")
	wf, id := canvasWorkflow(t, s, ctx, device)
	cp := canvasAccepted(t, s, ctx, token, id)
	// Emulate an accepted task persisted before the estimate field existed.
	legacy, err := s.canvasVideos.Load(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	legacy.Jobs[0].GenerationStartedAt = nil
	if err := s.canvasVideos.Save(ctx, 1, legacy); err != nil {
		t.Fatal(err)
	}
	worker := domain.WithCanvasAttempt(ctx, 1)
	cp.Phase = "generating"
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "generating", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	for _, value := range []float64{0, 37.5, 37.5, 12, 100} {
		if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "generating", Checkpoint: cp, GenerationPercent: &value}); err != nil {
			t.Fatal(err)
		}
		run, err := s.RunStatus(ctx, wf, id)
		if err != nil || run.Status != "running" || run.States["video"].Status != "running" || run.States["video"].VideoProgress.Kind != "browser" {
			t.Fatal("native percent completed or lost the running job", run, err)
		}
		expected := value
		if value == 12 {
			expected = 37.5
		}
		if run.States["video"].VideoProgress.Progress != expected {
			t.Fatal("native percent was fabricated or regressed", run.States["video"].VideoProgress)
		}
	}
	user, _ := workflowUser(ctx)
	state, err := s.canvasVideos.Load(ctx, user.ID)
	if err != nil || state.Jobs[0].GenerationPercent == nil || *state.Jobs[0].GenerationPercent != 100 || state.Jobs[0].Published || state.Jobs[0].ResultAssetID != "" {
		t.Fatal("progress was not durable or published a result", err)
	}
}

func TestCanvasVideoGenerationProgressRejectsInvalidLateAndOtherNodeReports(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "electron")
	_, id := canvasWorkflow(t, s, ctx, device)
	cp := canvasAccepted(t, s, ctx, token, id)
	worker := domain.WithCanvasAttempt(ctx, 1)
	value := 37.0
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "generating", Checkpoint: cp, GenerationPercent: &value}); err == nil {
		t.Fatal("percentage advanced the accepted phase")
	}
	cp.Phase = "generating"
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "generating", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	before, _ := s.CanvasVideoJob(worker, token, id)
	for _, invalid := range []float64{-1, 101, math.NaN(), math.Inf(1)} {
		if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "generating", Checkpoint: cp, GenerationPercent: &invalid}); err == nil {
			t.Fatal("invalid progress accepted", invalid)
		}
	}
	for _, field := range []string{"node", "request", "canvas", "sub", "attempt", "missing"} {
		other := *cp
		switch field {
		case "node":
			other.ItemID = "other"
		case "request":
			other.RequestID = "other"
		case "canvas":
			other.TaskIDs.CanvasID = "other"
		case "sub":
			other.TaskIDs.CanvasSubID = "other"
		case "attempt":
			other.Attempt++
		}
		event := domain.CanvasVideoEvent{Phase: "generating", Checkpoint: &other, GenerationPercent: &value}
		if field == "missing" {
			event.Checkpoint = nil
		}
		if err := s.UpdateCanvasVideo(worker, token, id, event); err == nil {
			t.Fatal("unbound progress accepted", field)
		}
	}
	after, _ := s.CanvasVideoJob(worker, token, id)
	if before.Revision != after.Revision {
		t.Fatal("rejected progress mutated the job")
	}
	for _, phase := range []string{"downloading", "attention", "review"} {
		cp.Phase = phase
		if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: phase, Checkpoint: cp}); err != nil {
			t.Fatal(err)
		}
		late := *cp
		late.Phase = "generating"
		if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "generating", Checkpoint: &late, GenerationPercent: &value}); err == nil {
			t.Fatal("late progress revived a task", phase)
		}
		if phase == "attention" || phase == "review" {
			if err := s.ResumeCanvasVideo(ctx, id); err != nil {
				t.Fatal(err)
			}
		}
	}
}
