package app

import (
	"context"
	"slices"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
)

// saveWithout 模拟画布删除任务块后的保存；explicit 为 false 时模拟不带删除清单的过期页面。
func saveWithout(t *testing.T, s *service, ctx context.Context, wf string, explicit bool, ids ...string) {
	t.Helper()
	f, err := s.loadDefinition(ctx, wf)
	if err != nil {
		t.Fatal(err)
	}
	nodes := slices.DeleteFunc(slices.Clone(f.Workflow.Nodes), func(n NodeDTO) bool { return slices.Contains(ids, n.ID) })
	req := SaveReq{Name: f.Workflow.Name, Nodes: nodes, Edges: f.Workflow.Edges}
	if explicit {
		req.DeletedNodeIDs = ids
	}
	if err := s.Save(ctx, wf, req); err != nil {
		t.Fatal(err)
	}
}

func TestPreparedBatchDeletedNodeStopsOnlyThatItem(t *testing.T) {
	s, ctx, _, wf, req := preparedFixture(t, 3)
	submitBatch(t, s, ctx, wf, req)
	advanceBatch(t, s, ctx, wf)
	advanceBatch(t, s, ctx, wf)
	saveWithout(t, s, ctx, wf, true, req.NodeIDs[0])
	b := readBatch(t, s, ctx, wf)
	if !b.Items[0].StopRequested || b.Items[1].StopRequested || b.Status != "running" {
		t.Fatalf("delete intent not persisted: %+v", b)
	}
	advanceBatch(t, s, ctx, wf)
	b = readBatch(t, s, ctx, wf)
	if b.Items[0].Status != "cancelled" || b.Items[1].Status == "cancelled" || b.Items[2].Status == "cancelled" || b.Status != "running" {
		t.Fatalf("remaining items must keep running: %+v", b)
	}
	u, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, u.ID)
	for _, j := range state.Jobs {
		if j.NodeID == req.NodeIDs[0] && (j.Phase != "stopped" || !j.Published) {
			t.Fatalf("deleted item job not stopped: %+v", j)
		}
		if j.NodeID != req.NodeIDs[0] && j.Phase == "stopped" {
			t.Fatalf("other item stopped: %+v", j)
		}
	}
}

func TestPreparedBatchDeletingEveryNodeCancelsBatch(t *testing.T) {
	s, ctx, _, wf, req := preparedFixture(t, 2)
	submitBatch(t, s, ctx, wf, req)
	advanceBatch(t, s, ctx, wf)
	saveWithout(t, s, ctx, wf, true, req.NodeIDs...)
	advanceBatch(t, s, ctx, wf)
	b := readBatch(t, s, ctx, wf)
	if b.Status != "cancelled" || b.Items[0].Status != "cancelled" || b.Items[1].Status != "cancelled" {
		t.Fatalf("batch not cancelled: %+v", b)
	}
	f, _ := s.loadDefinition(ctx, wf)
	if batchBusy(f.VideoBatch) {
		t.Fatal("cancelled batch still locks the canvas")
	}
}

func TestPreparedBatchStaleSaveWithoutDeleteListDoesNotStop(t *testing.T) {
	s, ctx, _, wf, req := preparedFixture(t, 2)
	submitBatch(t, s, ctx, wf, req)
	advanceBatch(t, s, ctx, wf)
	before := readBatch(t, s, ctx, wf).Version
	saveWithout(t, s, ctx, wf, false, req.NodeIDs[0])
	b := readBatch(t, s, ctx, wf)
	if b.Items[0].StopRequested || b.Version != before {
		t.Fatalf("stale save stopped the batch: %+v", b)
	}
}

func TestSerialBatchDeletedNodesCancelQueuedAndStopRunning(t *testing.T) {
	s, ctx, wf, req := batchFixture(t, 3)
	submitBatch(t, s, ctx, wf, req)
	advanceBatch(t, s, ctx, wf)
	first := readBatch(t, s, ctx, wf).Items[0]
	if first.Status != "running" {
		t.Fatalf("dispatch %+v", first)
	}
	saveWithout(t, s, ctx, wf, true, req.NodeIDs[0], req.NodeIDs[2])
	b := readBatch(t, s, ctx, wf)
	if b.Items[2].Status != "cancelled" || b.Items[2].Message != deletedBatchItemMessage || b.Items[1].Status != "queued" {
		t.Fatalf("queued delete not cancelled: %+v", b)
	}
	u, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, u.ID)
	if len(state.Jobs) != 1 || state.Jobs[0].ID != first.RunID || !browserTerminal(state.Jobs[0]) {
		t.Fatalf("running deleted item not stopped: %+v", state.Jobs)
	}
	advanceBatch(t, s, ctx, wf)
	advanceBatch(t, s, ctx, wf)
	b = readBatch(t, s, ctx, wf)
	if b.Items[1].Status == "cancelled" || b.Items[2].RunID != "" {
		t.Fatalf("remaining item lost or deleted item dispatched: %+v", b)
	}
}

func TestFinishedBatchReviewItemsDoNotBlockOtherTasks(t *testing.T) {
	s, ctx, _, wf, req := preparedFixture(t, 2)
	req.NodeIDs = req.NodeIDs[:1]
	submitBatch(t, s, ctx, wf, req)
	f, _ := s.loadDefinition(ctx, wf)
	f.VideoBatch.Batch.Status = "cancelled"
	f.VideoBatch.Batch.Items[0].Status = "review"
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	if _, err := s.StartRun(ctx, wf, "video-1", "single"); err != nil && strings.Contains(err.Error(), "正在处理批次") {
		t.Fatalf("finished batch with review items still locks the canvas: %v", err)
	}
	if _, err := s.StartRun(ctx, wf, "video-0", "single"); err == nil || !strings.Contains(err.Error(), "待核对") {
		t.Fatalf("review node must stay protected: %v", err)
	}
	f, _ = s.loadDefinition(ctx, wf)
	if !batchBusy(f.VideoBatch) || batchExecuting(f.VideoBatch) {
		t.Fatal("new batches must still wait for review items; single runs must not")
	}
}

func TestStopItemEndsReviewWaitInCancelledBatch(t *testing.T) {
	s, ctx, _, wf, req := preparedFixture(t, 2)
	submitBatch(t, s, ctx, wf, req)
	advanceBatch(t, s, ctx, wf)
	advanceBatch(t, s, ctx, wf)
	u, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, u.ID)
	for i := range state.Jobs {
		state.Jobs[i].Phase, state.Jobs[i].SubmissionStarted = "attention", true
	}
	if err := s.saveBrowserState(ctx, u.ID, state); err != nil {
		t.Fatal(err)
	}
	f, _ := s.loadDefinition(ctx, wf)
	f.VideoBatch.Batch.Status = "cancelled"
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	advanceBatch(t, s, ctx, wf)
	if b := readBatch(t, s, ctx, wf); b.Items[0].Status != "review" || b.Items[1].Status != "review" {
		t.Fatalf("fixture not in review: %+v", b)
	}
	for _, id := range req.NodeIDs {
		if _, err := s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: req.ID, Action: "stop-item", NodeID: id}); err != nil {
			t.Fatal(err)
		}
	}
	b := readBatch(t, s, ctx, wf)
	if b.Items[0].Status != "cancelled" || b.Items[1].Status != "cancelled" || b.Status != "cancelled" {
		t.Fatalf("review wait not ended: %+v", b)
	}
	f, _ = s.loadDefinition(ctx, wf)
	if batchBusy(f.VideoBatch) {
		t.Fatal("batch still blocks new batches after ending review waits")
	}
}

func TestFinishedBatchLeftoverJobsAreNotTheCanvasRun(t *testing.T) {
	s, ctx, _, wf, req := preparedFixture(t, 2)
	submitBatch(t, s, ctx, wf, req)
	advanceBatch(t, s, ctx, wf)
	advanceBatch(t, s, ctx, wf)
	u, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, u.ID)
	for i := range state.Jobs {
		state.Jobs[i].Phase, state.Jobs[i].SubmissionStarted = "attention", true
	}
	if err := s.saveBrowserState(ctx, u.ID, state); err != nil {
		t.Fatal(err)
	}
	detail, err := s.Get(ctx, wf)
	if err != nil || detail.LastRun == nil {
		t.Fatalf("active batch jobs should still project: %+v %v", detail.LastRun, err)
	}
	f, _ := s.loadDefinition(ctx, wf)
	f.VideoBatch.Batch.Status = "cancelled"
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	advanceBatch(t, s, ctx, wf)
	if b := readBatch(t, s, ctx, wf); b.Items[0].Status != "review" {
		t.Fatalf("fixture not in review: %+v", b)
	}
	detail, err = s.Get(ctx, wf)
	if err != nil || detail.LastRun != nil {
		t.Fatalf("finished batch leftovers still occupy the canvas: %+v %v", detail.LastRun, err)
	}
}

func TestFinishedBatchOrphanedReviewItemsEndWithoutBlockingOtherVideo(t *testing.T) {
	s, ctx, _, wf, req := preparedFixture(t, 3)
	req.NodeIDs = req.NodeIDs[:2]
	submitBatch(t, s, ctx, wf, req)
	advanceBatch(t, s, ctx, wf)
	advanceBatch(t, s, ctx, wf)
	u, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, u.ID)
	for i := range state.Jobs {
		state.Jobs[i].Phase, state.Jobs[i].SubmissionStarted = "attention", true
	}
	if err := s.saveBrowserState(ctx, u.ID, state); err != nil {
		t.Fatal(err)
	}
	f, _ := s.loadDefinition(ctx, wf)
	f.VideoBatch.Batch.Status = "cancelled"
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	advanceBatch(t, s, ctx, wf)
	// 修复上线前删除的任务块：定义里已没有该节点，也没有删除清单。
	f, _ = s.loadDefinition(ctx, wf)
	f.Workflow.Nodes = slices.DeleteFunc(f.Workflow.Nodes, func(n NodeDTO) bool { return n.ID == req.NodeIDs[0] })
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	// 原待核对节点继续保留；普通入口可以提交批次外的另一视频块。
	manual, err := s.StartRun(ctx, wf, "video-2", "single")
	if err != nil {
		t.Fatalf("old review blocked a different video: %v", err)
	}
	if _, err := s.StartRun(ctx, wf, req.NodeIDs[1], "single"); err == nil || !strings.Contains(err.Error(), "待核对") {
		t.Fatalf("original review node lost its reservation: %v", err)
	}
	advanceBatch(t, s, ctx, wf)
	b := readBatch(t, s, ctx, wf)
	if b.Items[0].Status != "cancelled" || !b.Items[0].StopRequested || b.Items[1].Status != "review" || b.Items[1].StopRequested {
		t.Fatalf("orphan not ended or present item touched: %+v", b.Items)
	}
	state, _ = s.browserVideos.Load(ctx, u.ID)
	for _, j := range state.Jobs {
		if j.NodeID == req.NodeIDs[0] && j.Phase != "stopped" {
			t.Fatalf("orphan job still observed: %+v", j.Phase)
		}
		if j.NodeID == req.NodeIDs[1] && j.Phase != "attention" {
			t.Fatalf("present review job changed: %+v", j.Phase)
		}
	}
	// 结束剩余待核对项后，同画布其他任务可以正常发送。
	if _, err := s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: req.ID, Action: "stop-item", NodeID: req.NodeIDs[1]}); err != nil {
		t.Fatal(err)
	}
	if run, err := s.RunStatus(ctx, wf, manual); err != nil || run.Status != "running" {
		t.Fatal("ending review affected the separate video", run, err)
	}
	if err := s.StopRun(ctx, wf, manual); err != nil {
		t.Fatal(err)
	}
	if _, err := s.StartRun(ctx, wf, "video-2", "single"); err != nil {
		t.Fatalf("canvas still blocked after ending leftovers: %v", err)
	}
}
