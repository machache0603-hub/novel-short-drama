package app

import (
	"context"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
)

func acquireCanvasProfile(t *testing.T, s *service, token string, sequence uint64, capacity int) *domain.CanvasVideoSession {
	t.Helper()
	p, err := s.AcquireCanvasVideoProfile(domain.WithCanvasClient(context.Background(), "0.1.6", 1), token, domain.CanvasVideoProfileRequest{RequestID: randHex(16), Sequence: sequence, Capacity: capacity})
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestCanvasProfilesLegacyUnknownIntentStaysOnOriginalStorage(t *testing.T) {
	s, owner, token, _, _, legacy := canvasBatchFixture(t, 4)
	original := canvasNext(t, s, token, &legacy)
	checkpoint := canvasGrantSubmit(t, s, token, legacy, original)
	u, _ := workflowUser(owner)
	s.canvasAccount(1).mu.Lock()
	state, err := s.canvasVideos.Load(owner, u.ID)
	if err != nil {
		s.canvasAccount(1).mu.Unlock()
		t.Fatal(err)
	}
	state.Sessions = nil
	for i := range state.Jobs {
		if state.Jobs[i].ID == original.ID {
			state.Jobs[i].SessionID = ""
			state.Jobs[i].WorkerID = ""
		}
	}
	err = s.canvasVideos.Save(owner, u.ID, state)
	s.canvasAccount(1).mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	profile := acquireCanvasProfile(t, s, token, 1, 2)
	other := canvasClaimRequest()
	other.SessionID = profile.ID
	if got := canvasNext(t, s, token, &other); got == nil || got.ID == original.ID {
		t.Fatal("pool adopted an old unknown write", got)
	}
	legacy.RequestID = randHex(16)
	legacy.RecoverOnly = true
	legacy.RecoverJobIDs = []string{original.ID}
	got, err := s.ClaimCanvasVideoNext(canvasSchedulerContext(legacy), token, legacy)
	if err != nil || got == nil || got.ID != original.ID || got.SessionID != legacy.SessionID || got.Checkpoint.RequestID != checkpoint.RequestID {
		t.Fatal(got, err)
	}
	legacy.RequestID = randHex(16)
	legacy.RecoverJobIDs = nil
	legacy.Active = []string{original.ID}
	if got, err = s.ClaimCanvasVideoNext(canvasSchedulerContext(legacy), token, legacy); err != nil || got != nil {
		t.Fatal("recovery claimed a new queued task", got, err)
	}
}

func TestCanvasProfilesIdleHeartbeatPreservesOnlineDeviceWithoutNewAllocation(t *testing.T) {
	s, owner, token, device := canvasFixture(t, "electron")
	u, _ := workflowUser(owner)
	state, err := s.canvasVideos.Load(owner, u.ID)
	if err != nil {
		t.Fatal(err)
	}
	for i := range state.Devices {
		if state.Devices[i].ID == device {
			state.Devices[i].LastSeen = time.Now().Add(-time.Hour)
		}
	}
	if err = s.canvasVideos.Save(owner, u.ID, state); err != nil {
		t.Fatal(err)
	}
	pool, err := s.CanvasVideoProfiles(domain.WithCanvasClient(context.Background(), "0.1.6", 1), token)
	if err != nil || len(pool.Sessions) != 0 || pool.Sequence != 0 {
		t.Fatal(pool, err)
	}
	state, err = s.canvasVideos.Load(owner, u.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range state.Devices {
		if d.ID == device && (time.Since(d.LastSeen) > time.Minute || d.Version != "0.1.6" || d.SchedulerVersion != 2) {
			t.Fatal("idle engine went offline", d)
		}
	}
	if len(state.Jobs) != 0 || len(state.Sessions) != 0 {
		t.Fatal("heartbeat created a task or profile")
	}
	if err := s.checkCanvasBatchDevice(owner, "canvas-protocol:"+device+":seedance-2.0-fast"); err != nil {
		t.Fatal("profile-pool capability must retain batch admission", err)
	}
}

func TestCanvasProfilesDistinctSessionsPreserveOriginalPendingJobs(t *testing.T) {
	s, _, token, _, _, _ := canvasBatchFixture(t, 30)
	first := acquireCanvasProfile(t, s, token, 1, 3)
	req := canvasClaimRequest()
	req.SessionID = first.ID
	a := canvasNext(t, s, token, &req)
	b := canvasNext(t, s, token, &req, a.ID)
	canvasGrantSubmit(t, s, token, req, a)
	canvasGrantSubmit(t, s, token, req, b)
	if third := canvasNext(t, s, token, &req, a.ID, b.ID); third != nil {
		t.Fatal("retired original profile received another task")
	}
	second := acquireCanvasProfile(t, s, token, 2, 3)
	if first.ID == second.ID {
		t.Fatal("physical profiles must have different identities")
	}
	other := canvasClaimRequest()
	other.SessionID = second.ID
	c := canvasNext(t, s, token, &other)
	if c == nil || c.SessionID != second.ID || c.ID == a.ID || c.ID == b.ID {
		t.Fatal("old task was migrated", c)
	}
	latest, err := s.CanvasVideoJob(canvasSchedulerContext(req), token, a.ID)
	if err != nil || latest.SessionID != first.ID || latest.Checkpoint.RequestID != "request-"+a.ID {
		t.Fatal("original identity changed", latest, err)
	}
	if permit, err := s.CleanupCanvasVideoProfile(context.Background(), token, first.ID, false); err != nil || permit["allowed"] != false {
		t.Fatal("unknown submissions were allowed to clear", permit, err)
	}
}

func TestCanvasProfilesCapacitySequenceAndReplay(t *testing.T) {
	s, _, token, _, _, _ := canvasBatchFixture(t, 10)
	req := domain.CanvasVideoProfileRequest{RequestID: randHex(16), Sequence: 1, Capacity: 2}
	one, err := s.AcquireCanvasVideoProfile(context.Background(), token, req)
	if err != nil || one == nil {
		t.Fatal(one, err)
	}
	again, err := s.AcquireCanvasVideoProfile(context.Background(), token, req)
	if err != nil || again.ID != one.ID {
		t.Fatal("allocation was repeated", again, err)
	}
	if p := acquireCanvasProfile(t, s, token, 2, 2); p == nil {
		t.Fatal("second slot missing")
	}
	if p := acquireCanvasProfile(t, s, token, 3, 2); p != nil {
		t.Fatal("physical profile bound exceeded", p)
	}
	req.RequestID = randHex(16)
	if _, err = s.AcquireCanvasVideoProfile(context.Background(), token, req); err == nil {
		t.Fatal("old serial created another profile")
	}
	if _, err = s.AcquireCanvasVideoProfile(context.Background(), "invalid", domain.CanvasVideoProfileRequest{RequestID: randHex(16), Sequence: 3, Capacity: 16}); err == nil {
		t.Fatal("unauthenticated profile creation")
	}
}

func TestCanvasProfilesCleanupRequiresConfirmedTerminalReceipts(t *testing.T) {
	s, owner, token, _, _, _ := canvasBatchFixture(t, 3)
	p := acquireCanvasProfile(t, s, token, 1, 1)
	req := canvasClaimRequest()
	req.SessionID = p.ID
	a := canvasNext(t, s, token, &req)
	b := canvasNext(t, s, token, &req, a.ID)
	canvasGrantSubmit(t, s, token, req, a)
	canvasGrantSubmit(t, s, token, req, b)
	s.canvasAccount(1).mu.Lock()
	u, _ := workflowUser(owner)
	state, err := s.canvasVideos.Load(owner, u.ID)
	if err != nil {
		s.canvasAccount(1).mu.Unlock()
		t.Fatal(err)
	}
	for i := range state.Jobs {
		j := &state.Jobs[i]
		if j.SessionID == p.ID {
			j.Phase, j.Submission, j.Published = "failed", "rejected", true
			j.Checkpoint.Submission = "rejected"
		}
	}
	err = s.saveCanvasState(owner, u.ID, state)
	s.canvasAccount(1).mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.CleanupCanvasVideoProfile(context.Background(), token, p.ID, true); err == nil {
		t.Fatal("cleanup acknowledged without prior permission")
	}
	permit, err := s.CleanupCanvasVideoProfile(context.Background(), token, p.ID, false)
	if err != nil || permit["allowed"] != true {
		t.Fatal(permit, err)
	}
	if _, err = s.ClaimCanvasVideoNext(canvasSchedulerContext(req), token, req); err == nil {
		t.Fatal("cleaning profile resumed claiming")
	}
	closed, err := s.CleanupCanvasVideoProfile(context.Background(), token, p.ID, true)
	if err != nil || closed["closed"] != true {
		t.Fatal(closed, err)
	}
	if next := acquireCanvasProfile(t, s, token, 2, 1); next == nil || next.ID == p.ID {
		t.Fatal("cleaned slot did not get a distinct configuration")
	}
}
