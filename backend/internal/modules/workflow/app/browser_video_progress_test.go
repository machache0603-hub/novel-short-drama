package app

import (
	"backend/internal/modules/workflow/domain"
	"math"
	"testing"
)

func TestBrowserGenerationPercentDurableAndSeparateFromCompletion(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	enableUsage(t, s)
	user, _ := workflowUser(ctx)
	wf, id := browserWorkflow(t, s, ctx, device)
	if _, err := s.ClaimBrowserVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	for _, event := range []domain.BrowserVideoEvent{{Phase: "submitting"}, {Phase: "accepted", SessionURL: "https://www.doubao.com/chat/123456"}, {Phase: "generating"}} {
		if err := s.UpdateBrowserVideo(ctx, token, id, event); err != nil {
			t.Fatal(err)
		}
	}
	check := func(kind string, percent *float64) domain.UsageRecord {
		t.Helper()
		r, err := s.RunStatus(ctx, wf, id)
		if err != nil {
			t.Fatal(err)
		}
		n := r.States["video"]
		if r.Status != "running" || n.Status != "running" || n.OutputAssetID != "" || n.VideoProgress == nil || n.VideoProgress.Kind != kind {
			t.Fatalf("incorrect task state: %+v / %+v", r, n)
		}
		if percent != nil && n.VideoProgress.Progress != *percent {
			t.Fatalf("canvas percent = %v, want %v", n.VideoProgress.Progress, *percent)
		}
		u, err := s.usage.Get(ctx, browserUsageID(user.ID, id))
		if err != nil {
			t.Fatal(err)
		}
		if (u.Progress.Percent == nil) != (percent == nil) || percent != nil && *u.Progress.Percent != *percent {
			t.Fatalf("admin percent differs: %+v", u.Progress)
		}
		return u
	}
	check("indeterminate", nil)
	var previous domain.UsageRecord
	for _, value := range []float64{0, 23, 47.5, 100, 95} {
		if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "generating", GenerationPercent: &value}); err != nil {
			t.Fatal(err)
		}
		u := check("browser", &value)
		if previous.Progress != nil && (len(u.Events) != len(previous.Events) || u.Progress.UpdatedAt == previous.Progress.UpdatedAt) {
			t.Fatal("percentage must update its timestamp without flooding audit events")
		}
		previous = u
		job, err := s.ClaimBrowserVideo(ctx, token)
		if err != nil || job.GenerationPercent == nil || *job.GenerationPercent != value {
			t.Fatal("claim lost saved progress", err)
		}
		if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "generating", GenerationPercent: &value}); err != nil {
			t.Fatal(err)
		}
		again, _ := s.ClaimBrowserVideo(ctx, token)
		if again.Revision != job.Revision {
			t.Fatal("duplicate progress event changed revision")
		}
	}
	// A new process reads the original job; no resubmit and no fallback to 35%.
	restarted := newTestService(t)
	restarted.browserVideos = s.browserVideos
	run, err := restarted.RunStatus(ctx, wf, id)
	if err != nil || run.States["video"].VideoProgress.Progress != 95 {
		t.Fatal("progress not restored", err)
	}
	if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "generating"}); err != nil {
		t.Fatal(err)
	}
	value := float64(95)
	check("browser", &value)
	for _, phase := range []string{"downloading", "attention"} {
		event := domain.BrowserVideoEvent{Phase: phase}
		if phase == "attention" {
			event.ErrorCode = "download"
		}
		if err := s.UpdateBrowserVideo(ctx, token, id, event); err != nil {
			t.Fatal(err)
		}
		u, _ := s.usage.Get(ctx, browserUsageID(user.ID, id))
		if u.Progress.Percent != nil {
			t.Fatal("transfer or pause reused generation percentage")
		}
	}
	if err := s.StopRun(ctx, wf, id); err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "generating", GenerationPercent: &value}); err == nil {
		t.Fatal("late progress revived stopped task")
	}
}

func TestBrowserPercentValidationAndDeviceScope(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	wf, id := browserWorkflow(t, s, ctx, device)
	s.ClaimBrowserVideo(ctx, token)
	for _, event := range []domain.BrowserVideoEvent{{Phase: "submitting"}, {Phase: "accepted", SessionURL: "https://www.doubao.com/chat/123456"}, {Phase: "generating"}} {
		if err := s.UpdateBrowserVideo(ctx, token, id, event); err != nil {
			t.Fatal(err)
		}
	}
	for _, value := range []float64{-1, 100.1, math.NaN(), math.Inf(1)} {
		if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "generating", GenerationPercent: &value}); err == nil {
			t.Fatal("invalid percent accepted", value)
		}
	}
	value := float64(50)
	if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "downloading", GenerationPercent: &value}); err == nil {
		t.Fatal("generation percent accepted outside generation")
	}
	pairing, _ := s.BrowserPairing(ctx)
	other, err := s.BrowserPair(ctx, pairing.Code, "another browser")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateBrowserVideo(ctx, other["token"], id, domain.BrowserVideoEvent{Phase: "generating", GenerationPercent: &value}); err == nil {
		t.Fatal("other device changed progress")
	}
	r, _ := s.RunStatus(ctx, wf, id)
	if r.States["video"].VideoProgress.Kind != "indeterminate" {
		t.Fatal("invalid event changed task")
	}
}
