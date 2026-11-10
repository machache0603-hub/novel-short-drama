package app

import (
	"testing"

	"backend/internal/modules/workflow/domain"
)

func layoutItems(ids ...string) []domain.VideoBatchItem {
	items := []domain.VideoBatchItem{}
	for _, id := range ids {
		items = append(items, domain.VideoBatchItem{NodeID: id})
	}
	return items
}

func TestBatchGridFollowsLocalRowsAndColumns(t *testing.T) {
	wf := WorkflowDTO{Nodes: []NodeDTO{
		{ID: "a", X: 100, Y: 100}, {ID: "b", X: 380, Y: 108}, {ID: "c", X: 660, Y: 96},
		// 第二行第二列留空，本地手动拖动的小偏移对齐到同一行列。
		{ID: "d", X: 110, Y: 300}, {ID: "e", X: 650, Y: 310},
	}}
	got := batchGrid(wf, layoutItems("a", "b", "c", "d", "e"))
	want := map[string]batchCell{"a": {0, 0}, "b": {0, 1}, "c": {0, 2}, "d": {1, 0}, "e": {1, 2}}
	for id, cell := range want {
		if got[id] != cell {
			t.Fatalf("%s = %+v, want %+v", id, got[id], cell)
		}
	}
}

func TestBatchGridFallsBackToOrderWhenNodesOverlap(t *testing.T) {
	wf := WorkflowDTO{Nodes: []NodeDTO{{ID: "a", X: 10, Y: 10}, {ID: "b", X: 12, Y: 11}, {ID: "c", X: 14, Y: 9}}}
	got := batchGrid(wf, layoutItems("a", "b", "c"))
	seen := map[batchCell]bool{}
	for _, id := range []string{"a", "b", "c"} {
		if seen[got[id]] {
			t.Fatalf("cell reused: %+v", got)
		}
		seen[got[id]] = true
	}
	if got["a"] != (batchCell{0, 0}) || got["b"] != (batchCell{0, 1}) {
		t.Fatalf("order not kept: %+v", got)
	}
}

func TestBatchShapeUsesSquareForMixedRatios(t *testing.T) {
	video := func(ratio string) *VideoParamsDTO { return &VideoParamsDTO{AspectRatio: ratio} }
	wf := WorkflowDTO{Nodes: []NodeDTO{{ID: "a", Video: video("16:9")}, {ID: "b", Video: video("21:9")}, {ID: "c", Video: video("9:16")}}}
	if got := batchShape(wf, layoutItems("a", "b")); got != "landscape" {
		t.Fatalf("landscape batch = %s", got)
	}
	if got := batchShape(wf, layoutItems("c")); got != "portrait" {
		t.Fatalf("portrait batch = %s", got)
	}
	if got := batchShape(wf, layoutItems("a", "c")); got != "square" {
		t.Fatalf("mixed batch = %s", got)
	}
}

func retryJob(id, phase string, submitted bool) domain.BrowserVideoJob {
	return domain.BrowserVideoJob{ID: id, WorkflowID: "wf", DeviceID: "dev", Phase: phase, SubmissionStarted: submitted,
		Batch: &domain.BrowserVideoBatch{ID: "batch", RetryTarget: 1, Command: "submit", Verified: true}}
}

func TestBatchRetryStopsAfterTargetResults(t *testing.T) {
	state := domain.BrowserVideoState{Jobs: []domain.BrowserVideoJob{
		retryJob("a", "generating", true), retryJob("b", "accepted", true), retryJob("c", "attention", true), retryJob("d", "preparing", false),
	}}
	ids := batchRetryJobs(state, state.Jobs[0], "dev")
	if len(ids) != 2 || ids[0] != "a" || ids[1] != "b" {
		t.Fatalf("eligible = %v", ids)
	}
	// 画布出现第一个成片（开始回传）后，整批停止自动重试。
	state.Jobs[1].Phase = "downloading"
	if ids = batchRetryJobs(state, state.Jobs[0], "dev"); len(ids) != 0 {
		t.Fatalf("retry continued after target: %v", ids)
	}
	state.Jobs[1].Phase = "accepted"
	state.Jobs[0].Batch.RetryTarget = 0
	if batchRetryOpen(state, state.Jobs[0]) {
		t.Fatal("disabled batch still retries")
	}
}

func TestBatchSubmitPeersRespectPoolConcurrency(t *testing.T) {
	state := domain.BrowserVideoState{Jobs: []domain.BrowserVideoJob{retryJob("a", "preparing", false), retryJob("b", "preparing", false), retryJob("c", "preparing", false)}}
	for i := range state.Jobs {
		state.Jobs[i].Batch.Order = 2 - i
	}
	peers := batchSubmitPeers(state, state.Jobs[0], "dev")
	if len(peers) != 3 || peers[0] != "c" {
		t.Fatalf("personal peers = %v", peers)
	}
	state.Pool = &domain.BrowserPoolSettings{Enabled: true, Concurrency: 2}
	for i := range state.Jobs {
		state.Jobs[i].Pool = true
	}
	if peers = batchSubmitPeers(state, state.Jobs[0], "dev"); len(peers) != 2 {
		t.Fatalf("pool peers = %v", peers)
	}
	state.Jobs[2].Batch.Verified = false
	state.Jobs[1].Batch.Command = "wait"
	if peers = batchSubmitPeers(state, state.Jobs[0], "dev"); len(peers) != 1 || peers[0] != "a" {
		t.Fatalf("unverified or waiting job joined: %v", peers)
	}
}
