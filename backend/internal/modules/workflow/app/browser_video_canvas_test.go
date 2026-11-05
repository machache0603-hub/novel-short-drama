package app

import (
	"context"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
)

func TestBrowserCanvasPersistsAcrossRestartAndStaysSeparateFromSubmission(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	root := t.TempDir()
	s.browserVideos = repository.NewBrowserVideoStore(root, nil)
	// Pair again against the durable store used by both service instances.
	p, _ := s.BrowserPairing(ctx)
	paired, err := s.BrowserPair(ctx, p.Code, "保存的账号")
	if err != nil {
		t.Fatal(err)
	}
	token, device = paired["token"], paired["deviceId"]
	wf, id := browserWorkflow(t, s, ctx, device)
	job, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil || job.CanvasCache == nil || job.CanvasCache.Revision != 0 {
		t.Fatal(job, err)
	}
	req := domain.BrowserVideoCanvasUpdate{JobID: id, URL: "https://www.doubao.com/chat/38451420067514626"}
	cache, err := s.UpdateBrowserCanvas(ctx, token, req)
	if err != nil || cache.Revision != 1 || cache.UpdatedAt == "" {
		t.Fatal(cache, err)
	}
	if repeated, err := s.UpdateBrowserCanvas(ctx, token, req); err != nil || repeated != cache {
		t.Fatal(repeated, err)
	}
	restarted := newTestService(t)
	restarted.browserVideos = repository.NewBrowserVideoStore(root, nil)
	restarted.repo = s.repo
	job, err = restarted.ClaimBrowserVideo(ctx, token)
	if err != nil || *job.CanvasCache != cache || job.SessionURL != "" || job.SubmissionStarted || job.Phase != "preparing" {
		t.Fatal(job, err)
	}
	devices, err := restarted.BrowserDevices(ctx)
	if err != nil || len(devices) != 1 || devices[0].CanvasCache != cache || devices[0].TokenHash != "" {
		t.Fatal(devices, err)
	}
	u, _ := workflowUser(ctx)
	stored, _ := restarted.browserVideos.Load(ctx, u.ID)
	if stored.Jobs[0].CanvasCache != nil {
		t.Fatal("claim cache must not become a stale job snapshot")
	}
	if err := restarted.StopRun(ctx, wf, id); err != nil {
		t.Fatal(err)
	}
	_, nextID := browserWorkflow(t, restarted, ctx, device)
	next, err := restarted.ClaimBrowserVideo(ctx, token)
	if err != nil || next.ID != nextID || *next.CanvasCache != cache {
		t.Fatal(next, err)
	}
}

func TestBrowserCanvasRevisionIsolationAndValidation(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	_, id := browserWorkflow(t, s, ctx, device)
	if _, err := s.ClaimBrowserVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	req := domain.BrowserVideoCanvasUpdate{JobID: id, URL: "https://www.doubao.com/chat/123"}
	for _, url := range []string{"http://www.doubao.com/chat/123", "https://evil.example/chat/123", "https://www.doubao.com.evil/chat/123", "https://user@www.doubao.com/chat/123", "https://www.doubao.com:443/chat/123", "https://www.doubao.com/chat/123?q=x", "https://www.doubao.com/chat/123#x", "https://www.doubao.com/chat/%31", "https://www.doubao.com/chat/create-video", "https://www.doubao.com/chat/", "https://www.doubao.com/chat/123\n", "https://www.doubao.com/chat/" + strings.Repeat("1", 65)} {
		bad := req
		bad.URL = url
		if _, err := s.UpdateBrowserCanvas(ctx, token, bad); err == nil {
			t.Fatalf("accepted invalid URL %q", url)
		}
	}
	if _, err := s.UpdateBrowserCanvas(ctxutil.WithReadOnly(ctx, true), token, req); err == nil {
		t.Fatal("read-only cache write")
	}
	if _, err := s.UpdateBrowserCanvas(ctx, token+"forged", req); err == nil {
		t.Fatal("forged token")
	}
	for _, ownerCtx := range []context.Context{ctx, ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 987})} {
		p, err := s.BrowserPairing(ownerCtx)
		if err != nil {
			t.Fatal(err)
		}
		paired, err := s.BrowserPair(ownerCtx, p.Code, "另一个连接")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.UpdateBrowserCanvas(ownerCtx, paired["token"], req); err == nil {
			t.Fatal("cross-connection write")
		}
		devices, _ := s.BrowserDevices(ownerCtx)
		for _, d := range devices {
			if d.CanvasCache.URL != "" {
				t.Fatal("cross-connection cache leaked")
			}
		}
	}
	first, err := s.UpdateBrowserCanvas(ctx, token, req)
	if err != nil {
		t.Fatal(err)
	}
	req.URL = "https://www.doubao.com/chat/456"
	if _, err := s.UpdateBrowserCanvas(ctx, token, req); err == nil {
		t.Fatal("stale write accepted")
	}
	req.ExpectedRevision = first.Revision
	second, err := s.UpdateBrowserCanvas(ctx, token, req)
	if err != nil || second.Revision != 2 {
		t.Fatal(second, err)
	}
	req.URL = ""
	if _, err := s.UpdateBrowserCanvas(ctx, token, req); err == nil {
		t.Fatal("stale invalidation accepted")
	}
	req.ExpectedRevision = second.Revision
	cleared, err := s.UpdateBrowserCanvas(ctx, token, req)
	if err != nil || cleared.URL != "" || cleared.Revision != 3 {
		t.Fatal(cleared, err)
	}
	if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "submitting"}); err != nil {
		t.Fatal(err)
	}
	req.URL = first.URL
	req.ExpectedRevision = cleared.Revision
	if _, err := s.UpdateBrowserCanvas(ctx, token, req); err == nil {
		t.Fatal("cache changed after submission")
	}
}
