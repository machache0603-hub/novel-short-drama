package app

import (
	"context"
	"slices"
	"testing"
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
