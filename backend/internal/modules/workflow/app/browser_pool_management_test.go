package app

import (
	"context"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
)

func TestBrowserPoolStatisticsSurvivePruningAndUseStableAccountIDs(t *testing.T) {
	s, admin, devices, _ := poolFixture(t, 2, 5)
	var err error
	s.usage, err = repository.NewUsageStore(admin, t.TempDir(), nil)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 11, 8, 16, 0, 0, 0, time.UTC) // Beijing Nov 9 midnight.
	state, _ := s.browserVideos.Load(admin, 0)
	a, b := devices[0]["deviceId"], devices[1]["deviceId"]
	state.Devices[1].Name = state.Devices[0].Name // Never attribute by account name.
	add := func(id, connection, finished, status, mode string) {
		r := domain.UsageRecord{ID: id, Kind: "video", Status: status, ExecutionMode: mode, CreatedAt: now.AddDate(0, -2, 0).Format(time.RFC3339), FinishedAt: finished, Browser: &domain.BrowserUsage{ConnectionID: connection, ConnectionName: state.Devices[0].Name}}
		if err := s.usage.Save(admin, r); err != nil {
			t.Fatal(err)
		}
	}
	add("ur_old_submission", a, now.Format(time.RFC3339), "succeeded", "pool_browser")
	add("ur_boundary", a, "2026-10-10T16:00:00Z", "succeeded", "pool_browser")
	add("ur_outside", a, "2026-10-10T15:59:59Z", "succeeded", "pool_browser")
	add("ur_future", a, now.Add(time.Second).Format(time.RFC3339), "succeeded", "pool_browser")
	add("ur_failed", a, now.Format(time.RFC3339), "failed", "pool_browser")
	add("ur_personal", a, now.Format(time.RFC3339), "succeeded", "personal_browser")
	add("ur_unknown", "", now.Format(time.RFC3339), "succeeded", "pool_browser")
	add("ur_other", b, now.Add(-time.Second).Format(time.RFC3339), "succeeded", "pool_browser")
	job := domain.BrowserVideoJob{ID: "br_restored", OwnerID: 9, Pool: true, DeviceID: a, Phase: "done", Published: true, ResultAssetID: "asset", Run: domain.RunDTO{FinishedAt: now.Format(time.RFC3339)}}
	add(browserUsageID(job.OwnerID, job.ID), "", now.Format(time.RFC3339), "succeeded", "pool_browser")
	state.Jobs = []domain.BrowserVideoJob{job}
	check := func() {
		out := poolDTO(state, now)
		s.browserPoolStatistics(admin, state, now, &out)
		if out.StatisticsError != "" || out.UnattributedSuccesses != 1 || out.StatisticsSince != "2026-10-11T00:00:00+08:00" {
			t.Fatalf("unexpected window: %+v", out)
		}
		if got := out.Accounts[0].Statistics; got.Succeeded30Days != 3 || got.SucceededToday != 2 || got.LastSucceededAt != now.Format(time.RFC3339) {
			t.Fatalf("wrong counts: %+v", got)
		}
		if got := out.Accounts[1].Statistics; got.Succeeded30Days != 1 || got.SucceededToday != 0 {
			t.Fatalf("cross-account/date leak: %+v", got)
		}
	}
	check()
	r := browserUsageRecord(admin, 0, job, state)
	if r.Browser.ConnectionID != a {
		t.Fatal("missing stable identity")
	}
	if err = s.usage.Save(admin, r); err != nil {
		t.Fatal(err)
	}
	state.Jobs = nil // Pruning does not reset the month or double count.
	check()
	ctx, cancel := context.WithCancel(admin)
	cancel()
	out := poolDTO(state, now)
	s.browserPoolStatistics(ctx, state, now, &out)
	if out.StatisticsError == "" || out.Accounts[0].Statistics != nil {
		t.Fatal("statistics failure falsely displayed as zero")
	}
}

func TestBrowserPoolRemovalIsAuthorizedAndKeepsPendingCleanupVisible(t *testing.T) {
	s, admin, devices, _ := poolFixture(t, 1, 5)
	id := devices[0]["deviceId"]
	for _, ctx := range []context.Context{testWorkflowContext(), ctxutil.WithReadOnly(admin, true)} {
		if _, err := s.BrowserPoolAccountAction(ctx, id, "remove"); err == nil {
			t.Fatal("unauthorized deletion")
		}
	}
	state, _ := s.browserVideos.Load(admin, 0)
	for _, phase := range []string{"queued", "preparing", "generating", "downloading", "attention", "done"} {
		state.Jobs = []domain.BrowserVideoJob{{ID: "pending", DeviceID: id, Phase: phase}}
		if err := s.browserVideos.Save(admin, 0, state); err != nil {
			t.Fatal(err)
		}
		if _, err := s.BrowserPoolAccountAction(admin, id, "remove"); err == nil {
			t.Fatal("deleted unfinished/unpublished job", phase)
		}
	}
	state.Jobs = []domain.BrowserVideoJob{{ID: "past", DeviceID: id, Phase: "done", Published: true, ResultAssetID: "keep"}}
	state.Devices[0].HostControlUntil = time.Now().Add(time.Minute)
	_ = s.browserVideos.Save(admin, 0, state)
	if _, err := s.BrowserPoolAccountAction(admin, id, "remove"); err == nil {
		t.Fatal("deleted active management window")
	}
	state.Devices[0].HostControlUntil = time.Time{}
	_ = s.browserVideos.Save(admin, 0, state)
	out, err := s.BrowserPoolAccountAction(admin, id, "remove")
	if err != nil || len(out.Accounts) != 1 || !out.Accounts[0].RemovalPending || out.Accounts[0].Enabled {
		t.Fatalf("pending cleanup not exposed: %+v %v", out, err)
	}
	state, _ = s.browserVideos.Load(admin, 0)
	if !state.Devices[0].Revoked || state.Devices[0].TokenHash != "" || state.Devices[0].CanvasCache.URL != "" || len(state.Jobs) != 1 || state.Jobs[0].ResultAssetID != "keep" {
		t.Fatal("revocation/history persistence failed")
	}
	if poolCandidate(state, "seedance-2.0-fast", time.Now()) != "" || desiredHosted(state, time.Now()) != "" || nextHostedCheck(state, time.Now()) != "" {
		t.Fatal("removing account still dispatched")
	}
	if _, err = s.BrowserPoolAccountAction(admin, id, "resume"); err == nil {
		t.Fatal("revived pending removal")
	}
	if _, err = s.BrowserPoolAccountAction(admin, id, "remove"); err != nil {
		t.Fatal("pending delete is not retryable", err)
	}
	state.Devices[0].Hosted = false // Legacy computer profiles need no remote cleanup.
	_ = s.browserVideos.Save(admin, 0, state)
	out, err = s.BrowserPoolAccountAction(admin, id, "remove")
	if err != nil || len(out.Accounts) != 0 {
		t.Fatal("final deletion failed", err)
	}
	if _, err = s.BrowserPoolAccountAction(admin, id, "remove"); err != nil {
		t.Fatal("delete replay is not idempotent", err)
	}
	state, _ = s.browserVideos.Load(admin, 0)
	if len(state.Jobs) != 1 {
		t.Fatal("deleted task history")
	}
}
