package app

import (
	"context"
	"testing"

	"backend/internal/modules/workflow/domain"
)

func TestPreparedBatchStopOneAcrossPreparationStates(t *testing.T) {
	for _, phase := range []string{"queued", "preparing", "attention", "prepared", "verified"} {
		t.Run(phase, func(t *testing.T) {
			s, ctx, _, wf, req := preparedFixture(t, 2)
			submitBatch(t, s, ctx, wf, req)
			advanceBatch(t, s, ctx, wf)
			advanceBatch(t, s, ctx, wf)
			u, _ := workflowUser(ctx)
			state, _ := s.browserVideos.Load(ctx, u.ID)
			state.Jobs[0].Phase = phase
			if err := s.saveBrowserState(ctx, u.ID, state); err != nil {
				t.Fatal(err)
			}
			ids := []string{state.Jobs[0].ID, state.Jobs[1].ID}
			action := domain.VideoBatchAction{ID: req.ID, Action: "stop-item", NodeID: req.NodeIDs[0]}
			first, err := s.ControlVideoBatch(ctx, wf, action)
			if err != nil || first.Status != "paused" || first.Items[0].Status != "cancelled" || first.Items[1].Status != "queued" {
				t.Fatalf("stop: %+v %v", first, err)
			}
			again, err := s.ControlVideoBatch(ctx, wf, action)
			if err != nil || again.Version != first.Version {
				t.Fatalf("repeat is not idempotent: %+v %v", again, err)
			}
			state, _ = s.browserVideos.Load(ctx, u.ID)
			if len(state.Jobs) != 2 || state.Jobs[0].ID != ids[0] || state.Jobs[1].ID != ids[1] || !state.Jobs[0].Published || state.Jobs[0].Phase != "stopped" || state.Jobs[1].Batch.Command != "wait" {
				t.Fatal("lost job/checkpoint or continued another item")
			}
		})
	}
}

func TestPreparedBatchCancelledItemDoesNotBlockRemainingBarrier(t *testing.T) {
	s, ctx, token, wf, req := preparedFixture(t, 2)
	submitBatch(t, s, ctx, wf, req)
	// Cancel before this item even gets a browser job ID.
	if _, err := s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: req.ID, Action: "stop-item", NodeID: req.NodeIDs[0]}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: req.ID, Action: "resume"}); err != nil {
		t.Fatal(err)
	}
	advanceBatch(t, s, ctx, wf)
	j, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil || j == nil || j.NodeID != req.NodeIDs[1] {
		t.Fatalf("wrong remaining task: %+v %v", j, err)
	}
	stagePrepared(t, s, ctx, token, j)
	advanceBatch(t, s, ctx, wf)
	j, err = s.ClaimBrowserVideo(ctx, token)
	if err != nil || j.Batch.Command != "verify" {
		t.Fatalf("verify blocked: %+v %v", j, err)
	}
	if err = s.UpdateBrowserVideo(ctx, token, j.ID, domain.BrowserVideoEvent{Phase: "verified"}); err != nil {
		t.Fatal(err)
	}
	advanceBatch(t, s, ctx, wf)
	j, err = s.ClaimBrowserVideo(ctx, token)
	if err != nil || j.Batch.Command != "submit" {
		t.Fatalf("submit blocked: %+v %v", j, err)
	}
	if err = s.UpdateBrowserVideo(ctx, token, j.ID, domain.BrowserVideoEvent{Phase: "submitting", SessionURL: j.Target.CanvasURL}); err != nil {
		t.Fatal(err)
	}
	u, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, u.ID)
	if len(state.Jobs) != 1 || readBatch(t, s, ctx, wf).Items[0].RunID != "" {
		t.Fatal("cancelled item was recreated")
	}
}

func TestPreparedBatchStopIntentSurvivesRestartAndLastStopUnlocks(t *testing.T) {
	s, ctx, _, wf, req := preparedFixture(t, 1)
	submitBatch(t, s, ctx, wf, req)
	advanceBatch(t, s, ctx, wf)
	f, _ := s.loadDefinition(ctx, wf)
	f.VideoBatch.Batch.Items[0].StopRequested = true
	f.VideoBatch.Batch.Status = "paused"
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	restarted := newTestService(t)
	restarted.repo = s.repo
	restarted.browserVideos = s.browserVideos
	restarted.imageDeliveryClosing = true
	t.Cleanup(func() { restarted.imageDeliveryCancel() })
	advanceBatch(t, restarted, ctx, wf)
	b := readBatch(t, restarted, ctx, wf)
	if b.Status != "cancelled" || b.Items[0].Status != "cancelled" {
		t.Fatalf("not reconciled: %+v", b)
	}
	f, _ = restarted.loadDefinition(ctx, wf)
	if batchBusy(f.VideoBatch) {
		t.Fatal("finished batch still locked")
	}
	if _, err := restarted.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: req.ID, Action: "stop-item", NodeID: "foreign"}); err == nil {
		t.Fatal("foreign item accepted")
	}
}

func TestPreparedBatchOldStopRouteUsesSameIntent(t *testing.T) {
	s, ctx, _, wf, req := preparedFixture(t, 2)
	submitBatch(t, s, ctx, wf, req)
	advanceBatch(t, s, ctx, wf)
	advanceBatch(t, s, ctx, wf)
	id := readBatch(t, s, ctx, wf).Items[0].RunID
	if err := s.stopBrowserVideo(ctx, wf, id); err != nil {
		t.Fatal(err)
	}
	b := readBatch(t, s, ctx, wf)
	if !b.Items[0].StopRequested || b.Items[0].Status != "cancelled" || b.Status != "paused" {
		t.Fatalf("old route differs: %+v", b)
	}
	if _, err := s.ControlVideoBatch(context.Background(), wf, domain.VideoBatchAction{ID: req.ID, Action: "stop-item", NodeID: req.NodeIDs[1]}); err == nil {
		t.Fatal("anonymous stop accepted")
	}
}

func TestPreparedBatchCancelThenEndSubmittedWait(t *testing.T) {
	s, ctx, token, wf, req := preparedFixture(t, 2)
	submitBatch(t, s, ctx, wf, req)
	advanceBatch(t, s, ctx, wf)
	advanceBatch(t, s, ctx, wf)
	u, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, u.ID)
	state.Jobs[0].SubmissionStarted = true
	state.Jobs[0].Phase = "accepted"
	state.Jobs[0].Target = &domain.BrowserVideoTarget{NodeID: "original-node", CanvasURL: "https://www.doubao.com/chat/12345"}
	id := state.Jobs[0].ID
	if err := s.saveBrowserState(ctx, u.ID, state); err != nil {
		t.Fatal(err)
	}
	b, err := s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: req.ID, Action: "cancel"})
	if err != nil || b.Items[0].Status != "running" || b.Items[1].Status != "cancelled" {
		t.Fatalf("batch cancel touched submitted item: %+v %v", b, err)
	}
	b, err = s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: req.ID, Action: "stop-item", NodeID: req.NodeIDs[0]})
	if err != nil || b.Status != "cancelled" || b.Items[0].Status != "cancelled" {
		t.Fatalf("end wait: %+v %v", b, err)
	}
	state, _ = s.browserVideos.Load(ctx, u.ID)
	if len(state.Jobs) != 2 || !state.Jobs[0].SubmissionStarted || state.Jobs[0].Target.NodeID != "original-node" || state.Jobs[0].ID != id || !state.Jobs[0].Published {
		t.Fatal("lost original submission identity")
	}
	// Late events cannot revive the stopped wait or generate another job.
	_ = s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "generating"})
	advanceBatch(t, s, ctx, wf)
	state, _ = s.browserVideos.Load(ctx, u.ID)
	if state.Jobs[0].Phase != "stopped" || len(state.Jobs) != 2 || readBatch(t, s, ctx, wf).Items[0].Status != "cancelled" {
		t.Fatal("late event revived cancelled task")
	}
}

func TestPreparedBatchStopDispatchIntentBeforeJobExists(t *testing.T) {
	for _, action := range []string{"cancel", "stop-item"} {
		t.Run(action, func(t *testing.T) {
			s, ctx, _, wf, req := preparedFixture(t, 1)
			submitBatch(t, s, ctx, wf, req)
			f, _ := s.loadDefinition(ctx, wf)
			f.VideoBatch.Batch.Items[0].Status = "dispatching"
			f.VideoBatch.Batch.Items[0].RunID = "br_intent_not_created"
			if err := s.storeDefinition(ctx, f); err != nil {
				t.Fatal(err)
			}
			if _, err := s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: req.ID, Action: action, NodeID: req.NodeIDs[0]}); err != nil {
				t.Fatal(err)
			}
			advanceBatch(t, s, ctx, wf)
			b := readBatch(t, s, ctx, wf)
			if b.Status != "cancelled" || b.Items[0].Status != "cancelled" {
				t.Fatalf("cancel stuck: %+v", b)
			}
			u, _ := workflowUser(ctx)
			state, _ := s.browserVideos.Load(ctx, u.ID)
			if len(state.Jobs) != 0 {
				t.Fatal("created a cancelled job")
			}
		})
	}
}

func TestPreparedBatchStopKeepsAlreadyPublishedSuccess(t *testing.T) {
	s, ctx, _, wf, req := preparedFixture(t, 1)
	submitBatch(t, s, ctx, wf, req)
	advanceBatch(t, s, ctx, wf)
	u, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, u.ID)
	state.Jobs[0].Phase = "done"
	state.Jobs[0].Published = true
	state.Jobs[0].SubmissionStarted = true
	if err := s.saveBrowserState(ctx, u.ID, state); err != nil {
		t.Fatal(err)
	}
	b, err := s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: req.ID, Action: "stop-item", NodeID: req.NodeIDs[0]})
	if err != nil || b.Items[0].Status != "done" || b.Status != "done" {
		t.Fatalf("success was disguised as cancellation: %+v %v", b, err)
	}
}

func TestPreparedPoolStoppedItemDoesNotConsumeRemainingCapacity(t *testing.T) {
	s, _, _, _ := poolFixture(t, 1, 2)
	s.imageDeliveryClosing = true
	t.Cleanup(func() { s.imageDeliveryCancel() })
	ctx := domain.WithBrowserNativeReferences(domain.WithBrowserBatchCapability(testWorkflowContext()))
	wf, err := s.Create(ctx, "取消后额度测试")
	if err != nil {
		t.Fatal(err)
	}
	nodes := []NodeDTO{
		{ID: "a", Title: "1", Role: "video", Model: "browser:pool:seedance-2.0-fast", Input: "隔离测试", Video: &VideoParamsDTO{Mode: "omni", DurationSec: 15, Resolution: "720p", AspectRatio: "16:9"}},
		{ID: "b", Title: "2", Role: "video", Model: "browser:pool:seedance-2.0-fast", Input: "隔离测试", Video: &VideoParamsDTO{Mode: "omni", DurationSec: 15, Resolution: "720p", AspectRatio: "16:9"}},
	}
	if err = s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "取消后额度测试", Nodes: nodes}); err != nil {
		t.Fatal(err)
	}
	req := domain.VideoBatchRequest{ID: "batch-pool-stop-fixture-001", NodeIDs: []string{"a", "b"}, Mode: browserBatchMode}
	submitBatch(t, s, ctx, wf.Workflow.ID, req)
	if _, err = s.ControlVideoBatch(ctx, wf.Workflow.ID, domain.VideoBatchAction{ID: req.ID, Action: "stop-item", NodeID: "a"}); err != nil {
		t.Fatal(err)
	}
	state, _ := s.browserVideos.Load(ctx, 0)
	state.Devices[0].Pool.DailyLimit = 1
	if err = s.saveBrowserState(ctx, 0, state); err != nil {
		t.Fatal(err)
	}
	if _, err = s.ControlVideoBatch(ctx, wf.Workflow.ID, domain.VideoBatchAction{ID: req.ID, Action: "resume"}); err != nil {
		t.Fatal(err)
	}
	advanceBatch(t, s, ctx, wf.Workflow.ID)
	b := readBatch(t, s, ctx, wf.Workflow.ID)
	state, _ = s.browserVideos.Load(ctx, 0)
	if b.Status != "running" || len(state.Jobs) != 1 || state.Jobs[0].NodeID != "b" {
		t.Fatalf("cancelled item still reserves capacity: %+v", b)
	}
}
