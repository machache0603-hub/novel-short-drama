package app

import (
	"context"
	"strings"
	"sync"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

func rejectBrowserJob(t *testing.T, s *service, ctx context.Context, token, id, key string) {
	t.Helper()
	target := &domain.BrowserVideoTarget{CanvasURL: "https://www.doubao.com/chat/123", NodeID: "original-node", GenerationVersion: "5", GenerationKey: key}
	for _, event := range []domain.BrowserVideoEvent{
		{Phase: "preparing", Target: &domain.BrowserVideoTarget{CanvasURL: target.CanvasURL, NodeID: target.NodeID}},
		{Phase: "submitting", SessionURL: target.CanvasURL},
		{Phase: "accepted", SessionURL: target.CanvasURL},
		{Phase: "failed", ErrorCode: "content_review", Target: target},
	} {
		if err := s.UpdateBrowserVideo(ctx, token, id, event); err != nil {
			t.Fatal(err)
		}
	}
}

func TestBrowserReviewRetryRetainsTargetAndHistory(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	wf, original := browserWorkflow(t, s, ctx, device)
	if _, err := s.ClaimBrowserVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	rejectBrowserJob(t, s, ctx, token, original, strings.Repeat("a", 64))
	run, err := s.RunStatus(ctx, wf, original)
	if err != nil || run.Status != "failed" || run.States["video"].VideoFailureCode != "content_review" || run.States["video"].VideoRetryRunID != original {
		t.Fatal(run, err)
	}
	f, _ := s.loadLatest(ctx, wf)
	f.Workflow.Nodes[0].Input = "修改后的提示词\n保留换行"
	if err := s.Save(ctx, wf, SaveReq{Name: f.Workflow.Name, Nodes: f.Workflow.Nodes}); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	ids := make(chan string, 6)
	for range 6 {
		wg.Go(func() {
			id, err := s.RetryBrowserVideo(ctx, wf, original)
			if err != nil {
				t.Error(err)
			}
			ids <- id
		})
	}
	wg.Wait()
	close(ids)
	var next string
	for id := range ids {
		if next == "" {
			next = id
		}
		if id != next || id == original || id == "" {
			t.Fatalf("retry duplicated: %q %q", next, id)
		}
	}
	// Old workers cannot accidentally create a new remote node from a retry.
	if j, err := s.ClaimBrowserVideo(ctx, token); j != nil || err != nil {
		t.Fatal(j, err)
	}
	restarted := newTestService(t)
	restarted.browserVideos, restarted.repo = s.browserVideos, s.repo
	j, err := restarted.ClaimBrowserVideo(domain.WithBrowserRetryCapability(ctx), token)
	if err != nil || j == nil {
		t.Fatal(j, err)
	}
	if j.ID != next || j.RetryOf != original || j.DeviceID != device || j.Target.NodeID != "original-node" || j.RetryGenerationKey != strings.Repeat("a", 64) || j.SessionURL != "" || j.SubmissionStarted || j.Phase != "preparing" || !strings.Contains(j.Prompt, "修改后的提示词\n保留换行") {
		t.Fatalf("invalid retry: %+v", j)
	}
	if err := restarted.UpdateBrowserVideo(ctx, token, original, domain.BrowserVideoEvent{Phase: "generating"}); err == nil {
		t.Fatal("old attempt revived")
	}
	if err := restarted.UpdateBrowserVideo(ctx, token, next, domain.BrowserVideoEvent{Phase: "preparing", Target: &domain.BrowserVideoTarget{CanvasURL: j.Target.CanvasURL, NodeID: "other"}}); err == nil {
		t.Fatal("target switched")
	}
	rejectBrowserJob(t, restarted, ctx, token, next, strings.Repeat("b", 64))
	old, _ := restarted.RunStatus(ctx, wf, original)
	latest, _ := restarted.RunStatus(ctx, wf, next)
	if old.Status != "failed" || latest.States["video"].VideoRetryRunID != next {
		t.Fatal(old, latest)
	}
	if id, err := restarted.RetryBrowserVideo(ctx, wf, original); err != nil || id != next {
		t.Fatal(id, err)
	}
	third, err := restarted.RetryBrowserVideo(ctx, wf, next)
	if err != nil || third == next {
		t.Fatal(third, err)
	}
}

func TestBrowserReviewRetryRejectsUnverifiedOrForeignRun(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	wf, id := browserWorkflow(t, s, ctx, device)
	if _, err := s.RetryBrowserVideo(ctx, wf, id); err == nil {
		t.Fatal("queued retried")
	}
	_, _ = s.ClaimBrowserVideo(ctx, token)
	rejectBrowserJob(t, s, ctx, token, id, strings.Repeat("a", 64))
	for _, other := range []context.Context{ctxutil.WithReadOnly(ctx, true), ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 999})} {
		if _, err := s.RetryBrowserVideo(other, wf, id); err == nil {
			t.Fatal("unauthorized retry")
		}
	}
	if _, err := s.RetryBrowserVideo(ctx, "different-workflow", id); err == nil {
		t.Fatal("foreign workflow retried")
	}
	u, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, u.ID)
	i := browserJobIndex(state, id, "")
	state.Jobs[i].Target.GenerationKey = ""
	if err := s.browserVideos.Save(ctx, u.ID, state); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RetryBrowserVideo(ctx, wf, id); err == nil {
		t.Fatal("unverified receipt retried")
	}
}

func TestBrowserPoolReviewRetryPinsAccountAndQuotesOnce(t *testing.T) {
	s, _, devices, billing := poolFixture(t, 2, 3)
	ctx := testWorkflowContext()
	wf, original := browserWorkflow(t, s, ctx, browserPoolDevice)
	j, worker := poolClaim(t, s, devices[0]["token"])
	rejectBrowserJob(t, s, worker, devices[0]["token"], j.ID, strings.Repeat("a", 64))
	if !billing.refunded[original] {
		t.Fatal("rejected run was not refunded")
	}
	id, err := s.RetryBrowserVideo(ctx, wf, original)
	if err != nil {
		t.Fatal(err)
	}
	for range 3 {
		if duplicate, err := s.RetryBrowserVideo(ctx, wf, original); err != nil || duplicate != id {
			t.Fatal(duplicate, err)
		}
	}
	if len(billing.quotes) != 2 || billing.refunded[id] {
		t.Fatal("duplicate or missing quote")
	}
	capable := domain.WithBrowserRetryCapability(context.Background())
	if next, err := s.ClaimBrowserVideo(capable, devices[1]["token"]); err != nil || next != nil {
		t.Fatal("retry moved accounts", next, err)
	}
	next, err := s.ClaimBrowserVideo(capable, devices[0]["token"])
	if err != nil || next == nil || next.ID != id || next.DeviceID != devices[0]["deviceId"] {
		t.Fatal(next, err)
	}
	worker = domain.WithBrowserAttempt(context.Background(), next.Attempt)
	if err := s.UpdateBrowserVideo(worker, devices[0]["token"], id, domain.BrowserVideoEvent{Phase: "attention", ErrorCode: "quota_exhausted"}); err != nil {
		t.Fatal(err)
	}
	state, _ := s.browserVideos.Load(ctx, 0)
	paused := state.Jobs[browserJobIndex(state, id, "")]
	if paused.Phase != "attention" || paused.DeviceID != devices[0]["deviceId"] {
		t.Fatal("pinned retry rotated", paused)
	}
}
