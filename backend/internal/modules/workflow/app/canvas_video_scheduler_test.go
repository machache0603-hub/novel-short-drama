package app

import (
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
)

func canvasSchedulerContext(req domain.CanvasVideoClaim) context.Context {
	return domain.WithCanvasWorker(domain.WithCanvasAttempt(domain.WithCanvasClient(context.Background(), "0.1.5", 1), 1), req.SessionID, req.WorkerID)
}
func canvasClaimRequest() domain.CanvasVideoClaim {
	return domain.CanvasVideoClaim{RequestID: randHex(16), WorkerID: randHex(16), SessionID: randHex(16)}
}
func canvasBatchFixture(t *testing.T, count int) (*service, context.Context, string, string, string, domain.CanvasVideoClaim) {
	t.Helper()
	s, owner, token, device := canvasFixture(t, "electron")
	s.imageDeliveryClosing = true // 隔离测试手动推进，绝不启动真实浏览器。
	req := canvasClaimRequest()
	if job, err := s.ClaimCanvasVideoNext(canvasSchedulerContext(req), token, req); err != nil || job != nil {
		t.Fatal(job, err)
	}
	detail, err := s.Create(owner, "并发隔离测试")
	if err != nil {
		t.Fatal(err)
	}
	ref := device
	nodes, ids := []NodeDTO{}, []string{}
	for i := 0; i < count; i++ {
		id := fmt.Sprintf("video%d", i)
		ids = append(ids, id)
		nodes = append(nodes, NodeDTO{ID: id, Title: id, Role: roleVideo, Model: "canvas-protocol:" + ref + ":seedance-2.0-fast", Input: "isolated prompt", Video: &VideoParamsDTO{Mode: "text", DurationSec: 15, AspectRatio: "16:9"}})
	}
	if err = s.Save(owner, detail.Workflow.ID, SaveReq{Name: "并发隔离测试", Nodes: nodes}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.SubmitVideoBatch(owner, detail.Workflow.ID, domain.VideoBatchRequest{ID: randHex(16), Mode: canvasBatchMode, NodeIDs: ids}); err != nil {
		t.Fatal(err)
	}
	for range count {
		if _, err = s.advanceVideoBatch(owner, detail.Workflow.ID); err != nil {
			t.Fatal(err)
		}
	}
	return s, owner, token, device, detail.Workflow.ID, req
}
func canvasNext(t *testing.T, s *service, token string, req *domain.CanvasVideoClaim, active ...string) *domain.CanvasVideoWork {
	t.Helper()
	req.RequestID, req.Active = randHex(16), active
	job, err := s.ClaimCanvasVideoNext(canvasSchedulerContext(*req), token, *req)
	if err != nil {
		t.Fatal(err)
	}
	return job
}
func canvasGrantSubmit(t *testing.T, s *service, token string, req domain.CanvasVideoClaim, job *domain.CanvasVideoWork) *domain.CanvasVideoCheckpoint {
	t.Helper()
	cp := &domain.CanvasVideoCheckpoint{SchemaVersion: 1, JobID: job.ID, Attempt: job.Attempt, Phase: "submitting", Stage: "exec_intent", Submission: "intent", ConversationID: "conversation-" + job.ID, WorkspaceID: "workspace-" + job.ID, WorkspaceVersion: "2", IDGenSession: "AbC0123456", ItemID: "node-" + job.ID, RequestID: "request-" + job.ID, DeadlineAt: time.Now().Add(20 * time.Minute).UnixMilli()}
	ctx := canvasSchedulerContext(req)
	if err := s.UpdateCanvasVideo(ctx, token, job.ID, domain.CanvasVideoEvent{Phase: "submitting", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	allowed, err := s.PermitCanvasVideo(ctx, token, job.ID, "exec_intent")
	if err != nil || !allowed["allowed"] {
		t.Fatal(allowed, err)
	}
	return cp
}

func TestCanvasSchedulerTwoDistinctClaimsAndDurableReplay(t *testing.T) {
	s, _, token, _, _, req := canvasBatchFixture(t, 10)
	first := canvasNext(t, s, token, &req)
	if first == nil {
		t.Fatal("first missing")
	}
	replay, err := s.ClaimCanvasVideoNext(canvasSchedulerContext(req), token, req)
	if err != nil || replay.ID != first.ID {
		t.Fatal(replay, err)
	}
	second := canvasNext(t, s, token, &req, first.ID)
	if second == nil || second.ID == first.ID {
		t.Fatal(second)
	}
	if third := canvasNext(t, s, token, &req, first.ID, second.ID); third != nil {
		t.Fatal("capacity exceeded", third)
	}
	if legacy, err := s.ClaimCanvasVideo(context.Background(), token); err != nil || legacy != nil {
		t.Fatal("old client claimed batch", legacy, err)
	}
}

func TestCanvasSchedulerFailureAndUnknownStillConsumeTwoAttempts(t *testing.T) {
	s, owner, token, _, wf, req := canvasBatchFixture(t, 3)
	first := canvasNext(t, s, token, &req)
	second := canvasNext(t, s, token, &req, first.ID)
	cp := canvasGrantSubmit(t, s, token, req, first)
	cp.Submission, cp.Phase = "rejected", "failed"
	if err := s.UpdateCanvasVideo(canvasSchedulerContext(req), token, first.ID, domain.CanvasVideoEvent{Phase: "failed", Reason: "generation_failed", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	cp = canvasGrantSubmit(t, s, token, req, second)
	cp.Submission, cp.Phase = "unknown", "review"
	if err := s.UpdateCanvasVideo(canvasSchedulerContext(req), token, second.ID, domain.CanvasVideoEvent{Phase: "review", Reason: "submission_unknown", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	status, err := s.CanvasVideoSessionStatus(canvasSchedulerContext(req), token, req.SessionID)
	if err != nil || status.Attempts != 2 || !status.Retired {
		t.Fatal(status, err)
	}
	if third := canvasNext(t, s, token, &req); third != nil {
		t.Fatal("retired session accepted task", third)
	}
	if err = s.stopCanvasVideo(owner, wf, second.ID); err != nil {
		t.Fatal(err)
	}
	original, err := s.CanvasVideoJob(canvasSchedulerContext(req), token, second.ID)
	if err != nil || original.Reclaimable || original.SessionID != req.SessionID {
		t.Fatal(original, err)
	}
	changed := req
	changed.SessionID = randHex(16)
	if _, err = s.ClaimCanvasVideoNext(canvasSchedulerContext(changed), token, changed); err == nil {
		t.Fatal("session ID reset budget")
	}
}

func TestCanvasSchedulerLeaseTakeoverFencesLateOriginalWorker(t *testing.T) {
	s, owner, token, _, _, req := canvasBatchFixture(t, 2)
	original := canvasNext(t, s, token, &req)
	next := req
	next.WorkerID, next.RequestID = randHex(16), randHex(16)
	job, err := s.ClaimCanvasVideoNext(canvasSchedulerContext(next), token, next)
	if err != nil || job != nil && job.ID == original.ID {
		t.Fatal(job, err)
	}
	s.canvasAccount(1).mu.Lock()
	u, _ := workflowUser(owner)
	state, _ := s.canvasVideos.Load(owner, u.ID)
	state.Jobs[canvasJobIndex(state, original.ID, "")].LeaseUntil = time.Now().Add(-time.Minute)
	err = s.canvasVideos.Save(owner, u.ID, state)
	s.canvasAccount(1).mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	next.RequestID = randHex(16)
	job, err = s.ClaimCanvasVideoNext(canvasSchedulerContext(next), token, next)
	if err != nil || job == nil || job.ID != original.ID {
		t.Fatal(job, err)
	}
	if _, err = s.CanvasVideoJob(canvasSchedulerContext(req), token, original.ID); err == nil {
		t.Fatal("late original worker accepted")
	}
	if _, err = s.PermitCanvasVideo(canvasSchedulerContext(req), token, original.ID, "create_intent"); err == nil {
		t.Fatal("late mutation accepted")
	}
	if _, err = s.ClaimCanvasVideoNext(canvasSchedulerContext(req), token, req); err == nil {
		t.Fatal("late original claim lost its identity after takeover")
	}
}

func TestCanvasSchedulerBatch30WaitsWithinOriginalSession(t *testing.T) {
	s, owner, token, device, wf, req := canvasBatchFixture(t, 30)
	first := canvasNext(t, s, token, &req)
	if first == nil {
		t.Fatal("first missing")
	}
	second := canvasNext(t, s, token, &req, first.ID)
	if second == nil || first.ID == second.ID {
		t.Fatal(second)
	}
	if third := canvasNext(t, s, token, &req, first.ID, second.ID); third != nil {
		t.Fatal("capacity exceeded", third)
	}
	u, _ := workflowUser(owner)
	state, err := s.canvasVideos.Load(owner, u.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, j := range state.Jobs {
		if j.DeviceID != device {
			t.Fatal("connection changed")
		}
	}
	if _, err := s.advanceVideoBatch(owner, wf); err != nil {
		t.Fatal(err)
	}
	batch, _ := s.VideoBatch(owner, wf)
	if batch.Mode != canvasBatchMode || len(batch.Items) != 30 || batch.Status != "running" {
		t.Fatal(batch)
	}
}

func TestCanvasSchedulerPauseBlocksGrantsAndCancelPreservesAccepted(t *testing.T) {
	s, owner, token, _, wf, req := canvasBatchFixture(t, 3)
	first := canvasNext(t, s, token, &req)
	second := canvasNext(t, s, token, &req, first.ID)
	canvasGrantSubmit(t, s, token, req, first)
	batch, _ := s.VideoBatch(owner, wf)
	if _, err := s.ControlVideoBatch(owner, wf, domain.VideoBatchAction{ID: batch.ID, Action: "pause"}); err != nil {
		t.Fatal(err)
	}
	permission, err := s.PermitCanvasVideo(canvasSchedulerContext(req), token, second.ID, "create_intent")
	if err != nil || !permission["paused"] || permission["allowed"] {
		t.Fatal(permission, err)
	}
	if _, err = s.ControlVideoBatch(owner, wf, domain.VideoBatchAction{ID: batch.ID, Action: "cancel"}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.advanceVideoBatch(owner, wf); err != nil {
		t.Fatal(err)
	}
	j1, _ := s.CanvasVideoJob(canvasSchedulerContext(req), token, first.ID)
	j2, _ := s.CanvasVideoJob(canvasSchedulerContext(req), token, second.ID)
	if j1.Phase == "stopped" || j2.Phase != "stopped" || !j2.Reclaimable {
		t.Fatal(j1, j2)
	}
}

func TestCanvasSchedulerBatchStartIDIsIdempotent(t *testing.T) {
	s, owner, _, _, wf, _ := canvasBatchFixture(t, 2)
	unlock := s.lockWorkflow(owner, wf)
	defer unlock()
	f, err := s.loadDefinition(owner, wf)
	if err != nil {
		t.Fatal(err)
	}
	item := f.VideoBatch.Batch.Items[0]
	intent := batchRunIntent{BatchID: f.VideoBatch.Batch.ID, RunID: item.RunID}
	id, err := s.startCanvasVideo(context.WithValue(owner, batchRunKey{}, intent), f, f.Workflow.Nodes[0], nil)
	if err != nil || id != item.RunID {
		t.Fatal(id, err)
	}
	u, _ := workflowUser(owner)
	state, err := s.canvasVideos.Load(owner, u.ID)
	if err != nil || len(state.Jobs) != 2 {
		t.Fatal(len(state.Jobs), err)
	}
}

func TestCanvasSchedulerBatchCannotTakeOverAnActiveSingleTask(t *testing.T) {
	s, owner, token, device := canvasFixture(t, "electron")
	s.imageDeliveryClosing = true
	req := canvasClaimRequest()
	if _, err := s.ClaimCanvasVideoNext(canvasSchedulerContext(req), token, req); err != nil {
		t.Fatal(err)
	}
	wf, _ := canvasWorkflow(t, s, owner, device)
	if _, err := s.SubmitVideoBatch(owner, wf, domain.VideoBatchRequest{ID: randHex(16), Mode: canvasBatchMode, NodeIDs: []string{"video"}}); err == nil {
		t.Fatal("active single task was taken over")
	}
	f, err := s.loadDefinition(owner, wf)
	if err != nil || f.VideoBatch != nil {
		t.Fatal(f.VideoBatch, err)
	}
}

func TestCanvasSchedulerIdleSaveDoesNotRewriteHistoricalUsage(t *testing.T) {
	s, owner, _, _, _, _ := canvasBatchFixture(t, 10)
	u, _ := workflowUser(owner)
	state, err := s.canvasVideos.Load(owner, u.ID)
	if err != nil {
		t.Fatal(err)
	}
	original := make([]domain.UsageRecord, len(state.Jobs))
	for i, j := range state.Jobs {
		original[i] = *j.UsageRecord
	}
	if err = s.saveCanvasState(owner, u.ID, state); err != nil {
		t.Fatal(err)
	}
	state, err = s.canvasVideos.Load(owner, u.ID)
	if err != nil {
		t.Fatal(err)
	}
	for i, j := range state.Jobs {
		if !reflect.DeepEqual(original[i], *j.UsageRecord) {
			t.Fatal("unchanged usage record was rewritten", i)
		}
	}
}

func TestCanvasSchedulerLegacyJobsDoNotGainEmptyLeaseFields(t *testing.T) {
	data, err := json.Marshal(domain.CanvasVideoJob{ID: "cv_legacy", Attempt: 1})
	if err != nil || strings.Contains(string(data), "leaseUntil") || strings.Contains(string(data), "sessionId") || strings.Contains(string(data), "workerId") {
		t.Fatal(string(data), err)
	}
}

func TestCanvasSchedulerOnlyKnownRejectedPreparationCanBeReclaimed(t *testing.T) {
	status, code := 200, int64(1234)
	for _, stage := range []string{"create_intent", "node_intent"} {
		j := domain.CanvasVideoJob{Phase: "failed", Reason: "generation_failed", Submission: "none", Published: true, Checkpoint: &domain.CanvasVideoCheckpoint{Stage: stage}, WriteGrants: map[string]bool{stage: true}}
		if canvasReclaimable(j) {
			t.Fatal("unknown preparation was reclaimed")
		}
		j.Diagnostic = &domain.CanvasVideoDiagnostic{HTTPStatus: &status, BusinessCode: &code}
		if !canvasReclaimable(j) {
			t.Fatal("explicit rejected preparation leaked its page")
		}
		j.Phase = "stopped"
		if canvasReclaimable(j) {
			t.Fatal("stopping wait was treated as rejection")
		}
	}
}

func TestCanvasSchedulerBatchRejectsMixedConnections(t *testing.T) {
	s, owner, _, device, _, _ := canvasBatchFixture(t, 1)
	pair, err := s.CanvasVideoPairing(owner)
	if err != nil {
		t.Fatal(err)
	}
	paired, err := s.PairCanvasVideo(context.Background(), pair.Code, "separate connection", "chrome", "0.1.4")
	if err != nil {
		t.Fatal(err)
	}
	req := canvasClaimRequest()
	if _, err = s.ClaimCanvasVideoNext(canvasSchedulerContext(req), paired["token"], req); err != nil {
		t.Fatal(err)
	}
	detail, err := s.Create(owner, "mixed connection rejection")
	if err != nil {
		t.Fatal(err)
	}
	nodes := []NodeDTO{}
	for i, id := range []string{device, paired["deviceId"]} {
		nodes = append(nodes, NodeDTO{ID: fmt.Sprint("video", i), Role: roleVideo, Model: "canvas-protocol:" + id + ":seedance-2.0-fast", Input: "isolated prompt"})
	}
	if err = s.Save(owner, detail.Workflow.ID, SaveReq{Name: "mixed", Nodes: nodes}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.SubmitVideoBatch(owner, detail.Workflow.ID, domain.VideoBatchRequest{ID: randHex(16), Mode: canvasBatchMode, NodeIDs: []string{"video0", "video1"}}); err == nil {
		t.Fatal("mixed connections accepted")
	}
	f, err := s.loadDefinition(owner, detail.Workflow.ID)
	if err != nil || f.VideoBatch != nil {
		t.Fatal(f.VideoBatch, err)
	}
}
