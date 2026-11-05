package app

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
)

func TestBrowserUsageProgressQueuePauseAndPublication(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	enableUsage(t, s)
	u, _ := workflowUser(ctx)
	_, first := browserWorkflow(t, s, ctx, device)
	wf2, second := browserWorkflow(t, s, ctx, device)
	read := func(id string) domain.UsageRecord {
		t.Helper()
		r, err := s.usage.Get(ctx, browserUsageID(u.ID, id))
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	a, b := read(first), read(second)
	if a.Progress.Queue.Position != 1 || b.Progress.Queue.Position != 2 || b.Progress.Queue.Total != 2 {
		t.Fatal(a.Progress, b.Progress)
	}
	job, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil {
		t.Fatal(err)
	}
	if job.UsageRecord != nil {
		t.Fatal("worker claim leaked server audit")
	}
	if r := read(first); r.Status != "running" || r.Progress.Percent == nil || *r.Progress.Percent != 5 || r.StartedAt == "" {
		t.Fatal(r)
	}
	if r := read(second); r.Progress.Queue.Position != 1 || r.Progress.Queue.Total != 1 {
		t.Fatal(r.Progress)
	}
	if err := s.UpdateBrowserVideo(ctx, token, first, domain.BrowserVideoEvent{Phase: "attention", ErrorCode: "canvas_adapter"}); err != nil {
		t.Fatal(err)
	}
	r := read(first)
	if r.Status != "paused" || r.Progress.Percent != nil || r.Browser.SubmissionStarted || r.Usage != nil || r.WalletTracked || r.ExecutionMode != "personal_browser" || !strings.Contains(r.Error, "尚未接通") {
		t.Fatal(r)
	}
	eventCount := len(r.Events)
	for range 3 {
		if _, err := s.ClaimBrowserVideo(ctx, token); err != nil {
			t.Fatal(err)
		}
		if err := s.reconcileBrowserUsage(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if len(read(first).Events) != eventCount {
		t.Fatal("heartbeat duplicated progress events")
	}
	for _, event := range []domain.BrowserVideoEvent{{Phase: "preparing"}, {Phase: "submitting"}, {Phase: "accepted", SessionURL: "https://www.doubao.com/chat/123456"}, {Phase: "generating"}, {Phase: "downloading"}} {
		if err := s.UpdateBrowserVideo(ctx, token, first, event); err != nil {
			t.Fatal(err)
		}
	}
	if r := read(first); !r.Browser.SubmissionStarted || *r.Progress.Percent != 80 {
		t.Fatal(r)
	}
	s.assetSink = &externalTestAssets{files: map[string]AssetFile{}}
	if err := s.CompleteBrowserVideo(ctx, token, first, []byte("\x00\x00\x00\x18ftypisom\x00\x00\x00\x00isom")); err != nil {
		t.Fatal(err)
	}
	r = read(first)
	if r.Status != "succeeded" || *r.Progress.Percent != 100 || r.FinishedAt == "" {
		t.Fatal(r)
	}
	if err := s.StopRun(ctx, wf2, second); err != nil {
		t.Fatal(err)
	}
	if r := read(second); r.Status != "cancelled" || r.Progress.Percent != nil {
		t.Fatal(r)
	}
	if len(usageList(t, s)) != 2 {
		t.Fatal("duplicate audit records")
	}
}

func TestBrowserUsageBackfillRepairAndAdminOnly(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	u, _ := workflowUser(ctx)
	_, id := browserWorkflow(t, s, ctx, device)
	if _, err := s.ClaimBrowserVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "attention", ErrorCode: "page_changed"}); err != nil {
		t.Fatal(err)
	}
	state, err := s.browserVideos.Load(ctx, u.ID)
	if err != nil {
		t.Fatal(err)
	}
	state.Jobs[0].UsageRecord = nil // Simulate a task created by the old extension/server.
	if err := s.browserVideos.Save(ctx, u.ID, state); err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	s.usage, err = repository.NewUsageStore(ctx, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	(&Module{svc: s}).registerUsageAdminRoutes(mux)
	for _, tc := range []struct {
		role string
		code int
	}{{"", 401}, {"user", 403}, {"admin", 200}} {
		req := httptest.NewRequest("GET", "/api/admin/usage-records?status=paused&q=37", nil)
		if tc.role != "" {
			req = req.WithContext(ctxutil.WithCurrentUser(req.Context(), ctxutil.User{ID: 999, Role: tc.role}))
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, req)
		if w.Code != tc.code {
			t.Fatal(tc, w.Code, w.Body.String())
		}
		if tc.role == "admin" {
			var envelope struct{ Data domain.UsagePage }
			if err := json.Unmarshal(w.Body.Bytes(), &envelope); err != nil {
				t.Fatal(err)
			}
			if len(envelope.Data.List) != 1 || envelope.Data.List[0].Status != "paused" {
				t.Fatal(w.Body.String())
			}
			for _, secret := range []string{token, "tokenHash", "sessionUrl", state.Jobs[0].Prompt} {
				if secret != "" && strings.Contains(w.Body.String(), secret) {
					t.Fatal("sensitive task data in audit", secret)
				}
			}
		}
	}
	r, err := s.usage.Get(ctx, browserUsageID(u.ID, id))
	if err != nil || !r.Historical || r.StartedAt != "" || len(r.Events) != 1 {
		t.Fatal(r, err)
	}
	// The browser checkpoint restores a lost audit projection, without retrying
	// the actual browser submission or changing its phase.
	if err := os.Remove(filepath.Join(root, r.ID+".json")); err != nil {
		t.Fatal(err)
	}
	if err := s.reconcileBrowserUsage(ctx); err != nil {
		t.Fatal(err)
	}
	restored, err := s.usage.Get(ctx, r.ID)
	if err != nil || len(restored.Events) != 1 {
		t.Fatal(restored, err)
	}
	if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "preparing"}); err != nil {
		t.Fatal(err)
	}
	// A service restart preserves browser-owned running records, not interrupted.
	restarted, err := repository.NewUsageStore(context.Background(), root, nil, r.ID)
	if err != nil {
		t.Fatal(err)
	}
	s.usage = restarted
	if err := s.reconcileBrowserUsage(ctx); err != nil {
		t.Fatal(err)
	}
	if r, err := s.usage.Get(ctx, r.ID); err != nil || r.Status != "running" {
		t.Fatal(r, err)
	}
	if j, err := s.ClaimBrowserVideo(ctx, token); err != nil || j.SubmissionStarted {
		t.Fatal(j, err)
	}
}

func TestBrowserUsageFailureDoesNotRejectAcceptedJob(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	root := filepath.Join(t.TempDir(), "usage")
	var err error
	s.usage, err = repository.NewUsageStore(ctx, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(root); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(root, []byte("temporarily unavailable"), 0600); err != nil {
		t.Fatal(err)
	}
	_, id := browserWorkflow(t, s, ctx, device)
	j, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil || j.ID != id {
		t.Fatal(j, err)
	}
	if err := os.Remove(root); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(root, 0700); err != nil {
		t.Fatal(err)
	}
	if err := s.reconcileBrowserUsage(ctx); err != nil {
		t.Fatal(err)
	}
	rows := usageList(t, s)
	if len(rows) != 1 || rows[0].RunID != id || rows[0].Status != "running" {
		t.Fatal(rows)
	}
	record, err := s.usage.Get(ctx, rows[0].ID)
	if err != nil || len(record.Events) != 2 {
		t.Fatal(record, err)
	}
}
