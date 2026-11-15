package app

import (
	"encoding/json"
	"fmt"
	"reflect"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

func TestCanvasSpeedupAccountLockDoesNotBlockOtherOwner(t *testing.T) {
	s, owner, _, _ := canvasFixture(t, "electron")
	other := ctxutil.WithCurrentUser(owner, ctxutil.User{ID: 2})
	pair, err := s.CanvasVideoPairing(other)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.PairCanvasVideo(other, pair.Code, "secondary", "chrome", "0.1.17"); err != nil {
		t.Fatal(err)
	}
	locked := &s.canvasAccount(1).mu
	locked.Lock()
	defer locked.Unlock()
	done := make(chan error, 1)
	go func() {
		values, err := s.CanvasVideoDevices(other)
		if err == nil && len(values) != 1 {
			err = fmt.Errorf("wrong other account devices")
		}
		done <- err
	}()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("other owner blocked by account 1")
	}
}

func TestCanvasSpeedupForgedOwnerTokensDoNotGrowLockTable(t *testing.T) {
	s, ctx, _, _ := canvasFixture(t, "chrome")
	for owner := 200; owner < 240; owner++ {
		if _, err := s.CanvasVideoJob(ctx, fmt.Sprintf("cv.%d.invalid.invalid", owner), "cv_missing"); err == nil {
			t.Fatal("forged token accepted")
		}
	}
	count := 0
	s.canvasAccounts.Range(func(key, value any) bool { count++; return true })
	if count > 2 {
		t.Fatal("untrusted owners allocated locks", count)
	}
}

func TestCanvasSpeedupSingleReadWriteAndIdenticalEventNoWrite(t *testing.T) {
	s, owner, token, device := canvasFixture(t, "electron")
	enableUsage(t, s)
	_, id := canvasWorkflow(t, s, owner, device)
	if _, err := s.ClaimCanvasVideo(owner, token); err != nil {
		t.Fatal(err)
	}
	cp := &domain.CanvasVideoCheckpoint{SchemaVersion: 1, JobID: id, Attempt: 1, Phase: "preparing", Stage: "create_intent", Submission: "none", DeadlineAt: time.Now().Add(20 * time.Minute).UnixMilli()}
	event := domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: cp}
	for n := 0; n < 2; n++ {
		metrics := &domain.CanvasRequestTiming{}
		ctx := domain.WithCanvasRequestTiming(domain.WithCanvasAttempt(owner, 1), metrics)
		before := s.canvasVideos.Version(1)
		if err := s.UpdateCanvasVideo(ctx, token, id, event); err != nil {
			t.Fatal(err)
		}
		waitCanvasUsage(t, s)
		want := int64(1 - n)
		if metrics.ReadCount.Load() != 1 || metrics.WriteCount.Load() != want || s.canvasVideos.Version(1)-before != uint64(want) {
			t.Fatalf("event %d read=%d write=%d version=%d", n, metrics.ReadCount.Load(), metrics.WriteCount.Load(), s.canvasVideos.Version(1)-before)
		}
	}
	record := canvasUsageRead(t, s, owner, id)
	if record.Canvas == nil || record.Canvas.CheckpointStage != "create_intent" {
		t.Fatal(record)
	}
}

func TestCanvasSpeedupEmptyClaimKeepsOnlineWithoutWriting(t *testing.T) {
	s, owner, token, _ := canvasFixture(t, "chrome")
	before, _ := s.canvasVideos.Load(owner, 1)
	for n := 0; n < 2; n++ {
		metrics := &domain.CanvasRequestTiming{}
		ctx := domain.WithCanvasRequestTiming(owner, metrics)
		if job, err := s.ClaimCanvasVideo(ctx, token); err != nil || job != nil {
			t.Fatal(job, err)
		}
		if metrics.ReadCount.Load() != 1 || metrics.WriteCount.Load() != 0 {
			t.Fatal(metrics.ReadCount.Load(), metrics.WriteCount.Load())
		}
	}
	after, _ := s.canvasVideos.Load(owner, 1)
	if !reflect.DeepEqual(before, after) {
		t.Fatal("idle claim persisted heartbeat")
	}
	devices, err := s.CanvasVideoDevices(owner)
	if err != nil || !devices[0].LastSeen.After(before.Devices[0].LastSeen) {
		t.Fatal(devices, err)
	}
}

func TestCanvasSpeedupIdleClaimNextReadsOnceAndWritesOnlyInitialBinding(t *testing.T) {
	s, _, token, _ := canvasFixture(t, "electron")
	req := canvasClaimRequest()
	for n := 0; n < 3; n++ {
		req.RequestID = randHex(16)
		metrics := &domain.CanvasRequestTiming{}
		ctx := domain.WithCanvasRequestTiming(canvasSchedulerContext(req), metrics)
		if result, err := s.ClaimCanvasVideoNextWithSession(ctx, token, req); err != nil || result.Job != nil || result.Session.ID != req.SessionID {
			t.Fatal(result, err)
		}
		want := int64(0)
		if n == 0 {
			want = 1
		}
		if metrics.ReadCount.Load() != 1 || metrics.WriteCount.Load() != want {
			t.Fatalf("claim %d read=%d write=%d", n, metrics.ReadCount.Load(), metrics.WriteCount.Load())
		}
	}
}

func TestCanvasSpeedupUnchangedOtherJobKeepsOriginalUsage(t *testing.T) {
	s, owner, token, device := canvasFixture(t, "electron")
	_, id := canvasWorkflow(t, s, owner, device)
	state, _ := s.canvasVideos.Load(owner, 1)
	history := state.Jobs[0]
	history.ID = "cv_other_original"
	history.Revision = 100
	history.UsageRecord = &domain.UsageRecord{ID: "original-usage", UserName: "original", Status: "running", Progress: &domain.UsageProgress{Phase: "original-phase"}}
	state.Jobs = append(state.Jobs, history)
	if err := s.canvasVideos.Save(owner, 1, state); err != nil {
		t.Fatal(err)
	}
	expected, _ := json.Marshal(history)
	if work, err := s.ClaimCanvasVideo(owner, token); err != nil || work.ID != id {
		t.Fatal(work, err)
	}
	after, _ := s.canvasVideos.Load(owner, 1)
	actual, _ := json.Marshal(after.Jobs[1])
	if string(actual) != string(expected) {
		t.Fatal("unmodified job was projected or rewritten")
	}
}

func TestCanvasSpeedupWaitForWorkflowLockRechecksStoppedState(t *testing.T) {
	s, owner, token, device := canvasFixture(t, "electron")
	wf, id := canvasWorkflow(t, s, owner, device)
	if _, err := s.ClaimCanvasVideo(owner, token); err != nil {
		t.Fatal(err)
	}
	ctx := domain.WithCanvasAttempt(owner, 1)
	cp := &domain.CanvasVideoCheckpoint{SchemaVersion: 1, JobID: id, Attempt: 1, Phase: "preparing", Stage: "create_intent", Submission: "none", DeadlineAt: time.Now().Add(20 * time.Minute).UnixMilli()}
	if err := s.UpdateCanvasVideo(ctx, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	unlock := s.lockWorkflow(owner, wf)
	metrics := &domain.CanvasRequestTiming{}
	done := make(chan error, 1)
	go func() {
		grant, err := s.PermitCanvasVideo(domain.WithCanvasRequestTiming(ctx, metrics), token, id, "create_intent")
		if grant["allowed"] {
			t.Error("stopped task received grant")
		}
		done <- err
	}()
	deadline := time.Now().Add(2 * time.Second)
	for metrics.ReadCount.Load() == 0 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if metrics.ReadCount.Load() == 0 {
		unlock()
		t.Fatal("permit did not reach workflow lock")
	}
	if err := s.stopCanvasVideoLocked(owner, wf, id); err != nil {
		unlock()
		t.Fatal(err)
	}
	unlock()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("permit deadlocked")
	}
	state, _ := s.canvasVideos.Load(owner, 1)
	if state.Jobs[0].WriteGrants["create_intent"] || metrics.ReadCount.Load() != 2 {
		t.Fatal("stale auth snapshot reused")
	}
}

func TestCanvasSpeedupHeartbeatPersistsAtMostEveryThirtySeconds(t *testing.T) {
	s, owner, token, device := canvasFixture(t, "chrome")
	state, _ := s.canvasVideos.Load(owner, 1)
	old := time.Now().Add(-time.Hour)
	state.Devices[0].LastSeen = old
	if err := s.canvasVideos.Save(owner, 1, state); err != nil {
		t.Fatal(err)
	}
	s.canvasAccount(1).heartbeats = nil
	s.canvasAccount(1).mu.Lock()
	_, _, state, err := s.canvasAuth(owner, token)
	if err == nil {
		err = s.writeCanvasState(owner, 1, state)
	}
	s.canvasAccount(1).mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	first, _ := s.canvasVideos.Load(owner, 1)
	if !first.Devices[0].LastSeen.After(old) {
		t.Fatal("heartbeat never persisted")
	}
	s.canvasAccount(1).mu.Lock()
	s.touchCanvasDevice(1, device, &state)
	err = s.writeCanvasState(owner, 1, state)
	s.canvasAccount(1).mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	second, _ := s.canvasVideos.Load(owner, 1)
	if !first.Devices[0].LastSeen.Equal(second.Devices[0].LastSeen) {
		t.Fatal("heartbeat persisted more often than 30s")
	}
}
