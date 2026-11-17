package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
)

func auditRecord(id, createdAt, kind string, actual string) domain.UsageRecord {
	n := func(v int) *int { return &v }
	r := domain.UsageRecord{ID: id, Kind: kind, UserID: 1, Status: "succeeded", CreatedAt: createdAt}
	if kind != "image" {
		r.Usage = &meter.Usage{Protocol: "messages", InputTokens: n(1), OutputTokens: n(1), CacheCreationTokens: n(0), CacheReadTokens: n(1), PricingMode: "per_token", InputPrice: "1", OutputPrice: "1", ActualCost: actual, Settled: true}
	} else {
		r.Usage = &meter.Usage{PricingMode: "per_request", UnitPrice: "0.2"}
	}
	return r
}

func saveAudit(t *testing.T, s *service, records ...domain.UsageRecord) {
	t.Helper()
	for _, r := range records {
		if err := s.usage.Save(context.Background(), r); err != nil {
			t.Fatal(err)
		}
	}
}

// 读完所有页：每页明细不超过上限，相邻页不重复、不漏项；返回全部明细与各页报告。
func auditAllPages(t *testing.T, s *service, q cacheAuditQuery) ([]cacheAuditItem, []cacheAuditReport) {
	t.Helper()
	items, pages, seen := []cacheAuditItem{}, []cacheAuditReport{}, map[string]bool{}
	for i := 0; i < 1000; i++ {
		page, err := s.cacheAudit(context.Background(), q)
		if err != nil {
			t.Fatal(err)
		}
		pages = append(pages, page)
		if len(page.Items) > page.ItemLimit || page.Scanned > page.ScanLimit {
			t.Fatalf("超出上限：items=%d scanned=%d", len(page.Items), page.Scanned)
		}
		for _, item := range page.Items {
			if seen[item.ID] {
				t.Fatalf("相邻页重复：%s", item.ID)
			}
			seen[item.ID] = true
			items = append(items, item)
		}
		if !page.Truncated {
			if page.NextCursor != "" || page.StopReason != "" {
				t.Fatal("最后一页不应再有游标", page.NextCursor, page.StopReason)
			}
			return items, pages
		}
		if page.NextCursor == "" || page.StopReason == "" {
			t.Fatal("未完成的页必须给出游标与原因", page)
		}
		q.Cursor = page.NextCursor
	}
	t.Fatal("分页没有结束")
	return nil, nil
}

// 复现与修复：1001 条可核实记录（同一时刻），旧实现只返回 1000 条明细且 truncated=false。
// 现在第一页在第 1001 条之前结束并给出游标，第二页取得剩余 1 条（排在最后的异常账单），合计不重不漏。
func TestCacheAuditPagesPastItemLimit(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	for i := 0; i < 1001; i++ {
		actual := "0.000002"
		if i == 0 {
			actual = "0.000001" // 按编号倒序排在最后：第 1001 条，且是金额异常的记录
		}
		saveAudit(t, s, auditRecord(fmt.Sprintf("ur_page%04d", i), "2026-11-17T00:00:00Z", "agent", actual))
	}
	before, _ := s.usage.List(context.Background(), domain.UsageFilter{Page: 1, PageSize: 100})
	first, err := s.cacheAudit(context.Background(), cacheAuditQuery{})
	if err != nil {
		t.Fatal(err)
	}
	if len(first.Items) != 1000 || !first.Truncated || first.StopReason != "item_limit" || first.NextCursor == "" || first.Scanned != 1000 || first.Eligible != 1000 {
		t.Fatalf("第一页：items=%d truncated=%v reason=%s scanned=%d", len(first.Items), first.Truncated, first.StopReason, first.Scanned)
	}
	items, pages := auditAllPages(t, s, cacheAuditQuery{})
	if len(pages) != 2 || len(items) != 1001 {
		t.Fatalf("应分 2 页取得全部 1001 条：pages=%d items=%d", len(pages), len(items))
	}
	last := pages[1]
	if len(last.Items) != 1 || last.Items[0].ID != "ur_page0000" || last.Items[0].Comparison != "mismatch" || last.Truncated {
		t.Fatalf("第二页应包含排在最后的异常账单：%+v", last.Items)
	}
	total := 0
	for _, page := range pages {
		for _, byBilling := range page.Counts {
			for _, n := range byBilling {
				total += n
			}
		}
	}
	if total != 1001 {
		t.Fatalf("各页统计累加应为全部记录：%d", total)
	}
	after, _ := s.usage.List(context.Background(), domain.UsageFilter{Page: 1, PageSize: 100})
	if !reflect.DeepEqual(before, after) {
		t.Fatal("核对报告不得改动使用记录")
	}
}

// 恰好达到明细上限：不截断；超出 1 条：截断并可继续。翻页期间写入的新记录不影响后续页（游标分页）。
func TestCacheAuditExactLimitAndOverByOne(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	for i := 0; i < 5; i++ {
		saveAudit(t, s, auditRecord(fmt.Sprintf("ur_exact%d", i), fmt.Sprintf("2026-11-17T00:00:0%dZ", i), "agent", "0.000002"))
	}
	exact, err := s.cacheAudit(context.Background(), cacheAuditQuery{ItemLimit: 5})
	if err != nil || len(exact.Items) != 5 || exact.Truncated || exact.NextCursor != "" {
		t.Fatalf("恰好 5 条：%v items=%d truncated=%v", err, len(exact.Items), exact.Truncated)
	}
	saveAudit(t, s, auditRecord("ur_exact5", "2026-11-16T23:59:59Z", "agent", "0.000002"))
	first, _ := s.cacheAudit(context.Background(), cacheAuditQuery{ItemLimit: 5})
	if len(first.Items) != 5 || !first.Truncated || first.StopReason != "item_limit" {
		t.Fatalf("超出 1 条应截断：%+v", first)
	}
	// 翻页之间写入更新的记录：它排在游标之前，不进入后续页，后续页不重复也不漏原有记录。
	saveAudit(t, s, auditRecord("ur_newer", "2026-11-18T00:00:00Z", "agent", "0.000002"))
	second, err := s.cacheAudit(context.Background(), cacheAuditQuery{ItemLimit: 5, Cursor: first.NextCursor})
	if err != nil || len(second.Items) != 1 || second.Items[0].ID != "ur_exact5" || second.Truncated {
		t.Fatalf("第二页：%v %+v", err, second.Items)
	}
	if second.WindowStart == nil || first.WindowEnd == nil || second.WindowStart.ID == first.WindowEnd.ID {
		t.Fatal("相邻页窗口应首尾衔接、互不重叠")
	}
}

// 大量不符合条件的记录：每页最多读取 ScanLimit 条，按 scan_limit 分页，直到取完；符合条件的记录一条不少。
func TestCacheAuditScanLimitBoundsNonEligibleRecords(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	for i := 0; i < 37; i++ {
		saveAudit(t, s, auditRecord(fmt.Sprintf("ur_img%02d", i), fmt.Sprintf("2026-11-17T00:%02d:00Z", i), "image", ""))
	}
	for _, id := range []string{"ur_txt_a", "ur_txt_b", "ur_txt_c"} {
		saveAudit(t, s, auditRecord(id, "2026-11-17T00:10:30Z", "agent", "0.000002"))
	}
	first, err := s.cacheAudit(context.Background(), cacheAuditQuery{ScanLimit: 10})
	if err != nil || first.Scanned != 10 || !first.Truncated || first.StopReason != "scan_limit" {
		t.Fatalf("扫描上限应先触发：%v %+v", err, first)
	}
	items, pages := auditAllPages(t, s, cacheAuditQuery{ScanLimit: 10})
	scanned, eligible := 0, 0
	for _, page := range pages {
		scanned += page.Scanned
		eligible += page.Eligible
	}
	if scanned != 40 || eligible != 3 || len(items) != 3 || len(pages) != 4 {
		t.Fatalf("scanned=%d eligible=%d items=%d pages=%d", scanned, eligible, len(items), len(pages))
	}
}

// 空结果、取消请求、无效游标与 limit。
func TestCacheAuditEmptyCancelledAndInvalidInput(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	empty, err := s.cacheAudit(context.Background(), cacheAuditQuery{})
	if err != nil || empty.Scanned != 0 || len(empty.Items) != 0 || empty.Truncated || empty.NextCursor != "" || empty.WindowStart != nil {
		t.Fatalf("空结果：%v %+v", err, empty)
	}
	saveAudit(t, s, auditRecord("ur_one", "2026-11-17T00:00:00Z", "agent", "0.000002"))
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err = s.cacheAudit(ctx, cacheAuditQuery{}); !errors.Is(err, context.Canceled) {
		t.Fatal("取消的请求应立即返回", err)
	}
	mux := http.NewServeMux()
	(&Module{svc: s}).registerUsageAdminRoutes(mux)
	admin := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 9, Role: "admin"})
	for query, status := range map[string]int{"cursor=not-base64!": 400, "cursor=" + encodeAuditCursor(domain.UsageRecord{CreatedAt: "bad", ID: "x"}): 400, "limit=0": 400, "limit=1001": 400, "limit=1": 200} {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest("GET", "/api/admin/usage-records/cache-audit?"+query, nil).WithContext(admin))
		if rec.Code != status {
			t.Fatalf("%s: %d %s", query, rec.Code, rec.Body.String())
		}
	}
}
