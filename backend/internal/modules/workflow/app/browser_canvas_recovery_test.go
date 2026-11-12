package app

import (
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
)

func TestBrowserCanvasDiagnosticValidationAndLabels(t *testing.T) {
	for reason, label := range browserCanvasReasons {
		for _, pool := range []bool{false, true} {
			p := &domain.BrowserVideoPreparation{Step: "check-canvas", Reason: reason, ReloadCount: 1}
			if !validBrowserPreparation(p, 0) {
				t.Fatalf("valid diagnostic rejected: %s", reason)
			}
			j := domain.BrowserVideoJob{Pool: pool, Phase: "attention", ErrorCode: "page_connection", Preparation: p}
			for _, message := range []string{browserPreparationLabel(j), browserJobMessage(j)} {
				if !strings.Contains(message, label) || !strings.Contains(message, "刷新原页面一次") || strings.Contains(message, "生成失败") {
					t.Fatalf("diagnostic lost: %q", message)
				}
			}
		}
	}
	for _, p := range []*domain.BrowserVideoPreparation{
		{Reason: "https://secret.example/token"}, {Reason: "page_connection_timeout", ReloadCount: -1},
		{Reason: "page_connection_timeout", ReloadCount: 2}, {ReloadCount: 1},
	} {
		if validBrowserPreparation(p, 0) {
			t.Fatalf("unsafe diagnostic accepted: %#v", p)
		}
	}
}

func TestBrowserCanvasRecoveryDiagnosticPersistsWithoutSubmission(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	enableUsage(t, s)
	wf, id := browserWorkflow(t, s, ctx, device)
	if _, err := s.ClaimBrowserVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	p := &domain.BrowserVideoPreparation{Step: "configure", Reason: "video_parameters_not_ready", ReloadCount: 1}
	if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "preparing", Preparation: p}); err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "attention", ErrorCode: "controls_not_ready", Preparation: p}); err != nil {
		t.Fatal(err)
	}
	run, err := s.RunStatus(ctx, wf, id)
	if err != nil || !strings.Contains(run.States["video"].VideoProgress.Label, "模型参数尚未加载") || !strings.Contains(run.States["video"].Error, "模型参数尚未加载") {
		t.Fatal(run, err)
	}
	job, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil || job.Phase != "attention" || job.SubmissionStarted || job.Preparation.Reason != p.Reason || job.Preparation.ReloadCount != 1 {
		t.Fatal("polling changed original paused task", job, err)
	}
	u, _ := workflowUser(ctx)
	record, err := s.usage.Get(ctx, browserUsageID(u.ID, id))
	if err != nil || record.Browser.SubmissionStarted || !strings.Contains(record.Error, "模型参数尚未加载") {
		t.Fatal(record, err)
	}
}

func TestBrowserCanvasCannotClearOrMoveBoundOriginalNodes(t *testing.T) {
	for _, boundPeer := range []bool{false, true} {
		s, ctx, token, device := browserFixture(t)
		_, id := browserWorkflow(t, s, ctx, device)
		if _, err := s.ClaimBrowserVideo(ctx, token); err != nil {
			t.Fatal(err)
		}
		original := "https://www.doubao.com/chat/123"
		cache, err := s.UpdateBrowserCanvas(ctx, token, domain.BrowserVideoCanvasUpdate{JobID: id, URL: original})
		if err != nil {
			t.Fatal(err)
		}
		u, _ := workflowUser(ctx)
		state, err := s.browserVideos.Load(ctx, u.ID)
		if err != nil {
			t.Fatal(err)
		}
		target := &domain.BrowserVideoTarget{CanvasURL: original, NodeID: "original-node"}
		if boundPeer {
			state.Jobs[0].Batch = &domain.BrowserVideoBatch{ID: "original-batch"}
			peer := state.Jobs[0]
			peer.ID, peer.Target = "bound-peer", target
			state.Jobs = append(state.Jobs, peer)
		} else {
			state.Jobs[0].Target = target
		}
		if err := s.browserVideos.Save(ctx, u.ID, state); err != nil {
			t.Fatal(err)
		}
		if repeated, err := s.UpdateBrowserCanvas(ctx, token, domain.BrowserVideoCanvasUpdate{JobID: id, URL: original}); err != nil || repeated != cache {
			t.Fatal("idempotent original cache acknowledgement lost", repeated, err)
		}
		for _, changed := range []string{"", "https://www.doubao.com/chat/456"} {
			if _, err := s.UpdateBrowserCanvas(ctx, token, domain.BrowserVideoCanvasUpdate{JobID: id, URL: changed, ExpectedRevision: cache.Revision}); err == nil {
				t.Fatalf("bound canvas changed: peer=%v url=%q", boundPeer, changed)
			}
		}
	}
}
