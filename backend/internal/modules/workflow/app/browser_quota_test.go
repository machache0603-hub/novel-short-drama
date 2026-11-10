package app

import (
	"context"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
)

func TestBrowserPoolQuotaUsesExplicitUpstreamFailure(t *testing.T) {
	for _, reason := range []string{"generation", "quota_exhausted"} {
		t.Run(reason, func(t *testing.T) {
			s, admin, devices, billing := poolFixture(t, 2, 1)
			user := testWorkflowContext()
			state, _ := s.browserVideos.Load(user, 0)
			day, reset := poolCalendar(time.Now())
			state.Devices[0].Pool.Day, state.Devices[0].Pool.Submitted = day, 100
			state.Devices[0].Pool.BlockedReason = "quota_exhausted"
			state.Devices[0].Pool.BlockedUntil = time.Now().Add(-time.Hour).Format(time.RFC3339)
			if err := s.saveBrowserState(user, 0, state); err != nil {
				t.Fatal(err)
			}
			_, id := browserWorkflow(t, s, user, "pool")
			_, worker := poolClaim(t, s, devices[0]["token"])
			poolEvent(t, s, worker, devices[0]["token"], id, "submitting", "")
			poolEvent(t, s, worker, devices[0]["token"], id, "submitting", "")
			poolEvent(t, s, worker, devices[0]["token"], id, "accepted", "")
			accepted, _ := s.BrowserPool(admin)
			if accepted.Accounts[0].QuotaStatus != "unknown" {
				t.Fatal("fresh acceptance must clear an expired quota marker")
			}
			poolEvent(t, s, worker, devices[0]["token"], id, "failed", reason)
			dto, err := s.BrowserPool(admin)
			if err != nil {
				t.Fatal(err)
			}
			a := dto.Accounts[0]
			if a.Submitted != 101 || a.Remaining != -1 {
				t.Fatal("statistics changed scheduling or counted twice", a)
			}
			wantStatus, next := "unknown", 0
			if reason == "quota_exhausted" {
				wantStatus, next = "exhausted", 1
				if a.BlockedUntil != reset.Format(time.RFC3339) {
					t.Fatal("quota cooldown must end next Beijing midnight", a)
				}
			} else if a.BlockedReason != "" {
				t.Fatal("generic failure marked account exhausted", a)
			}
			if a.QuotaStatus != wantStatus {
				t.Fatal(a)
			}
			_, second := browserWorkflow(t, s, user, "pool")
			job, _ := poolClaim(t, s, devices[next]["token"])
			if job.ID != second || job.ID == id || len(billing.quotes) != 2 {
				t.Fatal("must claim only the new request", job)
			}
			state, _ = s.browserVideos.Load(user, 0)
			if state.Jobs[0].Phase != "failed" || state.Jobs[0].DeviceID != devices[0]["deviceId"] {
				t.Fatal("original submission was reassigned")
			}
			if reason == "quota_exhausted" {
				after := reset.Add(time.Second)
				if poolBlocked(*state.Devices[0].Pool, after) || poolDTO(state, after).Accounts[0].QuotaStatus != "recheck" {
					t.Fatal("next day must allow fresh requests without claiming known remaining quota")
				}
			}
		})
	}
}

func TestPreparedQuotaKnownExhaustedGatesNewSubmissionsOnly(t *testing.T) {
	s, _, devices, _ := poolFixture(t, 1, 1)
	state, _ := s.browserVideos.Load(context.Background(), 0)
	now := time.Now()
	day, reset := poolCalendar(now)
	a := state.Devices[0].Pool
	a.Day, a.Submitted = day, 1000
	demand := map[string]int{"seedance-2.0-fast": 100}
	if !preparedPoolHasCapacity(state, demand, now) {
		t.Fatal("local count must not limit a full batch")
	}
	job := domain.BrowserVideoJob{DeviceID: devices[0]["deviceId"], Pool: true}
	if !batchSubmitCapacity(state, job) {
		t.Fatal("unconfirmed quota must not stop send permission")
	}
	a.BlockedReason, a.BlockedUntil = "quota_exhausted", reset.Format(time.RFC3339)
	if preparedPoolHasCapacity(state, demand, now) || batchSubmitCapacity(state, job) {
		t.Fatal("confirmed exhaustion must stop new preparations and already prepared sends")
	}
	state.Devices[0].HostSession.CheckedAt = reset.UnixMilli()
	if !preparedPoolHasCapacity(state, demand, reset.Add(time.Second)) {
		t.Fatal("quota block should expire next day")
	}
}
