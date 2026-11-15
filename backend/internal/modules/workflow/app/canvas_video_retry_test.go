package app

import (
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

func canvasRetryFixture(t *testing.T, runtime string) (*service, context.Context, context.Context, string, string, string, domain.CanvasVideoClaim) {
	t.Helper()
	s, owner, token, device := canvasFixture(t, runtime)
	wf, id := canvasWorkflow(t, s, owner, device)
	u, _ := workflowUser(owner)
	state, _ := s.canvasVideos.Load(owner, u.ID)
	req := canvasClaimRequest()
	state.Sessions = []domain.CanvasVideoSession{{ID: req.SessionID, DeviceID: device, ProfileSequence: 1}}
	state.Jobs[0].SessionID = req.SessionID
	if err := s.canvasVideos.Save(owner, u.ID, state); err != nil {
		t.Fatal(err)
	}
	worker := domain.WithCanvasRetry(canvasSchedulerContext(req), 1)
	job, err := s.ClaimCanvasVideoNext(worker, token, req)
	if err != nil || job == nil || job.ID != id {
		t.Fatal(job, err)
	}
	cp := &domain.CanvasVideoCheckpoint{SchemaVersion: 1, JobID: id, Attempt: 1, Phase: "submitting", Stage: "exec_intent", Submission: "intent", ConversationID: "original-conversation", WorkspaceID: "original-workspace", WorkspaceVersion: "2", IDGenSession: "seed", ItemID: "original-node", RequestID: "original-request", DeadlineAt: time.Now().Add(20 * time.Minute).UnixMilli()}
	if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "submitting", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	if permit, err := s.PermitCanvasVideo(worker, token, id, "exec_intent"); err != nil || !permit["allowed"] {
		t.Fatal(permit, err)
	}
	cp.Phase, cp.Stage, cp.Submission, cp.TaskIDs = "accepted", "accepted", "accepted", domain.CanvasVideoTaskIDs{CanvasID: "old-task", CanvasSubID: "old-sub"}
	if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "accepted", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	status, code := 3, int64(2)
	cp.Phase = "failed"
	if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "failed", Reason: "generation_failed", Checkpoint: cp, Diagnostic: &domain.CanvasVideoDiagnostic{Stage: "generation_poll", AssetStatus: &status, TaskCode: &code}}); err != nil {
		t.Fatal(err)
	}
	return s, owner, worker, token, wf, id, req
}

func TestCanvasRetryBothRuntimesImmutableSourceAndOneAdmission(t *testing.T) {
	for _, runtime := range []string{"electron", "chrome"} {
		t.Run(runtime, func(t *testing.T) {
			s, owner, worker, token, wf, id, req := canvasRetryFixture(t, runtime)
			u, _ := workflowUser(owner)
			before, _ := s.canvasVideos.Load(owner, u.ID)
			original, _ := json.Marshal(before.Jobs[0])
			status, err := s.CanvasVideoRetryStatus(owner, wf, id)
			if err != nil || !status.Available {
				t.Fatal(status, err)
			}
			if got, err := s.CanvasVideoRetryStatus(ctxutil.WithCurrentUser(owner, ctxutil.User{ID: 983}), wf, id); err == nil && got.Available {
				t.Fatal("cross-user retry")
			}
			if _, err := s.RetryCanvasVideo(ctxutil.WithReadOnly(owner, true), wf, id); err == nil {
				t.Fatal("read-only retry")
			}
			var wg sync.WaitGroup
			ids := make(chan string, 8)
			for range 8 {
				wg.Add(1)
				go func() {
					defer wg.Done()
					rid, err := s.RetryCanvasVideo(owner, wf, id)
					if err != nil {
						t.Error(err)
					}
					ids <- rid
				}()
			}
			wg.Wait()
			close(ids)
			var child string
			for rid := range ids {
				if rid == "" || child != "" && rid != child {
					t.Fatal("duplicate retry", rid, child)
				}
				child = rid
			}
			after, _ := s.canvasVideos.Load(owner, u.ID)
			old, _ := json.Marshal(after.Jobs[0])
			if string(old) != string(original) || len(after.Jobs) != 2 {
				t.Fatal("source changed or duplicate child")
			}
			next := after.Jobs[1]
			oldStarted, _ := time.Parse(time.RFC3339Nano, before.Jobs[0].Run.StartedAt)
			newStarted, _ := time.Parse(time.RFC3339Nano, next.Run.StartedAt)
			if !newStarted.After(oldStarted) {
				t.Fatal("retry must sort after its source within the same second")
			}
			if next.SessionID != before.Jobs[0].SessionID || next.Checkpoint.WorkspaceID != before.Jobs[0].Checkpoint.WorkspaceID || next.Checkpoint.ItemID != before.Jobs[0].Checkpoint.ItemID || next.Checkpoint.RequestID != "" || len(next.WriteGrants) != 0 {
				t.Fatal(next)
			}
			after.Jobs[1].Checkpoint.DeadlineAt = time.Now().Add(-time.Minute).UnixMilli()
			if err = s.canvasVideos.Save(owner, u.ID, after); err != nil {
				t.Fatal(err)
			}
			req.RequestID = randHex(16)
			if got, err := s.ClaimCanvasVideoNext(canvasSchedulerContext(req), token, req); err != nil || got != nil {
				t.Fatal("old client claimed retry", got, err)
			}
			req.RequestID = randHex(16)
			job, err := s.ClaimCanvasVideoNext(worker, token, req)
			if err != nil || job == nil || job.ID != child {
				t.Fatal(job, err)
			}
			if job.Checkpoint.DeadlineAt < time.Now().Add(19*time.Minute).UnixMilli() {
				t.Fatal("queued retry consumed execution deadline")
			}
			if replay, err := s.ClaimCanvasVideoNext(worker, token, req); err != nil || replay.Checkpoint.DeadlineAt != job.Checkpoint.DeadlineAt {
				t.Fatal("claim replay changed deadline", replay, err)
			}
			cp := cloneCanvasCheckpoint(job.Checkpoint)
			cp.RequestID, cp.Submission, cp.Phase = "new-request", "intent", "attention"
			if err = s.UpdateCanvasVideo(worker, token, child, domain.CanvasVideoEvent{Phase: "attention", Reason: "session_unavailable", Checkpoint: cp}); err != nil {
				t.Fatal(err)
			}
			if err = s.ResumeCanvasVideo(owner, child); err != nil {
				t.Fatal(err)
			}
			cp.Phase, cp.Stage, cp.Submission, cp.RequestID = "submitting", "exec_intent", "intent", "new-request"
			if err = s.UpdateCanvasVideo(worker, token, child, domain.CanvasVideoEvent{Phase: "submitting", Checkpoint: cp}); err != nil {
				t.Fatal(err)
			}
			for i := range 2 {
				p, e := s.PermitCanvasVideo(worker, token, child, "exec_intent")
				if e != nil || p["allowed"] != (i == 0) {
					t.Fatal(p, e)
				}
			}
			cp.Phase, cp.Stage, cp.Submission, cp.TaskIDs = "accepted", "accepted", "accepted", before.Jobs[0].Checkpoint.TaskIDs
			if err = s.UpdateCanvasVideo(worker, token, child, domain.CanvasVideoEvent{Phase: "accepted", Checkpoint: cp}); err == nil {
				t.Fatal("old acceptance accepted")
			}
			cp.TaskIDs = domain.CanvasVideoTaskIDs{CanvasID: "new-task", CanvasSubID: "new-sub"}
			if err = s.UpdateCanvasVideo(worker, token, child, domain.CanvasVideoEvent{Phase: "accepted", Checkpoint: cp}); err != nil {
				t.Fatal(err)
			}
			if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "generating", Checkpoint: cp}); err == nil {
				t.Fatal("late callback revived old job")
			}
			after, _ = s.canvasVideos.Load(owner, u.ID)
			if after.Sessions[0].Attempts != 2 || !after.Sessions[0].Retired {
				t.Fatal("budget reset", after.Sessions)
			}
			assetStatus, code := 3, int64(2)
			cp.Phase = "failed"
			if err = s.UpdateCanvasVideo(worker, token, child, domain.CanvasVideoEvent{Phase: "failed", Reason: "generation_failed", Checkpoint: cp, Diagnostic: &domain.CanvasVideoDiagnostic{Stage: "generation_poll", AssetStatus: &assetStatus, TaskCode: &code}}); err != nil {
				t.Fatal(err)
			}
			if retryStatus, err := s.CanvasVideoRetryStatus(owner, wf, child); err != nil || retryStatus.Available {
				t.Fatal("retired session offered a third generation", retryStatus, err)
			}
			for _, confirm := range []bool{false, true} {
				if p, err := s.CleanupCanvasVideoProfile(context.Background(), token, req.SessionID, confirm); err != nil || p["allowed"] != true {
					t.Fatal(p, err)
				}
			}
			if replay, err := s.RetryCanvasVideo(owner, wf, id); err != nil || replay != child {
				t.Fatal("completed retry replay created another attempt", replay, err)
			}
		})
	}
}

func TestCanvasRetryUnavailableStatesAndRetention(t *testing.T) {
	for _, reason := range []string{"closed", "cleaning", "retired", "expired", "missing", "offline", "old-client", "unknown-code", "unknown-reference"} {
		t.Run(reason, func(t *testing.T) {
			s, owner, _, _, wf, id, _ := canvasRetryFixture(t, "electron")
			u, _ := workflowUser(owner)
			state, _ := s.canvasVideos.Load(owner, u.ID)
			switch reason {
			case "closed":
				state.Sessions[0].Closed = true
			case "cleaning":
				state.Sessions[0].Cleaning = true
			case "retired":
				state.Sessions[0].Attempts = 2
				state.Sessions[0].Retired = true
			case "expired":
				state.Sessions[0].RetryHoldUntil = time.Now().Add(-time.Second)
			case "missing":
				state.Sessions = nil
			case "offline":
				state.Devices[0].LastSeen = time.Now().Add(-time.Hour)
				s.canvasAccount(1).heartbeats[canvasDeviceKey{u.ID, state.Devices[0].ID}] = canvasHeartbeat{seen: state.Devices[0].LastSeen, durable: state.Devices[0].LastSeen}
			case "old-client":
				state.Devices[0].RetryVersion = 0
			case "unknown-code":
				code := int64(99)
				state.Jobs[0].Diagnostic.TaskCode = &code
			case "unknown-reference":
				state.Jobs[0].Checkpoint.References = []domain.CanvasVideoReferenceCheckpoint{{Phase: "intent"}}
			}
			if err := s.canvasVideos.Save(owner, u.ID, state); err != nil {
				t.Fatal(err)
			}
			if status, err := s.CanvasVideoRetryStatus(owner, wf, id); err != nil || status.Available || status.Reason == "" {
				t.Fatal(status, err)
			}
			if _, err := s.RetryCanvasVideo(owner, wf, id); err == nil {
				t.Fatal("unsafe retry admitted")
			}
		})
	}
	s, owner, _, token, _, id, _ := canvasRetryFixture(t, "electron")
	u, _ := workflowUser(owner)
	state, _ := s.canvasVideos.Load(owner, u.ID)
	profile := state.Sessions[0]
	if !canvasReclaimable(state.Jobs[0]) {
		t.Fatal("retention must not block installation")
	}
	if p, err := s.CleanupCanvasVideoProfile(context.Background(), token, profile.ID, false); err != nil || p["allowed"] == true {
		t.Fatal("retained profile cleaned", p, err)
	}
	state.Sessions[0].RetryHoldUntil = time.Now().Add(-time.Second)
	if err := s.canvasVideos.Save(owner, u.ID, state); err != nil {
		t.Fatal(err)
	}
	for _, confirm := range []bool{false, true} {
		p, err := s.CleanupCanvasVideoProfile(context.Background(), token, profile.ID, confirm)
		if err != nil || p["allowed"] != true {
			t.Fatal(p, err)
		}
	}
	status, err := s.CanvasVideoRetryStatus(owner, state.Jobs[0].WorkflowID, id)
	if err != nil || status.Available || !strings.Contains(status.Reason, "清理") {
		t.Fatal(status, err)
	}
}

func TestCanvasRetryReusedReceiptsStayImmutableWithoutFakeWriteGrants(t *testing.T) {
	ref := domain.CanvasVideoReference{AssetID: "asset", ReferenceIndex: 0, Kind: "image", Mime: "image/png", SHA256: strings.Repeat("a", 64), Width: 4, Height: 3}
	receipt := domain.CanvasVideoReferenceCheckpoint{AssetID: ref.AssetID, ReferenceIndex: 0, SHA256: ref.SHA256, Phase: "registered", URI: "tos-fixture/file.png", Width: 4, Height: 3, Format: "png", ResourceID: "resource"}
	cp := &domain.CanvasVideoCheckpoint{SchemaVersion: 1, JobID: "cv_retry", Attempt: 1, Stage: "node_ready", Phase: "preparing", Submission: "none", WorkspaceID: "workspace", ConversationID: "conversation", References: []domain.CanvasVideoReferenceCheckpoint{receipt}, DeadlineAt: time.Now().Add(time.Minute).UnixMilli()}
	j := domain.CanvasVideoJob{ID: cp.JobID, Attempt: 1, References: []domain.CanvasVideoReference{ref}, Checkpoint: cloneCanvasCheckpoint(cp), RetrySource: &domain.CanvasVideoRetrySource{JobID: "cv_original"}}
	if !validCanvasCheckpoint(j, cp) || len(j.WriteGrants) != 0 {
		t.Fatal("valid reuse rejected")
	}
	for _, field := range []string{"uri", "sha", "index", "phase"} {
		bad := cloneCanvasCheckpoint(cp)
		switch field {
		case "uri":
			bad.References[0].URI = "tos-fixture/other.png"
		case "sha":
			bad.References[0].SHA256 = strings.Repeat("b", 64)
		case "index":
			bad.References[0].ReferenceIndex = 1
		case "phase":
			bad.References[0].Phase = "uploaded"
		}
		if validCanvasCheckpoint(j, bad) {
			t.Fatal("modified reused receipt accepted", field)
		}
	}
	before := cloneCanvasCheckpoint(j.Checkpoint)
	cp.References[0].URI = "other"
	if !reflect.DeepEqual(before, j.Checkpoint) {
		t.Fatal("checkpoint alias")
	}
}

func TestCanvasRetryRetentionBoundAndQueuedRetryPreventsCleanup(t *testing.T) {
	s, owner, _, token, wf, id, _ := canvasRetryFixture(t, "electron")
	u, _ := workflowUser(owner)
	state, _ := s.canvasVideos.Load(owner, u.ID)
	profile := state.Sessions[0]
	// Expired profiles whose physical cleanup failed still occupy retention capacity.
	state.Sessions[0].RetryHoldUntil = time.Time{}
	for n := range canvasRetryRetainedProfiles {
		p := profile
		p.ID = fmt.Sprintf("retained_%016d", n)
		p.RetryHoldUntil = time.Now().Add(-time.Minute)
		state.Sessions = append(state.Sessions, p)
	}
	holdCanvasReviewSession(&state, state.Jobs[0], time.Now())
	if !state.Sessions[0].RetryHoldUntil.IsZero() {
		t.Fatal("retention grew past disk capacity")
	}
	state.Sessions = state.Sessions[:1]
	holdCanvasReviewSession(&state, state.Jobs[0], time.Now())
	if state.Sessions[0].RetryHoldUntil.IsZero() {
		t.Fatal("free retention slot not used")
	}
	if err := s.canvasVideos.Save(owner, u.ID, state); err != nil {
		t.Fatal(err)
	}
	child, err := s.RetryCanvasVideo(owner, wf, id)
	if err != nil {
		t.Fatal(err)
	}
	state, _ = s.canvasVideos.Load(owner, u.ID)
	state.Sessions[0].RetryHoldUntil = time.Now().Add(-time.Second)
	if err = s.canvasVideos.Save(owner, u.ID, state); err != nil {
		t.Fatal(err)
	}
	if permit, err := s.CleanupCanvasVideoProfile(context.Background(), token, profile.ID, false); err != nil || permit["allowed"] == true {
		t.Fatal("queued retry lost original profile", child, permit, err)
	}
}

func TestCanvasRetryStopBeforeAndAfterGrantKeepsUnknownWriteProtection(t *testing.T) {
	for _, stage := range []string{"node_ready", "exec_intent", "granted"} {
		t.Run(stage, func(t *testing.T) {
			s, owner, worker, token, wf, source, req := canvasRetryFixture(t, "electron")
			child, err := s.RetryCanvasVideo(owner, wf, source)
			if err != nil {
				t.Fatal(err)
			}
			req.RequestID = randHex(16)
			work, err := s.ClaimCanvasVideoNext(worker, token, req)
			if err != nil || work == nil || work.ID != child {
				t.Fatal(work, err)
			}
			cp := cloneCanvasCheckpoint(work.Checkpoint)
			cp.RequestID, cp.Submission = "new-request", "intent"
			phase := "attention"
			cp.Phase = "attention"
			if stage != "node_ready" {
				cp.Stage, cp.Phase, phase = "exec_intent", "submitting", "submitting"
			}
			if err = s.UpdateCanvasVideo(worker, token, child, domain.CanvasVideoEvent{Phase: phase, Checkpoint: cp}); err != nil {
				t.Fatal(err)
			}
			if stage == "granted" {
				if p, e := s.PermitCanvasVideo(worker, token, child, "exec_intent"); e != nil || !p["allowed"] {
					t.Fatal(p, e)
				}
			}
			if err = s.stopCanvasVideo(owner, wf, child); err != nil {
				t.Fatal(err)
			}
			latest, err := s.CanvasVideoJob(worker, token, child)
			if err != nil || latest.Reclaimable != (stage != "granted") {
				t.Fatal(latest, err)
			}
			permit, err := s.CleanupCanvasVideoProfile(context.Background(), token, req.SessionID, false)
			if err != nil || permit["allowed"] != (stage != "granted") {
				t.Fatal(permit, err)
			}
		})
	}
}

func TestCanvasRetryStopAndPermitRaceNeverReclaimsAnIssuedGrant(t *testing.T) {
	for range 4 {
		s, owner, worker, token, wf, source, req := canvasRetryFixture(t, "chrome")
		child, err := s.RetryCanvasVideo(owner, wf, source)
		if err != nil {
			t.Fatal(err)
		}
		req.RequestID = randHex(16)
		work, err := s.ClaimCanvasVideoNext(worker, token, req)
		if err != nil || work == nil {
			t.Fatal(work, err)
		}
		cp := cloneCanvasCheckpoint(work.Checkpoint)
		cp.Phase, cp.Stage, cp.Submission, cp.RequestID = "submitting", "exec_intent", "intent", "racing-request"
		if err = s.UpdateCanvasVideo(worker, token, child, domain.CanvasVideoEvent{Phase: "submitting", Checkpoint: cp}); err != nil {
			t.Fatal(err)
		}
		var wg sync.WaitGroup
		start := make(chan struct{})
		wg.Add(3)
		go func() {
			defer wg.Done()
			<-start
			if e := s.stopCanvasVideo(owner, wf, child); e != nil {
				t.Error(e)
			}
		}()
		for range 2 {
			go func() { defer wg.Done(); <-start; _, _ = s.PermitCanvasVideo(worker, token, child, "exec_intent") }()
		}
		close(start)
		wg.Wait()
		u, _ := workflowUser(owner)
		state, err := s.canvasVideos.Load(owner, u.ID)
		if err != nil {
			t.Fatal(err)
		}
		job := state.Jobs[canvasJobIndex(state, child, "")]
		issued := job.WriteGrants["exec_intent"]
		if job.Phase != "stopped" || !job.Published || canvasReclaimable(job) == issued || state.Sessions[0].Attempts != map[bool]int{false: 1, true: 2}[issued] {
			t.Fatal("stop/grant race changed ownership or reclaimability", job.Phase, issued, state.Sessions)
		}
	}
}
