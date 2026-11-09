package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

func invalidCanvasSave() SaveReq {
	return SaveReq{Name: "保留草稿", Nodes: []NodeDTO{{ID: "image", Role: roleImage, Input: "未保存草稿", ImageCurrentID: "missing"}}}
}

func assertImageSaveError(t *testing.T, err error) {
	t.Helper()
	var public *errs.Error
	if !errors.Is(err, ErrInvalidImage) || !errors.As(err, &public) || public.Code != 60023 || err.Error() != ErrInvalidImage.Error() || domain.ImageInternalReason(err) != "current_missing" {
		t.Fatalf("保存错误被改变: %v", err)
	}
}

func TestCanvasSaveUsageWindowAndSkippedCount(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	ctx := testWorkflowContext()
	wf, err := s.Create(ctx, "原画布")
	if err != nil {
		t.Fatal(err)
	}
	before, err := s.repo.Load(ctx, wf.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 11, 9, 0, 0, 0, 0, time.UTC)
	s.canvasSaveUsage.now = func() time.Time { return now }
	for i := 0; i < 10; i++ {
		req := invalidCanvasSave()
		assertImageSaveError(t, s.Save(ctx, wf.Workflow.ID, req))
		if req.Nodes[0].Input != "未保存草稿" {
			t.Fatal("丢失请求草稿")
		}
	}
	if got := usageList(t, s); len(got) != 1 || got[0].Status != "rejected" || got[0].WalletTracked || got[0].Usage != nil {
		t.Fatalf("窗口内应只有一条无费用的拒绝记录: %+v", got)
	}
	now = now.Add(time.Minute + time.Nanosecond)
	assertImageSaveError(t, s.Save(ctx, wf.Workflow.ID, invalidCanvasSave()))
	rows := usageList(t, s)
	if len(rows) != 2 {
		t.Fatalf("窗口后记录数: %d", len(rows))
	}
	full, err := s.usage.Get(ctx, rows[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, event := range full.Events {
		found = found || event.Message == "期间另有 9 次相同拒绝"
	}
	if !found || full.InternalReason != "current_missing" {
		t.Fatalf("缺少拒绝次数汇总: %+v", full)
	}
	after, err := s.repo.Load(ctx, wf.Workflow.ID)
	if err != nil || !reflect.DeepEqual(before, after) {
		t.Fatal("失败保存改写了原画布", err)
	}
}

func TestCanvasSaveUsageSeparatesUserWorkflowAndReason(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	for _, item := range []struct {
		user             int64
		workflow, reason string
	}{
		{1, "wf_a", "current_missing"}, {1, "wf_b", "current_missing"},
		{1, "wf_a", "attachment_invalid"}, {2, "wf_a", "current_missing"},
	} {
		ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: item.user})
		for i := 0; i < 10; i++ {
			s.recordCanvasSaveRejection(ctx, item.workflow, domain.InvalidImage(item.reason))
		}
	}
	if rows := usageList(t, s); len(rows) != 4 {
		t.Fatalf("不同键应独立记录: %d", len(rows))
	}
}

func saveUsageTestKey(id int) canvasSaveUsageKey {
	return canvasSaveUsageKey{userID: 1, workflowID: sha256.Sum256([]byte(fmt.Sprint(id))), reason: "current_missing"}
}

func TestCanvasSaveUsageCapacityAndExpiry(t *testing.T) {
	now := time.Date(2026, 11, 9, 0, 0, 0, 0, time.UTC)
	l := canvasSaveUsageLimiter{now: func() time.Time { return now }}
	for i := 0; i < canvasSaveUsageLimit; i++ {
		if _, ok := l.take(saveUsageTestKey(i)); !ok {
			t.Fatal("新键被限流")
		}
	}
	if _, ok := l.take(saveUsageTestKey(0)); ok {
		t.Fatal("已有键不应重复放行")
	}
	if _, ok := l.take(saveUsageTestKey(canvasSaveUsageLimit)); !ok {
		t.Fatal("容量满后未接纳新键")
	}
	if len(l.entries) != canvasSaveUsageLimit || l.order.Len() != canvasSaveUsageLimit || l.entries[saveUsageTestKey(1)] != nil || l.entries[saveUsageTestKey(0)] == nil {
		t.Fatal("未按最近访问顺序淘汰，或容量越界")
	}
	now = now.Add(canvasSaveUsageTTL)
	if _, ok := l.take(saveUsageTestKey(canvasSaveUsageLimit + 1)); !ok {
		t.Fatal("过期后新键未放行")
	}
	if len(l.entries) != 1 || l.order.Len() != 1 {
		t.Fatal("过期键没有清理")
	}
}

func TestCanvasSaveUsageWindowBoundary(t *testing.T) {
	now := time.Date(2026, 11, 9, 0, 0, 0, 0, time.UTC)
	l := canvasSaveUsageLimiter{now: func() time.Time { return now }}
	key := saveUsageTestKey(0)
	if _, ok := l.take(key); !ok {
		t.Fatal("首次拒绝未记录")
	}
	now = now.Add(time.Minute - time.Nanosecond)
	if _, ok := l.take(key); ok {
		t.Fatal("60 秒前重复放行")
	}
	now = now.Add(time.Nanosecond)
	if r, ok := l.take(key); !ok || r.skipped != 1 {
		t.Fatal("60 秒边界应放行并携带计数")
	}
}

func TestCanvasSaveUsageProgressiveWindowsAndIdleReset(t *testing.T) {
	now := time.Date(2026, 11, 9, 0, 0, 0, 0, time.UTC)
	l := canvasSaveUsageLimiter{now: func() time.Time { return now }}
	key := saveUsageTestKey(0)
	l.take(key)
	for _, minutes := range []int{1, 5, 15, 60, 60} {
		for minute := 1; minute <= minutes; minute++ {
			now = now.Add(time.Minute)
			r, allowed := l.take(key)
			if allowed != (minute == minutes) {
				t.Fatalf("窗口 %d 分钟，第 %d 分钟放行=%v", minutes, minute, allowed)
			}
			if allowed && r.skipped != uint64(minutes-1) {
				t.Fatalf("窗口内次数丢失: %d", r.skipped)
			}
		}
	}
	now = now.Add(time.Minute)
	l.take(key) // 尚未汇总的拒绝在空闲重置时仍应带入。
	now = now.Add(canvasSaveUsageTTL)
	if r, ok := l.take(key); !ok || r.skipped != 1 || r.entry.level != 0 {
		t.Fatal("空闲后没有恢复一分钟窗口或丢失计数")
	}
	now = now.Add(time.Minute)
	if _, ok := l.take(key); !ok {
		t.Fatal("重置后仍使用旧的长窗口")
	}
}

func TestCanvasSaveUsageBackoffPreservesSaveError(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	now := time.Date(2026, 11, 9, 0, 0, 0, 0, time.UTC)
	s.canvasSaveUsage.now = func() time.Time { return now }
	for minute := 0; minute <= 81; minute++ {
		assertImageSaveError(t, s.Save(testWorkflowContext(), "wf_a", invalidCanvasSave()))
		now = now.Add(time.Minute)
	}
	rows := usageList(t, s)
	if len(rows) != 5 {
		t.Fatalf("应只在第 0/1/6/21/81 分钟写入: %d", len(rows))
	}
	full, err := s.usage.Get(context.Background(), rows[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, event := range full.Events {
		found = found || event.Message == "期间另有 59 次相同拒绝"
	}
	if !found {
		t.Fatal("最长窗口拒绝汇总丢失")
	}
}

func TestCanvasSaveUsageConcurrentRejections(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	now := time.Date(2026, 11, 9, 0, 0, 0, 0, time.UTC)
	s.canvasSaveUsage.now = func() time.Time { return now }
	const count = 64
	results := make(chan error, count)
	var wg sync.WaitGroup
	for i := 0; i < count; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); results <- s.Save(testWorkflowContext(), "wf_a", invalidCanvasSave()) }()
	}
	wg.Wait()
	close(results)
	for err := range results {
		assertImageSaveError(t, err)
	}
	if got := len(usageList(t, s)); got != 1 {
		t.Fatalf("并发写入了 %d 条", got)
	}
	now = now.Add(time.Minute)
	assertImageSaveError(t, s.Save(testWorkflowContext(), "wf_a", invalidCanvasSave()))
	rows := usageList(t, s)
	full, err := s.usage.Get(context.Background(), rows[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, event := range full.Events {
		found = found || event.Message == "期间另有 63 次相同拒绝"
	}
	if !found {
		t.Fatal("并发拒绝计数丢失")
	}
}

func TestCanvasSaveUsageWriteFailurePreservesErrorAndCounts(t *testing.T) {
	s := newTestService(t)
	root := filepath.Join(t.TempDir(), "usage")
	var err error
	s.usage, err = repository.NewUsageStore(context.Background(), root, nil)
	if err != nil {
		t.Fatal(err)
	}
	// 用普通文件占住目录路径，跨平台模拟写入失败，不依赖权限或 root 身份。
	if err = os.Remove(root); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(root, []byte("blocked"), 0600); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 11, 9, 0, 0, 0, 0, time.UTC)
	s.canvasSaveUsage.now = func() time.Time { return now }
	for i := 0; i < 10; i++ {
		assertImageSaveError(t, s.Save(testWorkflowContext(), "wf_a", invalidCanvasSave()))
	}
	if got := len(usageList(t, s)); got != 0 {
		t.Fatal("写入失败遗留了记录")
	}
	if err = os.Remove(root); err != nil {
		t.Fatal(err)
	}
	if err = os.Mkdir(root, 0700); err != nil {
		t.Fatal(err)
	}
	now = now.Add(time.Minute)
	assertImageSaveError(t, s.Save(testWorkflowContext(), "wf_a", invalidCanvasSave()))
	rows := usageList(t, s)
	if len(rows) != 1 {
		t.Fatal("恢复后没有记录")
	}
	full, err := s.usage.Get(context.Background(), rows[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, event := range full.Events {
		found = found || event.Message == "期间另有 10 次相同拒绝"
	}
	if !found {
		t.Fatal("写入失败丢失累计拒绝次数")
	}
}

func TestCanvasSaveUsageDoesNotLimitOtherRecords(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	ctx := testWorkflowContext()
	for i := 0; i < 3; i++ {
		assertImageSaveError(t, s.Save(ctx, "wf_a", invalidCanvasSave()))
		for _, kind := range []string{"image", "video", "text", "assist", "workflow"} {
			trace, err := s.beginUsage(ctx, kind, "其他请求", "model", "wf_a", "node", "run")
			if err != nil {
				t.Fatal(err)
			}
			trace.finish("rejected", domain.InvalidImage("current_missing"), nil, false)
		}
	}
	rows := usageList(t, s)
	if len(rows) != 16 {
		t.Fatalf("其他请求被限流: %d", len(rows))
	}
	for _, row := range rows {
		if strings.Contains(row.Error, "相同拒绝") {
			t.Fatal("汇总文案不应改写原错误")
		}
	}
}
