package app

import (
	"backend/internal/modules/workflow/domain"
	"strings"
	"testing"
	"time"
)

func TestBrowserDeliveryTimeoutAndLateResult(t *testing.T) {
	for _, stop := range []bool{false, true} {
		t.Run(map[bool]string{false: "late-result", true: "stopped"}[stop], func(t *testing.T) {
			s, ctx, token, device := browserFixture(t)
			enableUsage(t, s)
			assets := &externalTestAssets{files: map[string]AssetFile{}}
			s.assetSink = assets
			wf, id := browserWorkflow(t, s, ctx, device)
			if _, err := s.ClaimBrowserVideo(ctx, token); err != nil {
				t.Fatal(err)
			}
			for _, event := range []domain.BrowserVideoEvent{{Phase: "submitting"}, {Phase: "accepted", SessionURL: "https://www.doubao.com/chat/12345"}, {Phase: "downloading"}} {
				if err := s.UpdateBrowserVideo(ctx, token, id, event); err != nil {
					t.Fatal(err)
				}
			}
			u, _ := workflowUser(ctx)
			state, _ := s.browserVideos.Load(ctx, u.ID)
			state.Jobs[0].UsageRecord.Progress.UpdatedAt = time.Now().Add(-26 * time.Minute).Format(time.RFC3339Nano)
			for k := range state.Jobs[0].UsageRecord.Events {
				if state.Jobs[0].UsageRecord.Events[k].Message == "正在下载并回传成片" {
					state.Jobs[0].UsageRecord.Events[k].Time = state.Jobs[0].UsageRecord.Progress.UpdatedAt
				}
			}
			if err := s.browserVideos.Save(ctx, u.ID, state); err != nil {
				t.Fatal(err)
			}
			changes, cancel, err := s.WatchBrowserRun(ctx, wf, id)
			if err != nil {
				t.Fatal(err)
			}
			defer cancel()
			if err := s.reconcileBrowserUsage(ctx); err != nil {
				t.Fatal(err)
			}
			select {
			case <-changes:
			default:
				t.Fatal("offline worker timeout did not notify the canvas")
			}
			audit, err := s.usage.Get(ctx, browserUsageID(u.ID, id))
			if err != nil || audit.Status != "paused" {
				t.Fatal(audit, err)
			}
			j, err := s.ClaimBrowserVideo(ctx, token)
			if err != nil || j.Phase != "attention" || j.ErrorCode != "download_timeout" || !j.SubmissionStarted {
				t.Fatal(j, err)
			}
			if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "accepted"}); err == nil {
				t.Fatal("legacy worker automatically revived a paused transfer")
			}
			if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "accepted", ResumeDelivery: true}); err != nil {
				t.Fatal(err)
			}
			if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "downloading"}); err != nil {
				t.Fatal(err)
			}
			j, err = s.ClaimBrowserVideo(ctx, token)
			if err != nil || j.Phase != "downloading" {
				t.Fatal("explicit retry reused the expired timer", j, err)
			}
			if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "attention", ErrorCode: "download_timeout"}); err != nil {
				t.Fatal(err)
			}
			if stop {
				if err := s.StopRun(ctx, wf, id); err != nil {
					t.Fatal(err)
				}
			}
			data := []byte("\x00\x00\x00\x18ftypisom\x00\x00\x00\x00isom")
			err = s.CompleteBrowserVideo(ctx, token, id, data)
			if stop {
				if err == nil || len(assets.saved) != 0 {
					t.Fatal("stopped result resurrected", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if err = s.CompleteBrowserVideo(ctx, token, id, data); err != nil || len(assets.saved) != 1 {
				t.Fatal(assets.saved, err)
			}
		})
	}
}

func TestBrowserDeliveryValidationAndProgress(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	wf, id := browserWorkflow(t, s, ctx, device)
	if _, err := s.ClaimBrowserVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	for _, e := range []domain.BrowserVideoEvent{{Phase: "submitting"}, {Phase: "accepted", SessionURL: "https://www.doubao.com/chat/12345"}} {
		if err := s.UpdateBrowserVideo(ctx, token, id, e); err != nil {
			t.Fatal(err)
		}
	}
	for _, invalid := range []domain.BrowserVideoDelivery{{Stage: "https://secret.example"}, {Stage: "download", ReceivedBytes: -1}, {Stage: "download", ReceivedBytes: 20, TotalBytes: 10}, {Stage: "upload", TotalBytes: 201 << 20}} {
		if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "downloading", Delivery: &invalid}); err == nil {
			t.Fatal("invalid delivery accepted", invalid)
		}
	}
	d := &domain.BrowserVideoDelivery{Stage: "download", ReceivedBytes: 1 << 20, TotalBytes: 4 << 20, UpdatedAt: "2099-01-01T00:00:00Z"}
	if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "downloading", Delivery: d}); err != nil {
		t.Fatal(err)
	}
	r, err := s.browserRun(ctx, wf, id)
	if err != nil || !strings.Contains(r.States["video"].VideoProgress.Label, "1.0 MB / 4.0 MB") {
		t.Fatal(r, err)
	}
	j, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil || j.Delivery.UpdatedAt == d.UpdatedAt {
		t.Fatal(j, err)
	}
	u, _ := workflowUser(ctx)
	stored, _ := s.browserVideos.Load(ctx, u.ID)
	j = &stored.Jobs[0]
	if pauseStaleBrowserDelivery(j, time.Now().Add(2*time.Minute)) {
		t.Fatal("active receipt paused")
	}
	if !pauseStaleBrowserDelivery(j, time.Now().Add(4*time.Minute)) {
		t.Fatal("missing receipts not paused")
	}
}
