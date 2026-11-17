package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
)

// 历史缓存计费核对：按记录自己保存的数据分类；可核实的逐笔给出重算与差额证据；只读，不改动任何记录。
func TestCacheAuditClassifiesFromSavedDataOnly(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	n := func(v int) *int { return &v }
	records := []domain.UsageRecord{
		// 本次之前的记录：有用量和价格，但没有保存协议与缓存用量 → 无法核实，不估算。
		{ID: "ur_old", Kind: "agent", Usage: &meter.Usage{InputTokens: n(100), OutputTokens: n(30), PricingMode: "per_token", InputPrice: "1", OutputPrice: "2", ActualCost: "0.000160", Settled: true}},
		{ID: "ur_chat", Kind: "text", Usage: &meter.Usage{Protocol: "chat_completions", InputTokens: n(10), OutputTokens: n(1), PricingMode: "per_token", InputPrice: "1", OutputPrice: "2", ActualCost: "0.000012", Settled: true}},
		{ID: "ur_nocache", Kind: "agent", Usage: &meter.Usage{Protocol: "messages", InputTokens: n(100), OutputTokens: n(30), PricingMode: "per_token", InputPrice: "1", OutputPrice: "2", ActualCost: "0.000160", Settled: true}},
		{ID: "ur_ok", Kind: "agent", Usage: &meter.Usage{Protocol: "messages", InputTokens: n(160), OutputTokens: n(30), CacheCreationTokens: n(10), CacheReadTokens: n(50), PricingMode: "per_token", InputPrice: "1", OutputPrice: "2", ActualCost: "0.000220", Settled: true}},
		{ID: "ur_zero", Kind: "assist", Usage: &meter.Usage{Protocol: "messages", InputTokens: n(20), OutputTokens: n(5), CacheCreationTokens: n(0), CacheReadTokens: n(0), PricingMode: "per_token", InputPrice: "1", OutputPrice: "2", ActualCost: "0.000030", Settled: true}},
		{ID: "ur_bad", Kind: "agent", Usage: &meter.Usage{Protocol: "messages", InputTokens: n(160), OutputTokens: n(30), CacheCreationTokens: n(10), CacheReadTokens: n(50), PricingMode: "per_token", InputPrice: "1", OutputPrice: "2", ActualCost: "0.000160", Settled: true}},
		{ID: "ur_pending", Kind: "agent", Usage: &meter.Usage{Protocol: "messages", InputTokens: n(160), OutputTokens: n(30), CacheCreationTokens: n(10), CacheReadTokens: n(50), PricingMode: "per_token", InputPrice: "1", OutputPrice: "2", EstimatedCost: "0.001000", Status: "待核对"}},
		{ID: "ur_refund", Kind: "agent", Usage: &meter.Usage{Protocol: "messages", InputTokens: n(160), OutputTokens: n(30), CacheCreationTokens: n(10), CacheReadTokens: n(50), PricingMode: "per_token", InputPrice: "1", OutputPrice: "2", ActualCost: "0", RefundedCost: "0.000220", Settled: true}},
		{ID: "ur_noreceipt", Kind: "agent", Status: "rejected"},
		{ID: "ur_image", Kind: "image", Usage: &meter.Usage{PricingMode: "per_request", UnitPrice: "0.2"}},
	}
	for i, r := range records {
		r.UserID, r.Status, r.CreatedAt = 1, "succeeded", "2026-11-17T0"+string(rune('0'+i%10))+":00:00Z"
		if err := s.usage.Save(context.Background(), r); err != nil {
			t.Fatal(err)
		}
	}
	before, _ := s.usage.List(context.Background(), domain.UsageFilter{Page: 1, PageSize: 100})

	report, err := s.cacheAudit(context.Background(), cacheAuditQuery{})
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]map[string]int{
		auditMissingProtocol: {"settled": 1}, auditNotMessages: {"settled": 1}, auditMissingCache: {"settled": 1},
		auditVerifiable: {"settled": 2, "pending": 1, "refunded": 1}, auditNoCacheUsage: {"settled": 1}, auditNoReceipt: {"no_receipt": 1},
	}
	if !reflect.DeepEqual(report.Counts, want) || report.Scanned != 10 || report.Eligible != 9 || report.Truncated || report.NextCursor != "" {
		t.Fatalf("counts %v scanned %d eligible %d", report.Counts, report.Scanned, report.Eligible)
	}
	items := map[string]cacheAuditItem{}
	for _, item := range report.Items {
		items[item.ID] = item
	}
	if items["ur_ok"].Comparison != "consistent" || items["ur_ok"].RecomputedCost != "0.000220" {
		t.Fatalf("ok %+v", items["ur_ok"])
	}
	if bad := items["ur_bad"]; bad.Comparison != "mismatch" || bad.DeltaMicros == nil || *bad.DeltaMicros != 60 {
		t.Fatalf("按快照重算 220、实际 160，差额 60 微元仅作证据：%+v", bad)
	}
	if items["ur_pending"].Comparison != "not_settled" || items["ur_refund"].Billing != "refunded" || items["ur_nocache"].Category != auditMissingCache {
		t.Fatal(items)
	}
	if _, listed := items["ur_old"]; listed {
		t.Fatal("无法核实的记录只计数，不列出估算")
	}
	after, _ := s.usage.List(context.Background(), domain.UsageFilter{Page: 1, PageSize: 100})
	if !reflect.DeepEqual(before, after) {
		t.Fatal("核对报告不得改动使用记录")
	}

	// 接口沿用后台管理员校验。
	mux := http.NewServeMux()
	(&Module{svc: s}).registerUsageAdminRoutes(mux)
	for role, status := range map[string]int{"user": 403, "admin": 200} {
		rec := httptest.NewRecorder()
		ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 9, Role: role})
		mux.ServeHTTP(rec, httptest.NewRequest("GET", "/api/admin/usage-records/cache-audit?from=2026-11-16T16:00:00Z&to=2026-11-18T16:00:00Z", nil).WithContext(ctx))
		if rec.Code != status {
			t.Fatalf("%s: %d %s", role, rec.Code, rec.Body.String())
		}
		if role == "admin" {
			var body struct{ Data cacheAuditReport }
			if json.Unmarshal(rec.Body.Bytes(), &body) != nil || body.Data.Eligible != 9 {
				t.Fatal(rec.Body.String())
			}
		}
	}
}
