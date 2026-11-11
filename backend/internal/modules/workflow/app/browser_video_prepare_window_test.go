package app

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"fmt"
	"sync"
	"testing"
	"time"
)

func TestPreparedWindowAnchorsBeforeThreeClaimsAndRefills(t *testing.T) {
	s, ctx, token, wf, req := preparedFixture(t, 6)
	ctx = domain.WithBrowserPreparationWindow(ctx)
	submitBatch(t, s, ctx, wf, req)
	for range 6 {
		advanceBatch(t, s, ctx, wf)
	}
	first, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil || first == nil || len(first.Batch.PreparePeers) != 0 {
		t.Fatalf("unanchored claim: %v %v", first, err)
	}
	u, _ := workflowUser(ctx)
	count := func() int {
		st, e := s.browserVideos.Load(ctx, u.ID)
		if e != nil {
			t.Fatal(e)
		}
		n := 0
		for _, j := range st.Jobs {
			if batchPreparationEligible(j) {
				n++
			}
		}
		return n
	}
	if count() != 1 {
		t.Fatal("discovery must have one owner")
	}
	target := &domain.BrowserVideoTarget{NodeID: "remote-first", CanvasURL: "https://www.doubao.com/chat/12345"}
	if err = s.UpdateBrowserVideo(ctx, token, first.ID, domain.BrowserVideoEvent{Phase: "preparing", Target: target}); err != nil {
		t.Fatal(err)
	}
	// Concurrent polling/reconnection must not allocate more slots or attempts.
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			j, e := s.ClaimBrowserVideo(ctx, token)
			if e != nil || j == nil || len(j.Batch.PreparePeers) != 3 {
				t.Errorf("claim: %v %v", j, e)
			}
		}()
	}
	wg.Wait()
	if count() != 3 {
		t.Fatal("window not bounded to three")
	}
	j, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range j.Batch.PreparePeers {
		peer, e := s.BrowserVideoJob(ctx, token, p.ID)
		if e != nil || peer.Attempt != p.Attempt || peer.CanvasCache.URL != target.CanvasURL {
			t.Fatal("peer lost original canvas/attempt", e)
		}
		if e = s.UpdateBrowserVideo(ctx, token, p.ID, domain.BrowserVideoEvent{Phase: "submitting"}); e == nil {
			t.Fatal("preparation bypassed submit barrier")
		}
	}
	if err = s.UpdateBrowserVideo(ctx, token, first.ID, domain.BrowserVideoEvent{Phase: "prepared"}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.ClaimBrowserVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	if count() != 3 {
		t.Fatal("released slot not filled")
	}
	if _, err = s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: req.ID, Action: "pause"}); err != nil {
		t.Fatal(err)
	}
	if next, e := s.ClaimBrowserVideo(ctx, token); e != nil || next != nil {
		t.Fatal("paused batch claimed", e)
	}
}

func TestPreparedWindowLegacyAndOwnerIsolation(t *testing.T) {
	s, ctx, token, wf, req := preparedFixture(t, 4)
	submitBatch(t, s, ctx, wf, req)
	for range 4 {
		advanceBatch(t, s, ctx, wf)
	}
	first, _ := s.ClaimBrowserVideo(ctx, token)
	if err := s.UpdateBrowserVideo(ctx, token, first.ID, domain.BrowserVideoEvent{Phase: "preparing", Target: &domain.BrowserVideoTarget{NodeID: "remote", CanvasURL: "https://www.doubao.com/chat/12345"}}); err != nil {
		t.Fatal(err)
	}
	j, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil || len(j.Batch.PreparePeers) != 0 {
		t.Fatal("legacy worker changed", err)
	}
	u, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, u.ID)
	for _, job := range state.Jobs {
		if job.ID != first.ID && job.Phase != "queued" {
			t.Fatal("legacy fanout")
		}
	}
	base := state.Jobs[0]
	for _, change := range []func(*domain.BrowserVideoJob){func(j *domain.BrowserVideoJob) { j.OwnerID++ }, func(j *domain.BrowserVideoJob) { j.WorkflowID = "other" }, func(j *domain.BrowserVideoJob) { j.DeviceID = "other" }, func(j *domain.BrowserVideoJob) { j.Batch.Command = "wait" }, func(j *domain.BrowserVideoJob) { j.SubmissionStarted = true }} {
		queued := base
		queued.ID = "other"
		queued.Phase = "queued"
		batch := *base.Batch
		queued.Batch = &batch
		change(&queued)
		st := domain.BrowserVideoState{Jobs: []domain.BrowserVideoJob{base, queued}}
		claimBatchPreparationWindow(&st, u.ID, base.DeviceID, 0)
		if st.Jobs[1].Phase != "queued" {
			t.Fatal("unrelated or paused task claimed")
		}
	}
	if domain.BrowserPreparationWindowCapable(domain.WithBrowserPreparationWindow(context.Background())) {
		t.Fatal("missing batch protocol accepted")
	}
}

func TestPreparedWindowPoolKeepsCapacityAndAccountRules(t *testing.T) {
	s, _, devices, _ := poolFixture(t, 1, 1)
	state, _ := s.browserVideos.Load(testWorkflowContext(), 0)
	device := devices[0]["deviceId"]
	state.Devices[0].LastSeen = time.Now()
	state.Pool.Concurrency = 1
	for i := range 5 {
		job := domain.BrowserVideoJob{ID: fmt.Sprint(i), OwnerID: 1, WorkflowID: "wf", Pool: true, Model: "seedance-2.0-fast", Phase: "queued", Batch: &domain.BrowserVideoBatch{ID: "batch", Command: "prepare", Order: i}, Billing: &domain.BrowserPoolBilling{Ready: true}, Run: RunDTO{States: map[string]NodeRunDTO{}}}
		if i == 0 {
			job.Phase = "preparing"
			job.DeviceID = device
			job.Attempt = 1
			job.Target = &domain.BrowserVideoTarget{NodeID: "remote", CanvasURL: "https://www.doubao.com/chat/12345"}
		}
		state.Jobs = append(state.Jobs, job)
	}
	claimBatchPreparationWindow(&state, 0, device, 0)
	peers := batchPreparationPeers(state, state.Jobs[0], device)
	if len(peers) != 3 {
		t.Fatalf("pool window: %d", len(peers))
	}
	for _, p := range peers {
		if p.Attempt != 1 {
			t.Fatal("attempt changed")
		}
	}
	claimBatchPreparationWindow(&state, 0, device, 0)
	if len(batchPreparationPeers(state, state.Jobs[0], device)) != 3 {
		t.Fatal("window grew")
	}
	state.Jobs[0].Phase = "generating"
	state.Jobs[0].SubmissionStarted = true
	if batchSubmitCapacity(state, state.Jobs[1]) {
		t.Fatal("preparation bypassed generation capacity")
	}
	// A different batch owns the browser, so no new preparation may take it.
	state.Jobs[0].Batch.ID = "other"
	if batchPoolPreparationCandidate(state, state.Jobs[4], time.Now(), false, 3) != "" {
		t.Fatal("occupied account reused")
	}
}
