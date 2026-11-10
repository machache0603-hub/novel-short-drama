package app

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"slices"
	"strings"
	"testing"
)

// 把整批推进到发送屏障放行，返回按顺序排列的任务编号。
func preparedToSubmit(t *testing.T, s *service, ctx context.Context, token, wf string, count int) []string {
	t.Helper()
	for range count {
		advanceBatch(t, s, ctx, wf)
	}
	ids := []string{}
	for n := range count {
		j, err := s.ClaimBrowserVideo(ctx, token)
		if err != nil || j == nil {
			t.Fatalf("claim %d: %v %v", n, j, err)
		}
		ids = append(ids, j.ID)
		stagePrepared(t, s, ctx, token, j)
		advanceBatch(t, s, ctx, wf)
	}
	for range count {
		j, err := s.ClaimBrowserVideo(ctx, token)
		if err != nil || j == nil || j.Batch.Command != "verify" {
			t.Fatalf("verify claim %+v %v", j, err)
		}
		if err = s.UpdateBrowserVideo(ctx, token, j.ID, domain.BrowserVideoEvent{Phase: "verified"}); err != nil {
			t.Fatal(err)
		}
		advanceBatch(t, s, ctx, wf)
	}
	return ids
}

func TestPreparedBatchSimultaneousSubmitAndAutoRetry(t *testing.T) {
	s, ctx, token, wf, req := preparedFixture(t, 3)
	b := submitBatch(t, s, ctx, wf, req)
	if b.RetryTarget != 1 {
		t.Fatalf("default retry target = %d", b.RetryTarget)
	}
	ids := preparedToSubmit(t, s, ctx, token, wf, 3)
	j, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil || j == nil || j.Batch.Command != "submit" {
		t.Fatalf("submit claim %+v %v", j, err)
	}
	// 坐标重叠的本地任务按顺序排成一行；屏障放行后整批在同一名单内。
	if !j.Batch.Layout || j.Batch.Shape != "landscape" || len(j.Batch.Peers) != 3 || !slices.Equal(j.Batch.Peers, ids) {
		t.Fatalf("layout/peers %+v", j.Batch)
	}
	if j.Batch.Retry || len(j.Batch.RetryJobs) != 0 {
		t.Fatal("retry opened before submission")
	}
	canvas := j.Target.CanvasURL
	// 同一时刻取得全部发送许可，不需要等待前一项受理。
	for _, id := range ids {
		if err = s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "submitting", SessionURL: canvas}); err != nil {
			t.Fatalf("submitting %s: %v", id, err)
		}
	}
	for _, id := range ids {
		if err = s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "accepted", SessionURL: canvas}); err != nil {
			t.Fatal(err)
		}
	}
	advanceBatch(t, s, ctx, wf)
	j, err = s.ClaimBrowserVideo(ctx, token)
	if err != nil || j == nil || !j.Batch.Retry || len(j.Batch.RetryJobs) != 3 || j.Batch.RetryLeft != 1 || len(j.Batch.Peers) != 0 {
		t.Fatalf("retry claim %+v %v", j, err)
	}
	// 原节点重试次数只增不减，并显示在任务进度里。
	if err = s.UpdateBrowserVideo(ctx, token, ids[0], domain.BrowserVideoEvent{Phase: "generating", Retries: 2}); err != nil {
		t.Fatal(err)
	}
	if err = s.UpdateBrowserVideo(ctx, token, ids[0], domain.BrowserVideoEvent{Phase: "generating", Retries: 1}); err != nil {
		t.Fatal(err)
	}
	advanceBatch(t, s, ctx, wf)
	b = readBatch(t, s, ctx, wf)
	i := slices.IndexFunc(b.Items, func(item domain.VideoBatchItem) bool { return item.RunID == ids[0] })
	if b.Items[i].Retries != 2 || b.Items[i].Progress == nil || !strings.Contains(b.Items[i].Progress.Label, "第 2 次") || b.Items[i].Status != "running" {
		t.Fatalf("retry item %+v %+v", b.Items[i], b.Items[i].Progress)
	}
	if err = s.UpdateBrowserVideo(ctx, token, ids[0], domain.BrowserVideoEvent{Phase: "generating", Retries: -1}); err == nil {
		t.Fatal("negative retry count accepted")
	}
	// 画布出现第一个成片后，整批关闭自动重试；其余失败按原规则结束。
	if err = s.UpdateBrowserVideo(ctx, token, ids[1], domain.BrowserVideoEvent{Phase: "downloading"}); err != nil {
		t.Fatal(err)
	}
	for range 3 {
		j, err = s.ClaimBrowserVideo(ctx, token)
		if err != nil || j == nil || j.Batch.Retry || len(j.Batch.RetryJobs) != 0 || j.Batch.RetryLeft != 0 {
			t.Fatalf("retry still open %+v %v", j, err)
		}
	}
	if err = s.UpdateBrowserVideo(ctx, token, ids[2], domain.BrowserVideoEvent{Phase: "failed", ErrorCode: "uncertain"}); err != nil {
		t.Fatal(err)
	}
	advanceBatch(t, s, ctx, wf)
	b = readBatch(t, s, ctx, wf)
	i = slices.IndexFunc(b.Items, func(item domain.VideoBatchItem) bool { return item.RunID == ids[2] })
	if b.Items[i].Status != "failed" {
		t.Fatalf("failed item %+v", b.Items[i])
	}
}

func TestPreparedBatchRetryTargetOptionsAndCancel(t *testing.T) {
	s, ctx, token, wf, req := preparedFixture(t, 2)
	bad := 101
	req.RetryTarget = &bad
	if _, err := s.SubmitVideoBatch(ctx, wf, req); err == nil {
		t.Fatal("out-of-range retry target accepted")
	}
	off := 0
	req.RetryTarget = &off
	if b := submitBatch(t, s, ctx, wf, req); b.RetryTarget != 0 {
		t.Fatalf("retry target = %d", b.RetryTarget)
	}
	ids := preparedToSubmit(t, s, ctx, token, wf, 2)
	for _, id := range ids {
		if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "submitting", SessionURL: "https://www.doubao.com/chat/12345"}); err != nil {
			t.Fatal(err)
		}
		if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "accepted", SessionURL: "https://www.doubao.com/chat/12345"}); err != nil {
			t.Fatal(err)
		}
	}
	j, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil || j == nil || j.Batch.Retry || len(j.Batch.RetryJobs) != 0 {
		t.Fatalf("disabled batch retries %+v %v", j, err)
	}
	// 关闭自动重试的批次不接受重试记录。
	if err = s.UpdateBrowserVideo(ctx, token, ids[0], domain.BrowserVideoEvent{Phase: "generating", Retries: 1}); err == nil {
		t.Fatal("retry count accepted for disabled batch")
	}
}

func TestPreparedBatchCancelClosesAutoRetry(t *testing.T) {
	s, ctx, token, wf, req := preparedFixture(t, 2)
	b := submitBatch(t, s, ctx, wf, req)
	ids := preparedToSubmit(t, s, ctx, token, wf, 2)
	for _, id := range ids {
		if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "submitting", SessionURL: "https://www.doubao.com/chat/12345"}); err != nil {
			t.Fatal(err)
		}
		if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "accepted", SessionURL: "https://www.doubao.com/chat/12345"}); err != nil {
			t.Fatal(err)
		}
	}
	advanceBatch(t, s, ctx, wf)
	if j, err := s.ClaimBrowserVideo(ctx, token); err != nil || j == nil || !j.Batch.Retry {
		t.Fatalf("retry not open %+v %v", j, err)
	}
	if _, err := s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: b.ID, Action: "cancel"}); err != nil {
		t.Fatal(err)
	}
	// 取消后已提交任务继续跟踪原结果，但不再自动重试。
	j, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil || j == nil || j.Batch.Retry || len(j.Batch.RetryJobs) != 0 || j.Phase != "accepted" {
		t.Fatalf("retry after cancel %+v %v", j, err)
	}
}
