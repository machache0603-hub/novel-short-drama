package app

import (
	"context"
	"encoding/json"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

func TestCanvasConnectionStopPreservesOriginalsAndFencesDevice(t *testing.T) {
	for _, runtime := range []string{"electron", "chrome"} {
		t.Run(runtime, func(t *testing.T) {
			s, owner, token, device, _, req := canvasBatchFixture(t, 3)
			state, _ := s.canvasVideos.Load(owner, 1)
			for i := range state.Devices {
				if state.Devices[i].ID == device {
					state.Devices[i].Runtime = runtime
				}
			}
			if err := s.canvasVideos.Save(owner, 1, state); err != nil {
				t.Fatal(err)
			}
			job := canvasNext(t, s, token, &req)
			canvasGrantSubmit(t, s, token, req, job)
			before, _ := s.canvasVideos.Load(owner, 1)
			first := before.Jobs[canvasJobIndex(before, job.ID, device)]
			firstCP, _ := json.Marshal(first.Checkpoint)
			value, err := s.CanvasVideoConnection(owner, token)
			if err != nil || value.State != "active" || value.PendingJobCount != 3 {
				t.Fatal(value, err)
			}
			if _, err = s.DisconnectCanvasVideo(owner, device, false); err == nil || !strings.Contains(err.Error(), "video0") {
				t.Fatal(err)
			}
			value, err = s.StopCanvasVideoConnection(owner, token)
			if err != nil || value.State != "paused" || value.PendingJobCount != 0 || value.UnsettledJobCount != 1 || value.CanForget {
				t.Fatal(value, err)
			}
			after, _ := s.canvasVideos.Load(owner, 1)
			for _, j := range after.Jobs {
				if j.DeviceID == device && (j.Phase != "stopped" || !j.Published) {
					t.Fatal(j.ID, j.Phase, j.Published)
				}
			}
			latest := after.Jobs[canvasJobIndex(after, job.ID, device)]
			latestCP, _ := json.Marshal(latest.Checkpoint)
			if string(firstCP) != string(latestCP) || !reflect.DeepEqual(first.WriteGrants, latest.WriteGrants) || first.SessionID != latest.SessionID || first.WorkerID != latest.WorkerID || first.ClaimID != latest.ClaimID || first.Attempt != latest.Attempt {
				t.Fatal("original write/session/checkpoint identity changed")
			}
			if !reflect.DeepEqual(before.Sessions, after.Sessions) {
				t.Fatal("generation budget changed")
			}
			if _, err = s.ClaimCanvasVideoNext(canvasSchedulerContext(req), token, req); err == nil {
				t.Fatal("late claim accepted")
			}
			permission, err := s.PermitCanvasVideo(canvasSchedulerContext(req), token, job.ID, "exec_intent")
			if err != nil || permission["allowed"] || !permission["stopped"] {
				t.Fatal(permission, err)
			}
			if _, err = s.AcquireCanvasVideoProfile(owner, token, domain.CanvasVideoProfileRequest{RequestID: randHex(16), Sequence: 1, Capacity: 3}); err == nil {
				t.Fatal("paused acquisition accepted")
			}
			again, err := s.StopCanvasVideoConnection(owner, token)
			if err != nil || !reflect.DeepEqual(value, again) {
				t.Fatal(again, err)
			}
			if _, err = s.StartCanvasVideoConnection(owner, token); err != nil {
				t.Fatal(err)
			}
			resumed, _ := s.canvasVideos.Load(owner, 1)
			for _, j := range resumed.Jobs {
				if j.DeviceID == device && j.Phase != "stopped" {
					t.Fatal("start revived a stopped job")
				}
			}
		})
	}
}

func TestCanvasConnectionDisconnectIsScopedAndTombstoneReadOnly(t *testing.T) {
	s, owner, token, device := canvasFixture(t, "electron")
	_, first := canvasWorkflow(t, s, owner, device)
	pair, _ := s.CanvasVideoPairing(owner)
	other, err := s.PairCanvasVideo(owner, pair.Code, "other", "chrome", "0.1.16")
	if err != nil {
		t.Fatal(err)
	}
	_, otherJob := canvasWorkflow(t, s, owner, other["deviceId"])
	wrongOwner := ctxutil.WithCurrentUser(owner, ctxutil.User{ID: 987})
	if _, err = s.DisconnectCanvasVideo(wrongOwner, device, true); err == nil {
		t.Fatal("another owner disconnected device")
	}
	value, err := s.DisconnectCanvasVideoConnection(context.Background(), token)
	if err != nil || value.State != "revoked" || !value.CanForget {
		t.Fatal(value, err)
	}
	state, _ := s.canvasVideos.Load(owner, 1)
	if state.Jobs[canvasJobIndex(state, first, device)].Phase != "stopped" || state.Jobs[canvasJobIndex(state, otherJob, other["deviceId"])].Phase != "queued" {
		t.Fatal("device isolation failed")
	}
	devices, err := s.CanvasVideoDevices(owner)
	if err != nil || len(devices) != 1 || devices[0].ID != other["deviceId"] {
		t.Fatal(devices, err)
	}
	if _, err = s.ClaimCanvasVideo(owner, token); err == nil {
		t.Fatal("revoked credential claimed work")
	}
	if _, err = s.StartCanvasVideoConnection(owner, token); err == nil {
		t.Fatal("revoked credential regained rights")
	}
	again, err := s.CanvasVideoConnection(context.Background(), token)
	if err != nil || !reflect.DeepEqual(value, again) {
		t.Fatal(again, err)
	}
	if _, err = s.DisconnectCanvasVideo(owner, device, true); err != nil {
		t.Fatal("disconnect not idempotent", err)
	}
	if _, err = s.CanvasVideoConnection(owner, strings.Replace(token, "cv.", "bv.", 1)); err == nil {
		t.Fatal("token namespace bypass")
	}
	if _, err = s.StopCanvasVideoConnection(ctxutil.WithReadOnly(owner, true), other["token"]); err == nil {
		t.Fatal("readonly stop")
	}
	encoded, _ := json.Marshal(devices)
	if strings.Contains(string(encoded), "token") || strings.Contains(string(encoded), "prompt") {
		t.Fatal("private device fields exposed")
	}
}

func TestCanvasConnectionStopPermitRaceKeepsGrantedIdentity(t *testing.T) {
	s, owner, token, device, _, req := canvasBatchFixture(t, 1)
	job := canvasNext(t, s, token, &req)
	cp := &domain.CanvasVideoCheckpoint{SchemaVersion: 1, JobID: job.ID, Attempt: job.Attempt, Phase: "submitting", Stage: "exec_intent", Submission: "intent", ConversationID: "conversation", WorkspaceID: "workspace", WorkspaceVersion: "1", IDGenSession: "AbC0123456", ItemID: "item", RequestID: "original-request", DeadlineAt: time.Now().Add(20 * time.Minute).UnixMilli()}
	if err := s.UpdateCanvasVideo(canvasSchedulerContext(req), token, job.ID, domain.CanvasVideoEvent{Phase: "submitting", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	wg.Add(2)
	var stopErr error
	go func() { defer wg.Done(); _, stopErr = s.StopCanvasVideoConnection(owner, token) }()
	go func() {
		defer wg.Done()
		_, _ = s.PermitCanvasVideo(canvasSchedulerContext(req), token, job.ID, "exec_intent")
	}()
	wg.Wait()
	if stopErr != nil {
		t.Fatal(stopErr)
	}
	state, _ := s.canvasVideos.Load(owner, 1)
	latest := state.Jobs[canvasJobIndex(state, job.ID, device)]
	if latest.Phase != "stopped" || latest.Checkpoint.RequestID != "original-request" || !reflect.DeepEqual(latest.Checkpoint, cp) {
		t.Fatal("stop/permit race changed original")
	}
	i := canvasSessionIndex(state, device, job.SessionID)
	if state.Sessions[i].Attempts < 0 || state.Sessions[i].Attempts > 1 || latest.WriteGrants["exec_intent"] != (state.Sessions[i].Attempts == 1) {
		t.Fatal("permission budget diverged")
	}
	if permission, err := s.PermitCanvasVideo(canvasSchedulerContext(req), token, job.ID, "exec_intent"); err != nil || permission["allowed"] || !permission["stopped"] {
		t.Fatal(permission, err)
	}
}

func TestCanvasConnectionPausedSubmissionAndQueuedProgress(t *testing.T) {
	s, owner, token, device := canvasFixture(t, "electron")
	_, id := canvasWorkflow(t, s, owner, device)
	state, _ := s.canvasVideos.Load(owner, 1)
	job := state.Jobs[canvasJobIndex(state, id, device)]
	job.References = []domain.CanvasVideoReference{{AssetID: "reference", ReferenceIndex: 0, SHA256: strings.Repeat("a", 64)}}
	if progress := canvasJobProgress(job); progress.Kind == "upload" || strings.Contains(progress.Label, "上传") {
		t.Fatal(progress)
	}
	if _, err := s.StopCanvasVideoConnection(owner, token); err != nil {
		t.Fatal(err)
	}
	detail, err := s.Create(owner, "paused input")
	if err != nil {
		t.Fatal(err)
	}
	node := NodeDTO{ID: "later", Title: "later", Role: roleVideo, Model: "canvas-protocol:" + device + ":seedance-2.0-fast", Input: "fixture", Video: &VideoParamsDTO{Mode: "text", DurationSec: 5, AspectRatio: "16:9"}}
	if err = s.Save(owner, detail.Workflow.ID, SaveReq{Name: "fixture", Nodes: []NodeDTO{node}}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.StartRun(owner, detail.Workflow.ID, node.ID, "single"); err == nil {
		t.Fatal("new task accepted on paused device")
	}
	state, _ = s.canvasVideos.Load(owner, 1)
	if len(state.Jobs) != 1 {
		t.Fatal("paused commit appended a task")
	}
}

func TestCanvasConnectionFailureSourceIsClosed(t *testing.T) {
	for _, source := range []string{"checkpoint_save", "event_report", "receipt_save", "diagnostic_save"} {
		d := &domain.CanvasVideoDiagnostic{Stage: "reference_upload", FailureSource: source}
		if !d.Valid() || d.Clone().FailureSource != source || !strings.Contains(canvasUploadDiagnosticDetails(d), "来源") {
			t.Fatal(source)
		}
	}
	if (&domain.CanvasVideoDiagnostic{FailureSource: "C:/private/path"}).Valid() {
		t.Fatal("untrusted failure source accepted")
	}
}

func TestCanvasConnectionPendingListIsBoundedAndCountsAll(t *testing.T) {
	s, owner, token, device := canvasFixture(t, "electron")
	state, _ := s.canvasVideos.Load(owner, 1)
	for i := 0; i < 105; i++ {
		state.Jobs = append(state.Jobs, domain.CanvasVideoJob{ID: randHex(16), Attempt: 1, Title: "pending", DeviceID: device, Phase: "queued", Submission: "none"})
	}
	if err := s.canvasVideos.Save(owner, 1, state); err != nil {
		t.Fatal(err)
	}
	status, err := s.CanvasVideoConnection(owner, token)
	if err != nil || len(status.PendingJobs) != 100 || status.PendingJobCount != 105 || status.UnsettledJobCount != 105 || status.CanForget {
		t.Fatal(status, err)
	}
	devices, err := s.CanvasVideoDevices(owner)
	if err != nil || len(devices) != 1 || devices[0].PendingJobCount != 105 || len(devices[0].PendingJobs) != 100 || !devices[0].Busy || devices[0].State != "active" {
		t.Fatal(devices, err)
	}
}

func TestCanvasConnectionDisconnectSerializesLateStart(t *testing.T) {
	s, owner, token, device := canvasFixture(t, "electron")
	workflow, _ := canvasWorkflow(t, s, owner, device)
	unlockWorkflow := s.lockWorkflow(owner, workflow)
	var release sync.Once
	defer release.Do(unlockWorkflow)
	stopped := make(chan error, 1)
	go func() { _, err := s.DisconnectCanvasVideoConnection(owner, token); stopped <- err }()
	deadline := time.After(2 * time.Second)
	for {
		status, err := s.CanvasVideoConnection(owner, token)
		if err != nil {
			t.Fatal(err)
		}
		if status.State == "paused" {
			break
		}
		select {
		case <-deadline:
			t.Fatal("disconnect did not establish its device fence")
		case <-time.After(time.Millisecond):
		}
	}
	started := make(chan error, 1)
	go func() { _, err := s.StartCanvasVideoConnection(owner, token); started <- err }()
	select {
	case err := <-started:
		t.Fatalf("start crossed unfinished disconnect: %v", err)
	case <-time.After(20 * time.Millisecond):
	}
	release.Do(unlockWorkflow)
	if err := <-stopped; err != nil {
		t.Fatal(err)
	}
	if err := <-started; err == nil {
		t.Fatal("late start revived a revoked device")
	}
	status, err := s.CanvasVideoConnection(owner, token)
	if err != nil || status.State != "revoked" || status.PendingJobCount != 0 {
		t.Fatal(status, err)
	}
}
