package app

import (
	"context"
	"fmt"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
)

func readyWholeBatch(t *testing.T, count int) (*service, context.Context, string, string, domain.BrowserBatchSubmitRequest) {
	t.Helper()
	s, ctx, token, wf, req := preparedFixture(t, count)
	ctx = domain.WithBrowserBatchAll(ctx)
	req.SubmitAll = true
	settings := domain.BrowserVideoState{Pool: &domain.BrowserPoolSettings{PrepareConcurrency: 3}}
	if err := s.browserVideos.Save(ctx, 0, settings); err != nil {
		t.Fatal(err)
	}
	submitBatch(t, s, ctx, wf, req)
	if count > 3 {
		// 100 项用完整的已核验持久快照测试许可，不重复数百次无关文件 I/O。
		// 准备/核对状态迁移由下方三项完整流程及全站租约测试覆盖。
		advanceBatch(t, s, ctx, wf)
		owner, device, state, err := s.browserAuth(ctx, token)
		if err != nil {
			t.Fatal(err)
		}
		first := state.Jobs[0]
		f, err := s.loadDefinition(ctx, wf)
		if err != nil {
			t.Fatal(err)
		}
		state.Jobs = nil
		for i, n := range f.Workflow.Nodes {
			j := first
			b := *first.Batch
			j.Batch = &b
			j.ID, j.NodeID, j.Title, j.DeviceID = "br_"+randHex(16), n.ID, n.Title, device
			j.Batch.Command, j.Batch.Prepared, j.Batch.Verified, j.Batch.Order = "submit", true, true, i
			j.Batch.SourceHash = videoBatchFingerprint(f.Workflow, n.ID, nil)
			j.Phase = "preparing"
			j.Target = &domain.BrowserVideoTarget{NodeID: "remote-" + n.ID, CanvasURL: "https://www.doubao.com/chat/12345"}
			j.Run.ID = j.ID
			j.Run.States = map[string]NodeRunDTO{n.ID: {Status: "running"}}
			state.Jobs = append(state.Jobs, j)
			item := &f.VideoBatch.Batch.Items[i]
			item.RunID, item.Status, item.Prepared, item.Verified = j.ID, "verified", true, true
		}
		f.VideoBatch.Batch.Phase = "submitting"
		if err = s.storeDefinition(ctx, f); err != nil {
			t.Fatal(err)
		}
		if err = s.saveBrowserState(ctx, owner, state); err != nil {
			t.Fatal(err)
		}
		return wholeBatchRequest(t, s, ctx, token, wf, count)
	}
	for range count {
		advanceBatch(t, s, ctx, wf)
	}
	for range count {
		job, err := s.ClaimBrowserVideo(ctx, token)
		if err != nil || job == nil || job.Batch.Command != "prepare" {
			t.Fatalf("prepare: %v %v", job, err)
		}
		if len(job.Batch.PreparePeers) > 3 {
			t.Fatal("preparation exceeded configured limit")
		}
		if job.ReferenceMode != "canvas-v1" || len(job.PromptParts) == 0 {
			t.Fatal("text-only task fell back to shared editor")
		}
		stagePrepared(t, s, ctx, token, job)
		advanceBatch(t, s, ctx, wf)
	}
	for range count {
		job, err := s.ClaimBrowserVideo(ctx, token)
		if err != nil || job == nil || job.Batch.Command != "verify" {
			t.Fatalf("verify: %v %v", job, err)
		}
		if err = s.UpdateBrowserVideo(ctx, token, job.ID, domain.BrowserVideoEvent{Phase: "verified"}); err != nil {
			t.Fatal(err)
		}
		advanceBatch(t, s, ctx, wf)
	}
	return wholeBatchRequest(t, s, ctx, token, wf, count)
}

func wholeBatchRequest(t *testing.T, s *service, ctx context.Context, token, wf string, count int) (*service, context.Context, string, string, domain.BrowserBatchSubmitRequest) {
	t.Helper()
	job, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil || job == nil || len(job.Batch.Peers) != count {
		t.Fatalf("whole peers: %v %v", job, err)
	}
	snapshot, err := s.BrowserBatchSnapshot(ctx, token, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	request := domain.BrowserBatchSubmitRequest{Permit: "whole-permit-fixture-0001"}
	for _, j := range snapshot.Jobs {
		request.Entries = append(request.Entries, domain.BrowserBatchSubmitEntry{ID: j.ID, Attempt: j.Attempt, NodeID: j.Target.NodeID})
	}
	return s, ctx, token, wf, request
}

func TestWholeBatch100AtomicPermitAndReplay(t *testing.T) {
	s, ctx, token, _, req := readyWholeBatch(t, 100)
	anchor := req.Entries[0].ID
	// 准备上限为 3，最终许可仍包含全部 100 项，且不能逐项绕过。
	if err := s.UpdateBrowserVideo(ctx, token, anchor, domain.BrowserVideoEvent{Phase: "submitting"}); err == nil {
		t.Fatal("single permit bypassed whole gate")
	}
	receipt, err := s.SubmitBrowserBatch(ctx, token, anchor, req)
	if err != nil || !receipt.Dispatch {
		t.Fatalf("permit: %+v %v", receipt, err)
	}
	receipt, err = s.SubmitBrowserBatch(ctx, token, anchor, req)
	if err != nil || receipt.Dispatch {
		t.Fatal("replay authorized again", err)
	}
	u, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, u.ID)
	for _, j := range state.Jobs {
		if !j.SubmissionStarted || j.Phase != "submitting" || j.Batch.SubmitPermit != req.Permit || j.Batch.PrepareUntil != 0 {
			t.Fatalf("partial commit %s", j.ID)
		}
	}
}

func TestWholeBatchRejectsPartialStaleStoppedAndPausedWithoutAnyIntent(t *testing.T) {
	for _, scenario := range []string{"partial", "attempt", "target", "paused", "stopped", "unavailable", "old-worker"} {
		t.Run(scenario, func(t *testing.T) {
			s, ctx, token, wf, req := readyWholeBatch(t, 3)
			anchor := req.Entries[0].ID
			switch scenario {
			case "partial":
				req.Entries = req.Entries[:2]
			case "attempt":
				req.Entries[1].Attempt++
			case "target":
				req.Entries[1].NodeID = "foreign"
			case "paused", "stopped":
				f, _ := s.loadDefinition(ctx, wf)
				if scenario == "paused" {
					f.VideoBatch.Batch.Status = "paused"
				} else {
					f.VideoBatch.Batch.Items[1].StopRequested = true
				}
				if err := s.storeDefinition(ctx, f); err != nil {
					t.Fatal(err)
				}
			case "unavailable":
				u, _ := workflowUser(ctx)
				st, _ := s.browserVideos.Load(ctx, u.ID)
				st.Jobs[1].Phase = "attention"
				if err := s.browserVideos.Save(ctx, u.ID, st); err != nil {
					t.Fatal(err)
				}
			case "old-worker":
				ctx = domain.WithBrowserBatchCapability(context.Background())
			}
			receipt, err := s.SubmitBrowserBatch(ctx, token, anchor, req)
			if err == nil || receipt.Dispatch {
				t.Fatalf("invalid group authorized %+v %v", receipt, err)
			}
			// 从认证读取原账号，避免旧工作端的空上下文影响断言。
			_, _, st, err := s.browserAuth(context.Background(), token)
			if err != nil {
				t.Fatal(err)
			}
			for _, j := range st.Jobs {
				if j.SubmissionStarted || j.Batch.SubmitPermit != "" {
					t.Fatalf("partial intent for %s", j.ID)
				}
			}
		})
	}
}

func TestWholePreparationGlobalLimitRestartAndExpiry(t *testing.T) {
	s, _, _, _ := browserFixture(t)
	ctx := context.Background()
	t.Cleanup(s.imageDeliveryCancel)
	if err := s.browserVideos.Save(ctx, 0, domain.BrowserVideoState{Pool: &domain.BrowserPoolSettings{PrepareConcurrency: 2}}); err != nil {
		t.Fatal(err)
	}
	state := func(owner int64) domain.BrowserVideoState {
		st := domain.BrowserVideoState{}
		for i := 0; i < 4; i++ {
			st.Jobs = append(st.Jobs, domain.BrowserVideoJob{ID: fmt.Sprintf("%d-%d", owner, i), OwnerID: owner, WorkflowID: fmt.Sprint(owner), DeviceID: "dev", Phase: "queued", NodeID: fmt.Sprint(i), Run: RunDTO{States: map[string]NodeRunDTO{}}, Batch: &domain.BrowserVideoBatch{ID: "batch", SubmitAll: true, Command: "prepare"}})
		}
		st.Jobs[0].Target = &domain.BrowserVideoTarget{NodeID: "original", CanvasURL: "https://www.doubao.com/chat/12345"}
		return st
	}
	a, b := state(1), state(2)
	granted, err := s.claimWholePreparation(ctx, &a, 1, "dev", 0)
	if err != nil || granted < 0 || len(s.browserPrepareLeases) != 2 {
		t.Fatal("first slots", granted, err, len(s.browserPrepareLeases))
	}
	if err = s.saveBrowserState(ctx, 1, a); err != nil {
		t.Fatal(err)
	}
	if n, e := s.claimWholePreparation(ctx, &b, 2, "dev", 0); e != nil || n >= 0 {
		t.Fatal("global cap bypassed", n, e)
	}
	s.browserPrepareInitialized = false
	if n, e := s.claimWholePreparation(ctx, &b, 2, "dev", 0); e != nil || n >= 0 {
		t.Fatal("restart lost leases", n, e)
	}
	for i := range a.Jobs {
		a.Jobs[i].Batch.PrepareUntil = time.Now().Unix() - 1
	}
	if err = s.saveBrowserState(ctx, 1, a); err != nil {
		t.Fatal(err)
	}
	if n, e := s.claimWholePreparation(ctx, &b, 2, "dev", 0); e != nil || n < 0 || len(s.browserPrepareLeases) != 2 {
		t.Fatal("expired slots not released", n, e)
	}
}

func TestWholePoolSubmitPeersIgnorePreparationAndLegacyGenerationCaps(t *testing.T) {
	st := domain.BrowserVideoState{Pool: &domain.BrowserPoolSettings{Enabled: true, Concurrency: 2, PrepareConcurrency: 30}}
	for i := 0; i < 100; i++ {
		j := retryJob(fmt.Sprint(i), "preparing", false)
		j.Pool = true
		j.Batch.SubmitAll = true
		j.Batch.Order = i
		st.Jobs = append(st.Jobs, j)
	}
	if len(batchSubmitPeers(st, st.Jobs[0], "dev")) != 100 {
		t.Fatal("whole submission was divided")
	}
	for i := range st.Jobs {
		st.Jobs[i].Batch.RetryEach = true
		st.Jobs[i].Phase = "generating"
		st.Jobs[i].SubmissionStarted = true
	}
	st.Jobs[0].Phase = "done"
	if len(batchRetryJobs(st, st.Jobs[1], "dev")) != 99 {
		t.Fatal("one success stopped unrelated retries")
	}
}

func TestWholePoolSettingsBoundsAndLegacyPreservation(t *testing.T) {
	s, admin, _, _ := poolFixture(t, 0, 0)
	dto, err := s.BrowserPool(admin)
	if err != nil || dto.PrepareConcurrency != 30 {
		t.Fatal("default", dto.PrepareConcurrency, err)
	}
	for _, n := range []int{1, 30, 100} {
		req := dto.BrowserPoolSettings
		req.PrepareConcurrency = n
		dto, err = s.SaveBrowserPool(admin, req)
		if err != nil || dto.PrepareConcurrency != n {
			t.Fatal("save", n, err)
		}
	}
	req := dto.BrowserPoolSettings
	req.PrepareConcurrency = 0
	dto, err = s.SaveBrowserPool(admin, req)
	if err != nil || dto.PrepareConcurrency != 100 {
		t.Fatal("legacy overwrote limit", err)
	}
	for _, n := range []int{-1, 101} {
		req = dto.BrowserPoolSettings
		req.PrepareConcurrency = n
		if _, e := s.SaveBrowserPool(admin, req); e == nil {
			t.Fatal("invalid limit accepted", n)
		}
	}
	if _, e := s.SaveBrowserPool(testWorkflowContext(), req); e == nil {
		t.Fatal("non-admin changed global limit")
	}
}

func TestWholeClaimContinuesOwnedLeaseWhenAnotherBatchCannotAcquire(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	ctx = domain.WithBrowserBatchAll(ctx)
	owner, _, st, err := s.browserAuth(ctx, token)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.browserVideos.Save(ctx, 0, domain.BrowserVideoState{Pool: &domain.BrowserPoolSettings{PrepareConcurrency: 1}}); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		j := retryJob(fmt.Sprint(i), "preparing", false)
		j.DeviceID = device
		j.Batch.ID = fmt.Sprint(i)
		j.Batch.SubmitAll = true
		j.Batch.Command = "prepare"
		j.Batch.Verified = false
		j.Run = RunDTO{States: map[string]NodeRunDTO{}}
		if i == 1 {
			j.Batch.PrepareUntil = time.Now().Unix() + 90
			j.Batch.LastClaim = time.Now().UnixNano()
		}
		st.Jobs = append(st.Jobs, j)
	}
	if err = s.browserVideos.Save(ctx, owner, st); err != nil {
		t.Fatal(err)
	}
	j, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil || j == nil || j.ID != "1" {
		t.Fatalf("owned work starved: %v %v", j, err)
	}
	if len(s.browserPrepareLeases) != 1 {
		t.Fatal("global limit bypassed")
	}
}
