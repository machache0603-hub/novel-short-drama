package app

import (
	"encoding/json"
	"reflect"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
)

func TestCanvasGenerationEstimateFormulaAndCap(t *testing.T) {
	for _, row := range []struct {
		elapsed int64
		percent float64
	}{{-1, 0}, {0, 0}, {30000, 43}, {60000, 67}, {120000, 89}, {240000, 98}, {12000000, 99}} {
		if value := canvasGenerationPercent(row.elapsed); value != row.percent {
			t.Fatal(row, value)
		}
	}
	previous := float64(0)
	for elapsed := int64(0); elapsed < 1200000; elapsed += 300 {
		value := canvasGenerationPercent(elapsed)
		if value < previous || value > 99 {
			t.Fatal(elapsed, value, previous)
		}
		previous = value
	}
}

func TestCanvasGenerationEstimateBothRuntimesStartOnceLegacyReportAndPublishedCompletion(t *testing.T) {
	for _, runtime := range []string{"electron", "chrome"} {
		t.Run(runtime, func(t *testing.T) {
			s, ctx, token, device := canvasFixture(t, runtime)
			enableUsage(t, s)
			wf, id := canvasWorkflow(t, s, ctx, device)
			before := time.Now()
			cp := canvasAccepted(t, s, ctx, token, id)
			state, err := s.canvasVideos.Load(ctx, 1)
			if err != nil {
				t.Fatal(err)
			}
			start := state.Jobs[0].GenerationStartedAt
			if start == nil || start.Before(before) || start.After(time.Now()) {
				t.Fatal("missing accepted server start", start)
			}
			worker := domain.WithCanvasAttempt(ctx, 1)
			if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "accepted", Checkpoint: cp}); err != nil {
				t.Fatal(err)
			}
			again, _ := s.canvasVideos.Load(ctx, 1)
			if !again.Jobs[0].GenerationStartedAt.Equal(*start) {
				t.Fatal("duplicate receipt reset estimate")
			}
			// Advance only the display anchor in this isolated fixture.
			anchor := time.Now().Add(-30 * time.Second)
			state.Jobs[0].GenerationStartedAt = &anchor
			if err := s.canvasVideos.Save(ctx, 1, state); err != nil {
				t.Fatal(err)
			}
			cp.Phase = "generating"
			if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "generating", Checkpoint: cp}); err != nil {
				t.Fatal(err)
			}
			legacyPercent := float64(100)
			if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "generating", Checkpoint: cp, GenerationPercent: &legacyPercent}); err != nil {
				t.Fatal(err)
			}
			run, err := s.RunStatus(ctx, wf, id)
			if err != nil {
				t.Fatal(err)
			}
			progress := run.States["video"].VideoProgress
			if progress.Progress < 43 || progress.Progress > 99 || progress.GenerationElapsedMs == nil || *progress.GenerationElapsedMs < 30000 || progress.GenerationAverageMs != canvasGenerationAverageMs || run.Status != "running" {
				t.Fatal(progress, run.Status)
			}
			nodes, err := s.NodeVideoRuns(ctx, wf, []string{"video"})
			if err != nil || len(nodes) != 1 || nodes[0].States["video"].VideoProgress.GenerationStartedAt != progress.GenerationStartedAt {
				t.Fatal(nodes, err)
			}
			record := canvasUsageRead(t, s, ctx, id)
			if record.Progress.Percent == nil || *record.Progress.Percent < 43 || *record.Progress.Percent > 99 || record.Progress.GenerationElapsedMs == nil {
				t.Fatal(record.Progress)
			}
			original, _ := json.Marshal(record)
			projected := record
			projectCanvasUsageEstimate(&projected, anchor.Add(60*time.Second))
			if *projected.Progress.Percent != 67 || *projected.Progress.GenerationElapsedMs != 60000 || projected.Progress.GenerationAverageMs != canvasGenerationAverageMs {
				t.Fatal(projected.Progress)
			}
			after, _ := json.Marshal(record)
			if string(original) != string(after) || !reflect.DeepEqual(record.Events, projected.Events) {
				t.Fatal("projection mutated original audit")
			}
			cp.Phase, cp.Stage = "downloading", "received"
			if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "downloading", Checkpoint: cp}); err != nil {
				t.Fatal(err)
			}
			s.assetSink = &externalTestAssets{files: map[string]AssetFile{}}
			if err := s.CompleteCanvasVideo(worker, token, id, []byte("\x00\x00\x00\x18ftypisom\x00\x00\x00\x00isom")); err != nil {
				t.Fatal(err)
			}
			done := canvasUsageRead(t, s, ctx, id)
			if done.Status != "succeeded" || done.Progress.Percent == nil || *done.Progress.Percent != 100 || done.Progress.GenerationElapsedMs != nil {
				t.Fatal(done.Progress)
			}
		})
	}
}

func TestCanvasGenerationEstimateLegacyAndTerminalProjectionCompatibility(t *testing.T) {
	start := time.Now().Add(-time.Minute)
	for _, status := range []string{"paused", "failed", "cancelled", "succeeded"} {
		record := domain.UsageRecord{Status: status, ExecutionMode: "canvas_protocol_personal", Progress: &domain.UsageProgress{Phase: "canvas_generating", GenerationStartedAt: start.Format(time.RFC3339Nano)}}
		before, _ := json.Marshal(record)
		projectCanvasUsageEstimate(&record, time.Now())
		after, _ := json.Marshal(record)
		if string(before) != string(after) {
			t.Fatal("terminal estimate was backfilled")
		}
	}
	legacy := domain.UsageRecord{Status: "running", ExecutionMode: "canvas_protocol_personal", Progress: &domain.UsageProgress{Phase: "canvas_generating"}}
	projectCanvasUsageEstimate(&legacy, time.Now())
	if legacy.Progress.Percent != nil || legacy.Progress.GenerationStartedAt != "" {
		t.Fatal("legacy estimate invented")
	}
}
