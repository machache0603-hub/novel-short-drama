package app

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"fmt"
	"testing"
	"time"
)

func preparedFixture(t *testing.T, count int) (*service, context.Context, string, string, domain.VideoBatchRequest) {
	t.Helper()
	s, ctx, token, device := browserFixture(t)
	s.imageDeliveryClosing = true
	t.Cleanup(func() { s.imageDeliveryCancel() })
	wf, err := s.Create(ctx, "批次屏障测试")
	if err != nil {
		t.Fatal(err)
	}
	nodes := make([]NodeDTO, count)
	ids := make([]string, count)
	for i := range nodes {
		ids[i] = fmt.Sprint("video-", i)
		nodes[i] = NodeDTO{ID: ids[i], Title: fmt.Sprint(70 + i), Role: "video", Model: "browser:" + device + ":seedance-2.0-fast", Input: "隔离测试", Video: &VideoParamsDTO{Mode: "omni", DurationSec: 15, Resolution: "720p", AspectRatio: "16:9"}}
	}
	if err = s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "批次屏障测试", Nodes: nodes}); err != nil {
		t.Fatal(err)
	}
	return s, domain.WithBrowserNativeReferences(domain.WithBrowserBatchCapability(ctx)), token, wf.Workflow.ID, domain.VideoBatchRequest{ID: "batch-prepare-fixture-0001", NodeIDs: ids, Mode: browserBatchMode}
}
func stagePrepared(t *testing.T, s *service, ctx context.Context, token string, j *domain.BrowserVideoJob) {
	t.Helper()
	if err := s.UpdateBrowserVideo(ctx, token, j.ID, domain.BrowserVideoEvent{Phase: "preparing", Target: &domain.BrowserVideoTarget{NodeID: "remote-" + j.NodeID, CanvasURL: "https://www.doubao.com/chat/12345"}}); err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateBrowserVideo(ctx, token, j.ID, domain.BrowserVideoEvent{Phase: "prepared"}); err != nil {
		t.Fatal(err)
	}
}
func TestPreparedBatchAllNodesBeforeAnySubmitAndRestart(t *testing.T) {
	s, ctx, token, wf, req := preparedFixture(t, 3)
	submitBatch(t, s, ctx, wf, req)
	for range 3 {
		advanceBatch(t, s, ctx, wf)
	}
	u, _ := workflowUser(ctx)
	st, _ := s.browserVideos.Load(ctx, u.ID)
	if len(st.Jobs) != 3 {
		t.Fatalf("only created %d jobs", len(st.Jobs))
	}
	if _, err := s.ClaimBrowserVideo(context.Background(), token); err == nil {
		t.Fatal("old extension bypassed capability")
	}
	ids := []string{}
	for n := range 3 {
		j, err := s.ClaimBrowserVideo(ctx, token)
		if err != nil || j == nil {
			t.Fatalf("claim %d: %v %v", n, j, err)
		}
		if j.Title != fmt.Sprint(70+n) || j.Batch.Command != "prepare" || j.Batch.SourceHash != "" {
			t.Fatalf("wrong worker job %+v", j)
		}
		ids = append(ids, j.ID)
		if err = s.UpdateBrowserVideo(ctx, token, j.ID, domain.BrowserVideoEvent{Phase: "submitting"}); err == nil {
			t.Fatal("early submit allowed")
		}
		stagePrepared(t, s, ctx, token, j)
		advanceBatch(t, s, ctx, wf)
	}
	b := readBatch(t, s, ctx, wf)
	if b.Phase != "verifying" {
		t.Fatalf("barrier %+v", b)
	}
	restarted := newTestService(t)
	restarted.repo = s.repo
	restarted.browserVideos = s.browserVideos
	restarted.imageDeliveryClosing = true
	t.Cleanup(func() { restarted.imageDeliveryCancel() })
	for range 3 {
		j, err := restarted.ClaimBrowserVideo(ctx, token)
		if err != nil || j == nil || j.Batch.Command != "verify" {
			t.Fatalf("verify claim %+v %v", j, err)
		}
		if err = restarted.UpdateBrowserVideo(ctx, token, j.ID, domain.BrowserVideoEvent{Phase: "verified"}); err != nil {
			t.Fatal(err)
		}
		advanceBatch(t, restarted, ctx, wf)
	}
	for _, id := range ids {
		j, err := restarted.ClaimBrowserVideo(ctx, token)
		if err != nil || j == nil || j.ID != id || j.Batch.Command != "submit" {
			t.Fatalf("submit claim %+v %v", j, err)
		}
		if err = restarted.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "submitting", SessionURL: j.Target.CanvasURL}); err != nil {
			t.Fatal(err)
		}
		if err = restarted.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "accepted", SessionURL: j.Target.CanvasURL}); err != nil {
			t.Fatal(err)
		}
	}
	advanceBatch(t, restarted, ctx, wf)
	if b = readBatch(t, restarted, ctx, wf); b.Phase != "tracking" {
		t.Fatalf("tracking %+v", b)
	}
	st, _ = s.browserVideos.Load(ctx, u.ID)
	if len(st.Jobs) != 3 {
		t.Fatal("recreated jobs")
	}
	for _, j := range st.Jobs {
		if !j.SubmissionStarted || j.Target.NodeID != "remote-"+j.NodeID {
			t.Fatal("lost original node")
		}
	}
}
func TestPreparedBatchPauseCancelAndChangedTitleGate(t *testing.T) {
	s, ctx, token, wf, req := preparedFixture(t, 2)
	submitBatch(t, s, ctx, wf, req)
	for range 2 {
		advanceBatch(t, s, ctx, wf)
	}
	j, _ := s.ClaimBrowserVideo(ctx, token)
	stagePrepared(t, s, ctx, token, j)
	if _, err := s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: req.ID, Action: "pause"}); err != nil {
		t.Fatal(err)
	}
	if job, err := s.ClaimBrowserVideo(ctx, token); err != nil || job != nil {
		t.Fatal("paused batch still dispatched", job, err)
	}
	if _, err := s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: req.ID, Action: "resume"}); err != nil {
		t.Fatal(err)
	}
	advanceBatch(t, s, ctx, wf)
	j, _ = s.ClaimBrowserVideo(ctx, token)
	f, _ := s.loadDefinition(ctx, wf)
	f.Workflow.Nodes[1].Title = "changed"
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateBrowserVideo(ctx, token, j.ID, domain.BrowserVideoEvent{Phase: "prepared"}); err == nil {
		t.Fatal("renamed local node accepted")
	}
	// Simulate crash immediately after cancellation intent, before browser-state writes.
	f, _ = s.loadDefinition(ctx, wf)
	f.VideoBatch.Batch.Status = "cancelled"
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	advanceBatch(t, s, ctx, wf)
	b := readBatch(t, s, ctx, wf)
	for _, item := range b.Items {
		if item.Status != "cancelled" {
			t.Fatalf("cancel checkpoint %+v", item)
		}
	}
	u, _ := workflowUser(ctx)
	st, _ := s.browserVideos.Load(ctx, u.ID)
	for _, job := range st.Jobs {
		if job.SubmissionStarted || job.Phase != "stopped" || !job.Published {
			t.Fatalf("cancelled job %+v", job)
		}
	}
}
func TestPreparedPoolCapacityAndHostedPin(t *testing.T) {
	s, _, devices, _ := poolFixture(t, 2, 2)
	ctx := testWorkflowContext()
	state, _ := s.browserVideos.Load(ctx, 0)
	a, b := devices[0]["deviceId"], devices[1]["deviceId"]
	ready := domain.BrowserVideoJob{ID: "first", OwnerID: 1, WorkflowID: "wf", DeviceID: a, Pool: true, Model: "seedance-2.0-fast", Phase: "prepared", Batch: &domain.BrowserVideoBatch{ID: "batch", Prepared: true, Command: "wait"}, Billing: &domain.BrowserPoolBilling{Ready: true}}
	state.Jobs = []domain.BrowserVideoJob{ready}
	queued := ready
	queued.ID = "second"
	queued.DeviceID = ""
	queued.Phase = "queued"
	queued.Batch = &domain.BrowserVideoBatch{ID: "batch", Command: "prepare"}
	if got := batchPoolCandidate(state, queued, time.Now(), false); got != a {
		t.Fatalf("prepared job wrongly consumed generation concurrency: %s", got)
	}
	second := ready
	second.ID = "second"
	state.Jobs = append(state.Jobs, second)
	if got := batchPoolCandidate(state, queued, time.Now(), false); got != b {
		t.Fatalf("daily reservation not enforced: %s", got)
	}
	second.DeviceID = b
	second.Phase = "preparing"
	second.Batch = &domain.BrowserVideoBatch{ID: "batch", Command: "submit"}
	ready.Phase = "generating"
	ready.SubmissionStarted = true
	state.Jobs = []domain.BrowserVideoJob{second, ready}
	if desiredHosted(state, time.Now()) != a {
		t.Fatal("switched away from submitted browser")
	}
	if batchSubmitCapacity(state, second) {
		t.Fatal("ignored configured concurrency")
	}
	// Cross-user jobs cannot be treated as the same batch, even with forged identifiers.
	other := ready
	other.OwnerID = 2
	if browserBatchSame(ready, other) {
		t.Fatal("cross-user batch collision")
	}
}

func TestPreparedPoolFullBatchQuotaAndSequentialSubmission(t *testing.T) {
	s, _, devices, billing := poolFixture(t, 2, 2)
	s.imageDeliveryClosing = true
	t.Cleanup(func() { s.imageDeliveryCancel() })
	ctx := domain.WithBrowserNativeReferences(domain.WithBrowserBatchCapability(testWorkflowContext()))
	wf, err := s.Create(ctx, "池批次测试")
	if err != nil {
		t.Fatal(err)
	}
	nodes := make([]NodeDTO, 4)
	ids := make([]string, 4)
	for i := range nodes {
		ids[i] = fmt.Sprint("pool-video-", i)
		nodes[i] = NodeDTO{ID: ids[i], Title: fmt.Sprint(i + 70), Role: "video", Model: "browser:pool:seedance-2.0-fast", Input: "隔离测试", Video: &VideoParamsDTO{Mode: "omni", DurationSec: 15, Resolution: "720p", AspectRatio: "16:9"}}
	}
	if err = s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "池批次测试", Nodes: nodes}); err != nil {
		t.Fatal(err)
	}
	req := domain.VideoBatchRequest{ID: "batch-pool-fixture-0001", NodeIDs: ids, Mode: browserBatchMode}
	// Lowering both accounts to one slot rejects the entire batch before any quote.
	initial, _ := s.browserVideos.Load(ctx, 0)
	for i := range initial.Devices {
		initial.Devices[i].Pool.DailyLimit = 1
	}
	if err = s.saveBrowserState(ctx, 0, initial); err != nil {
		t.Fatal(err)
	}
	if _, err = s.SubmitVideoBatch(ctx, wf.Workflow.ID, req); err == nil || len(billing.quotes) != 0 {
		t.Fatal("oversized batch entered preparation")
	}
	for i := range initial.Devices {
		initial.Devices[i].Pool.DailyLimit = 2
	}
	if err = s.saveBrowserState(ctx, 0, initial); err != nil {
		t.Fatal(err)
	}
	submitBatch(t, s, ctx, wf.Workflow.ID, req)
	for range 4 {
		advanceBatch(t, s, ctx, wf.Workflow.ID)
	}
	claim := func() (*domain.BrowserVideoJob, string, context.Context) {
		t.Helper()
		st, e := s.browserVideos.Load(ctx, 0)
		if e != nil {
			t.Fatal(e)
		}
		device := desiredHosted(st, time.Now())
		for _, d := range devices {
			if d["deviceId"] != device {
				continue
			}
			j, e := s.ClaimBrowserVideo(ctx, d["token"])
			if e != nil || j == nil {
				t.Fatalf("claim %s: %+v %v", device, j, e)
			}
			return j, d["token"], domain.WithBrowserAttempt(ctx, j.Attempt)
		}
		t.Fatalf("no desired account for batch: %+v", readBatch(t, s, ctx, wf.Workflow.ID))
		return nil, "", ctx
	}
	for range 4 {
		j, token, worker := claim()
		if j.Batch.Command != "prepare" {
			t.Fatalf("early command: %+v", j.Batch)
		}
		stagePrepared(t, s, worker, token, j)
		advanceBatch(t, s, ctx, wf.Workflow.ID)
	}
	st, _ := s.browserVideos.Load(ctx, 0)
	for _, d := range devices {
		if poolReserved(st, d["deviceId"]) != 2 {
			t.Fatal("quota reservations not distributed")
		}
	}
	for range 4 {
		j, token, worker := claim()
		if j.Batch.Command != "verify" {
			t.Fatalf("verification blocked by reservations: %+v", j.Batch)
		}
		if err = s.UpdateBrowserVideo(worker, token, j.ID, domain.BrowserVideoEvent{Phase: "verified"}); err != nil {
			t.Fatal(err)
		}
		advanceBatch(t, s, ctx, wf.Workflow.ID)
	}
	for i := range 4 {
		j, token, worker := claim()
		if j.NodeID != ids[i] || j.Batch.Command != "submit" {
			t.Fatalf("submission order: %+v", j)
		}
		if err = s.UpdateBrowserVideo(worker, token, j.ID, domain.BrowserVideoEvent{Phase: "submitting", SessionURL: j.Target.CanvasURL}); err != nil {
			t.Fatal(err)
		}
		if err = s.UpdateBrowserVideo(worker, token, j.ID, domain.BrowserVideoEvent{Phase: "accepted", SessionURL: j.Target.CanvasURL}); err != nil {
			t.Fatal(err)
		}
		st, _ = s.browserVideos.Load(ctx, 0)
		for _, other := range st.Jobs {
			if !other.SubmissionStarted && batchSubmitCapacity(st, other) {
				t.Fatal("concurrency exceeded")
			}
		}
		// Simulated upstream refusal completes the original task; no external generation.
		if err = s.UpdateBrowserVideo(worker, token, j.ID, domain.BrowserVideoEvent{Phase: "failed", ErrorCode: "content_review"}); err != nil {
			t.Fatal(err)
		}
		advanceBatch(t, s, ctx, wf.Workflow.ID)
	}
	if b := readBatch(t, s, ctx, wf.Workflow.ID); b.Status != "done" {
		t.Fatalf("batch not completed: %+v", b)
	}
	if len(billing.quotes) != 4 || len(billing.charged) != 0 || len(billing.refunded) != 4 {
		t.Fatalf("unexpected billing: %+v", billing)
	}
	st, _ = s.browserVideos.Load(ctx, 0)
	for _, d := range st.Devices {
		if d.Pool.Submitted != 2 || poolReserved(st, d.ID) != 0 {
			t.Fatal("quota counted more than once")
		}
	}
}
