package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"context"
	"testing"
	"time"
)

func TestHostedSelectionRotatesQuotaButPinsUncertainTask(t *testing.T) {
	now := time.Now()
	device := func(id string, p int) domain.BrowserVideoDevice {
		return domain.BrowserVideoDevice{ID: id, Hosted: true, HostProvisioned: true, HostSession: domain.HostedSession{Status: "valid", CheckedAt: now.UnixMilli()}, LastSeen: now, Pool: &domain.BrowserPoolAccount{Enabled: true, Priority: p, DailyLimit: 2, Models: []string{"seedance-2.0-fast"}}}
	}
	s := domain.BrowserVideoState{Pool: &domain.BrowserPoolSettings{Enabled: true, Concurrency: 1}, Devices: []domain.BrowserVideoDevice{device("a", 0), device("b", 1)}, Jobs: []domain.BrowserVideoJob{{ID: "new", Phase: "queued", Model: "seedance-2.0-fast"}}}
	if got := desiredHosted(s, now); got != "a" {
		t.Fatal(got)
	}
	s.Devices[0].Pool.Day, _ = poolCalendar(now)
	s.Devices[0].Pool.Submitted = 2
	if got := desiredHosted(s, now); got != "a" {
		t.Fatal("local count must not block the browser", got)
	}
	s.Devices[0].Pool.BlockedReason = "quota_exhausted"
	_, reset := poolCalendar(now)
	s.Devices[0].Pool.BlockedUntil = reset.Format(time.RFC3339)
	if got := desiredHosted(s, now); got != "b" {
		t.Fatal("quota did not rotate", got)
	}
	s.Jobs = append(s.Jobs, domain.BrowserVideoJob{ID: "uncertain", DeviceID: "a", Phase: "attention", SubmissionStarted: true})
	if got := desiredHosted(s, now); got != "a" {
		t.Fatal("paused task must retain original browser", got)
	}
	s.Jobs = s.Jobs[:1]
	s.Devices[1].HostControlUntil = now.Add(time.Minute)
	if got := desiredHosted(s, now); got != "" {
		t.Fatal("manual login must not receive new task", got)
	}
}

func TestHostedSwitchExcludesStaleAndLocalPoolBrowsers(t *testing.T) {
	now := time.Now()
	s := domain.BrowserVideoState{Pool: &domain.BrowserPoolSettings{Enabled: true, Concurrency: 1}, Devices: []domain.BrowserVideoDevice{
		{ID: "hosted", Hosted: true, HostProvisioned: true, HostSession: domain.HostedSession{Status: "valid", CheckedAt: now.UnixMilli()}, LastSeen: now, HostSwitchUntil: now.Add(time.Minute), Pool: &domain.BrowserPoolAccount{Enabled: true, Priority: 0, DailyLimit: 5, Models: []string{"seedance-2.0-fast"}}},
		{ID: "local", LastSeen: now, Pool: &domain.BrowserPoolAccount{Enabled: true, Priority: 1, DailyLimit: 5, Models: []string{"seedance-2.0-fast"}}},
	}}
	if got := poolCandidate(s, "seedance-2.0-fast", now); got != "" {
		t.Fatal("computer pool must not receive website tasks", got)
	}
	s.Devices[0].HostSwitchUntil = time.Time{}
	if got := poolCandidate(s, "seedance-2.0-fast", now); got != "hosted" {
		t.Fatal(got)
	}
	s.Devices[0].HostProvisioned = false
	if got := poolCandidate(s, "seedance-2.0-fast", now); got != "" {
		t.Fatal("uninitialized browser must not claim", got)
	}
	s.Devices[0].HostProvisioned = true
	s.Devices[0].LastSeen = time.Time{}
	s.Devices[0].Pool.BlockedReason = "login"
	if got := poolDTO(s, now).Accounts[0].Status; got == "按需启动" {
		t.Fatal("offline browser hid required login")
	}
}

func TestHostedManagementRequiresWritableAdmin(t *testing.T) {
	s := newTestService(t)
	user := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "user"})
	if _, err := s.BrowserHostStatus(user); err == nil {
		t.Fatal("ordinary user read host status")
	}
	if _, err := s.CreateHostedAccount(user, domain.HostedAccountRequest{}); err == nil {
		t.Fatal("ordinary user created browser")
	}
	if _, err := s.HostedAccountAction(user, "a", "open", domain.HostedControl{}); err == nil {
		t.Fatal("ordinary user opened desktop")
	}
	if _, _, err := s.BrowserHostDesktop(user, "a"); err == nil {
		t.Fatal("ordinary user accessed desktop")
	}
	admin := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 9, Role: "admin"})
	readonly := ctxutil.WithReadOnly(admin, true)
	if _, _, err := s.BrowserHostDesktop(readonly, "a"); err == nil {
		t.Fatal("read-only administrator accessed desktop")
	}
	if _, err := s.CreateHostedAccount(readonly, domain.HostedAccountRequest{}); err == nil {
		t.Fatal("read-only administrator created browser")
	}
	st, err := s.BrowserHostStatus(admin)
	if err != nil || st.Enabled {
		t.Fatal(st, err)
	}
}
