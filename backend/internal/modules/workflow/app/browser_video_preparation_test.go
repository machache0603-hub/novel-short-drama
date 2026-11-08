package app

import (
	"backend/internal/modules/workflow/domain"
	"strings"
	"testing"
)

func TestBrowserPreparationPersistedAndSafe(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	enableUsage(t, s)
	wf, id := browserWorkflow(t, s, ctx, device)
	u, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, u.ID)
	state.Jobs[0].References = []domain.BrowserVideoReference{{AssetID: "one"}, {AssetID: "two"}}
	if err := s.browserVideos.Save(ctx, u.ID, state); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ClaimBrowserVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	prep := &domain.BrowserVideoPreparation{Step: "read-reference", ReferenceNumber: 2, ReceivedBytes: 5 << 20, TotalBytes: 19 << 20}
	if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "preparing", Preparation: prep}); err != nil {
		t.Fatal(err)
	}
	run, err := s.RunStatus(ctx, wf, id)
	if err != nil || !strings.Contains(run.States["video"].VideoProgress.Label, "第 2/2 张参考图") || !strings.Contains(run.States["video"].VideoProgress.Label, "5.0 MB / 19.0 MB") {
		t.Fatal(run, err)
	}
	prep.ReceivedBytes = 0
	prep.TotalBytes = 0
	if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "attention", ErrorCode: "reference_timeout", Preparation: prep}); err != nil {
		t.Fatal(err)
	}
	r, err := s.usage.Get(ctx, browserUsageID(u.ID, id))
	if err != nil || r.Status != "paused" || r.Progress.Percent != nil || !strings.Contains(r.Error, "第 2/2 张参考图") || !strings.Contains(r.Error, browserMessages["reference_timeout"]) {
		t.Fatal(r, err)
	}
	state, _ = s.browserVideos.Load(ctx, u.ID)
	if state.Jobs[0].Preparation.ReferenceNumber != 2 || state.Jobs[0].SubmissionStarted {
		t.Fatal(state.Jobs[0])
	}
	for _, bad := range []*domain.BrowserVideoPreparation{
		{Step: "https://secret.example/?token=secret"}, {Step: "read-reference", ReferenceNumber: 3}, {Step: "read-reference", ReceivedBytes: -1}, {Step: "read-reference", TotalBytes: 31 << 20}, {Step: "read-reference", ReceivedBytes: 2, TotalBytes: 1},
	} {
		if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "preparing", Preparation: bad}); err == nil {
			t.Fatal("invalid metadata accepted", bad)
		}
	}
	state, _ = s.browserVideos.Load(ctx, u.ID)
	if state.Jobs[0].Phase != "attention" || state.Jobs[0].ErrorCode != "reference_timeout" {
		t.Fatal("invalid event changed stored state")
	}
	if err := s.StopRun(ctx, wf, id); err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "preparing", Preparation: prep}); err == nil {
		t.Fatal("late transfer revived stopped task")
	}
}

func TestBrowserExecutionWindowFailuresPauseOriginalTask(t *testing.T) {
	for _, code := range []string{"execution_window", "window_minimized", "editor_not_ready", "controls_not_ready"} {
		t.Run(code, func(t *testing.T) {
			s, ctx, token, device := browserFixture(t)
			enableUsage(t, s)
			wf, id := browserWorkflow(t, s, ctx, device)
			if _, err := s.ClaimBrowserVideo(ctx, token); err != nil {
				t.Fatal(err)
			}
			if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "attention", ErrorCode: code, Preparation: &domain.BrowserVideoPreparation{Step: "execution-window"}}); err != nil {
				t.Fatal(err)
			}
			run, err := s.RunStatus(ctx, wf, id)
			if err != nil || run.States["video"].VideoProgress.Phase != "browser_"+code || !strings.Contains(run.States["video"].VideoProgress.Label, "执行窗口") {
				t.Fatal(run, err)
			}
			job, err := s.ClaimBrowserVideo(ctx, token)
			if err != nil || job.ID != id || job.Phase != "attention" || job.SubmissionStarted {
				t.Fatal("轮询不能恢复暂停或重新提交", err)
			}
			u, _ := workflowUser(ctx)
			record, err := s.usage.Get(ctx, browserUsageID(u.ID, id))
			if err != nil || record.Status != "paused" || record.Progress.Percent != nil {
				t.Fatal(record, err)
			}
		})
	}
}
