package app

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"strings"
	"testing"
	"time"
)

func TestPreparedBatchLocalFailureDoesNotStopOtherPreparation(t *testing.T) {
	s, ctx, token, wf, req := preparedFixture(t, 3)
	submitBatch(t, s, ctx, wf, req)
	for range 3 {
		advanceBatch(t, s, ctx, wf)
	}
	first, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil || first == nil {
		t.Fatalf("claim: %v", err)
	}
	err = s.UpdateBrowserVideo(ctx, token, first.ID, domain.BrowserVideoEvent{Phase: "attention", ErrorCode: "node_creation_unconfirmed", Preparation: &domain.BrowserVideoPreparation{Step: "recover-planned-node"}})
	if err != nil {
		t.Fatal(err)
	}
	advanceBatch(t, s, ctx, wf)
	b := readBatch(t, s, ctx, wf)
	if b.Status != "running" || b.Items[0].Status != "attention" {
		t.Fatalf("other preparation blocked: %+v", b)
	}
	for range 2 {
		j, err := s.ClaimBrowserVideo(ctx, token)
		if err != nil || j == nil || j.ID == first.ID {
			t.Fatalf("wrong claim: %+v %v", j, err)
		}
		stagePrepared(t, s, ctx, token, j)
		advanceBatch(t, s, ctx, wf)
	}
	b = readBatch(t, s, ctx, wf)
	if b.Status != "paused" || b.Items[1].Status != "prepared" || b.Items[2].Status != "prepared" {
		t.Fatalf("wrong barrier: %+v", b)
	}
	for _, item := range b.Items {
		if item.Submitted {
			t.Fatal("submitted before all items verified")
		}
	}
	if _, err := s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: req.ID, Action: "resume"}); err != nil {
		t.Fatal(err)
	}
	advanceBatch(t, s, ctx, wf)
	j, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil || j == nil || j.ID != first.ID {
		t.Fatalf("did not resume original job: %+v %v", j, err)
	}
	stagePrepared(t, s, ctx, token, j)
	advanceBatch(t, s, ctx, wf)
	if readBatch(t, s, ctx, wf).Phase != "verifying" {
		t.Fatal("verification barrier missing")
	}
}

func TestPreparedBatchFairObservationAndDownloadDoNotBlockSending(t *testing.T) {
	ctx := domain.WithBrowserBatchCapability(context.Background())
	st := domain.BrowserVideoState{Jobs: []domain.BrowserVideoJob{
		{ID: "download", DeviceID: "device", Phase: "downloading", SubmissionStarted: true, Batch: &domain.BrowserVideoBatch{ID: "batch", LastClaim: time.Now().Add(-20 * time.Second).UnixNano()}},
		{ID: "send", DeviceID: "device", Phase: "preparing", Batch: &domain.BrowserVideoBatch{ID: "batch", Command: "submit", LastClaim: time.Now().UnixNano()}},
	}}
	i, _, err := claimPreparedBrowser(ctx, &st, 1, "device")
	if err != nil || i != 0 {
		t.Fatalf("download not observed: %d %v", i, err)
	}
	i, _, err = claimPreparedBrowser(ctx, &st, 1, "device")
	if err != nil || i != 1 {
		t.Fatalf("download monopolized worker: %d %v", i, err)
	}
	st.Jobs[1].Phase, st.Jobs[1].SubmissionStarted = "submitting", true
	st.Jobs[0].Batch.LastClaim = 0
	i, _, err = claimPreparedBrowser(ctx, &st, 1, "device")
	if err != nil || i != 1 {
		t.Fatal("unknown send receipt must be reconciled first")
	}
	st.Jobs[1].Phase = "accepted"
	i, _, err = claimPreparedBrowser(ctx, &st, 1, "device")
	if err != nil || i != 0 {
		t.Fatal("accepted generation must not hold worker until completion")
	}
}

func TestBrowserNodeCreationNoticeDoesNotImplyGenerationSubmission(t *testing.T) {
	for _, pool := range []bool{false, true} {
		j := domain.BrowserVideoJob{Pool: pool, ErrorCode: "uncertain", Preparation: &domain.BrowserVideoPreparation{Step: "recover-node"}}
		if message := browserJobMessage(j); !strings.Contains(message, "尚未提交生成") {
			t.Fatal(message)
		}
		j.SubmissionStarted = true
		if strings.Contains(browserJobMessage(j), "尚未提交生成") {
			t.Fatal("unknown submitted job mislabeled")
		}
	}
}
