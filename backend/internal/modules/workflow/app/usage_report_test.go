package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"
)

func TestUsageSummaryRollingWindows(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	ctx := context.Background()
	now := time.Date(2026, 11, 19, 0, 0, 0, 0, time.UTC)
	input, output, read, zero := 100, 20, 30, 0
	for i := range 26 {
		kind, age, model, uid := "text", usageDay, "model-a", int64(1)
		switch i {
		case 0:
			kind = "agent"
		case 1:
			kind = "assist"
		case 20:
			age = usageMonth
		case 21:
			age = usageMonth + time.Second
		case 22:
			model = "model-b"
		case 23:
			uid = 2
		case 24:
			age = 0
		case 25:
			kind = "video"
		}
		r := domain.UsageRecord{
			ID: fmt.Sprintf("ur_summary_%d", i), Kind: kind, Model: model, UserID: uid, Status: "succeeded", WalletTracked: true,
			CreatedAt: now.Add(-age).Format(time.RFC3339),
			Usage:     &meter.Usage{InputTokens: &input, OutputTokens: &output, CacheReadTokens: &read, CacheCreationTokens: &zero, ActualCost: "0.000010", Settled: true},
		}
		if i == 0 {
			r.Usage.CacheCreationTokens = nil
		}
		if err := s.usage.Save(ctx, r); err != nil {
			t.Fatal(err)
		}
	}
	tool := domain.UsageRecord{ID: "ur_tool", Kind: "agent", Title: domain.AgentToolUsageTitle, Model: "model-a", UserID: 1, Status: "succeeded", CreatedAt: now.Add(-time.Hour).Format(time.RFC3339)}
	if err := s.usage.Save(ctx, tool); err != nil {
		t.Fatal(err)
	}
	f := domain.UsageFilter{Category: "text", Model: "model-a", UserID: 1, Page: 2, PageSize: 3}
	result, err := s.summarizeUsage(ctx, f, now)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(result.Models, []string{"model-a", "model-b"}) || result.Day.Records != 20 || result.Month.Records != 21 ||
		result.Day.InputTokens != (usageTotal{2000, 20}) || result.Day.OutputTokens != (usageTotal{400, 20}) ||
		result.Day.TotalTokens != (usageTotal{2400, 20}) || result.Day.CacheReadTokens != (usageTotal{600, 20}) ||
		result.Day.CacheWriteTokens != (usageTotal{0, 19}) || result.Month.NetMicros != (usageTotal{210, 21}) {
		t.Fatalf("unexpected full-window totals: %+v", result)
	}
	system, err := s.summarizeUsage(ctx, domain.UsageFilter{Category: "system"}, now)
	if err != nil || system.Day.Records != 1 || system.Day.TotalTokens.Reported != 0 {
		t.Fatalf("system audit must not count as a model call: %+v %v", system, err)
	}
}

func TestUsageReportSeparatesReceiptsAndCharges(t *testing.T) {
	in, out, read, written := 100, 100, 30, 0
	u := &meter.Usage{InputTokens: &in, OutputTokens: &out, CacheReadTokens: &read, CacheCreationTokens: &written, ActualCost: "0.000011", RefundedCost: "0.000004", Settled: true}
	b := &rating.Settlement{
		OperationID: "op", InvocationID: "inv", AttemptID: "final", Payer: "site",
		Quote: &rating.Quote{Version: rating.Version{Semantics: rating.SemanticsVersion}, ReservedMicros: 1_000_000, Expected: map[string]int64{rating.InputTokens: 9000}},
	}
	fact := func(attempt, metric string, quantity, version int64, final bool) rating.Fact {
		return rating.Fact{OperationID: "op", InvocationID: "inv", AttemptID: attempt, ReceiptID: attempt, Metric: metric, Source: rating.SourceProvider, Kind: "cumulative", Quantity: quantity, Version: version, Final: final}
	}
	b.Facts = []rating.Fact{
		fact("other", rating.InputTokens, 500, 1, true),
		fact("final", rating.InputTokens, 80, 1, false),
		fact("final", rating.InputTokens, 100, 2, true),
		fact("final", rating.InputTokens, 100, 2, true),
		fact("final", rating.OutputTokens, 12, 2, true),
	}
	u.Billing = b
	r := domain.UsageRecord{Kind: "agent", Status: "succeeded", Usage: u, WalletTracked: true}
	got := describeUsage(r)
	if got.TotalTokens == nil || *got.TotalTokens != 112 || got.CacheReadTokens == nil || *got.CacheReadTokens != 30 || got.CacheWriteTokens == nil || *got.CacheWriteTokens != 0 {
		t.Fatalf("unexpected final receipt: %+v", got)
	}
	if got.Payment.NetMicros == nil || *got.Payment.NetMicros != 11 || got.Payment.RefundedMicros == nil || *got.Payment.RefundedMicros != 4 {
		t.Fatalf("already-net wallet receipt: %+v", got.Payment)
	}
	r.WalletTracked = false
	if describeUsage(r).Payment.NetMicros != nil {
		t.Fatal("provider receipt is not a wallet debit")
	}
	r.Model = "user:test"
	if describeUsage(r).Payment.Status != "user_owned" {
		t.Fatal("personal use must not be counted as a site charge")
	}
	r.Model, r.WalletTracked = "", true
	b.Status, u.Settled = "review", false
	got = describeUsage(r)
	if got.Payment.Status != "review" || got.Payment.NetMicros != nil || got.Payment.ReservedQuoteMicros == nil || *got.Payment.ReservedQuoteMicros != 1_000_000 {
		t.Fatalf("reservation must stay separate: %+v", got.Payment)
	}
	b.Facts = append(b.Facts, fact("final", rating.InputTokens, 101, 2, true))
	if got = describeUsage(r); got.TotalTokens != nil || got.CacheReadTokens != nil {
		t.Fatalf("conflicting receipts have no known usage: %+v", got)
	}
}

func TestUsageReportUsesCachedPricingFacts(t *testing.T) {
	if !slices.ContainsFunc(rating.Metrics(), func(metric rating.Metric) bool { return metric.ID == usageCacheRead }) {
		t.Skip("分项缓存价尚不可用")
	}
	rawInput, rawOutput, rawCache := 999, 100, 40
	b := &rating.Settlement{
		OperationID: "op", InvocationID: "inv", AttemptID: "final", Payer: "site",
		Quote: &rating.Quote{Version: rating.Version{Semantics: usageCacheSemantics}},
	}
	for metric, quantity := range map[string]int64{rating.InputTokens: 100, rating.OutputTokens: 12, usageCacheRead: 30, usageCacheWrite: 0} {
		b.Facts = append(b.Facts, rating.Fact{OperationID: "op", InvocationID: "inv", AttemptID: "final", ReceiptID: "final", Metric: metric, Source: rating.SourceProvider, Kind: "cumulative", Quantity: quantity, Version: 2, Final: true})
	}
	u := &meter.Usage{InputTokens: &rawInput, OutputTokens: &rawOutput, CacheReadTokens: &rawCache, Billing: b}
	r := domain.UsageRecord{Kind: "agent", Status: "succeeded", Usage: u}
	got := describeUsage(r)
	if got.TotalTokens == nil || *got.TotalTokens != 112 || got.CacheReadTokens == nil || *got.CacheReadTokens != 30 || got.CacheWriteTokens == nil || *got.CacheWriteTokens != 0 {
		t.Fatalf("unexpected final cached receipt: %+v", got)
	}
}

func TestUsageReportingRoutes(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	ctx := context.Background()
	records := []domain.UsageRecord{
		{ID: "ur_chrome", UserID: 1, Kind: "video", Status: "succeeded", ExecutionMode: "canvas_protocol_personal", Canvas: &domain.CanvasUsage{Runtime: "chrome"}},
		{ID: "ur_exe", UserID: 1, Kind: "video", Status: "succeeded", ExecutionMode: "canvas_protocol_personal", Canvas: &domain.CanvasUsage{Runtime: "electron"}},
		{ID: "ur_other", UserID: 2, Kind: "video", Status: "succeeded", Model: "route-video:upstream"},
		{ID: "ur_before", UserID: 1, Kind: "video", Status: "succeeded", Model: "route-video:upstream", CreatedAt: time.Now().Add(-48 * time.Hour).Format(time.RFC3339Nano)},
	}
	for _, r := range records {
		if r.CreatedAt == "" {
			r.CreatedAt = time.Now().Add(-time.Hour).Format(time.RFC3339Nano)
		}
		if err := s.usage.Save(ctx, r); err != nil {
			t.Fatal(err)
		}
	}
	mux := http.NewServeMux()
	(&Module{svc: s}).registerUsageAdminRoutes(mux)
	get := func(path, role string, want int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest("GET", "/api/admin/usage-records"+path, nil)
		if role != "" {
			r = r.WithContext(ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: 1, Role: role}))
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s as %s: %d %s", path, role, w.Code, w.Body.String())
		}
		return w
	}
	get("/summary", "", 401)
	get("/summary", "user", 403)
	get("/summary?category=bad", "admin", 400)
	get("?channel=bad", "admin", 400)
	get("?period=30d&from=2026-11-18T00:00:00Z", "admin", 400)
	var body struct {
		Data struct {
			List  []usageRecordView
			Total int
		}
	}
	w := get("?category=video&channel=db4&userId=1&period=24h", "admin", 200)
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil || body.Data.Total != 1 || len(body.Data.List) != 1 ||
		body.Data.List[0].ID != "ur_chrome" || body.Data.List[0].Report.Channel != "db4" || body.Data.List[0].Report.Payment.Status != "user_owned" {
		t.Fatalf("bad list body: %s (%v)", w.Body.String(), err)
	}
	var summary struct{ Data usageSummary }
	w = get("/summary?category=video&userId=1", "admin", 200)
	if err := json.Unmarshal(w.Body.Bytes(), &summary); err != nil || summary.Data.Day.Records != 2 || summary.Data.Month.Records != 3 {
		t.Fatalf("bad summary: %s (%v)", w.Body.String(), err)
	}
}
