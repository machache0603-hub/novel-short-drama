package wallet

import (
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

func fixture(t *testing.T) (*Module, context.Context) {
	t.Helper()
	m, err := New(t.TempDir(), nil, func(context.Context, int64) error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	return m, ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 99, Role: "admin"})
}
func TestAmounts(t *testing.T) {
	for _, raw := range []string{"0", "-0", "NaN", "1e2", "0.0000001", "1000001", "1.2.3"} {
		if _, e := parseAmount(raw); e == nil {
			t.Fatalf("accepted %s", raw)
		}
	}
	for raw, want := range map[string]int64{"0.000001": 1, "-1.5": -1500000, "0001.12": 1120000} {
		n, e := parseAmount(raw)
		if e != nil || n != want {
			t.Fatal(raw, n, e)
		}
	}
	for raw, want := range map[string]int64{"0": 0, "0.0000001": 1, "5.2": 5200000, "1e-6": 1} {
		n, e := providerAmount(raw)
		if e != nil || n != want {
			t.Fatal(raw, n, e)
		}
	}
}
func TestAdjustIdempotentAndConcurrent(t *testing.T) {
	m, ctx := fixture(t)
	req := AdjustReq{"1", "测试充值", "request_123456789"}
	if _, e := m.svc.adjust(ctx, 1, req); e != nil {
		t.Fatal(e)
	}
	var wg sync.WaitGroup
	for i := 0; i < 40; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, e := m.svc.adjust(ctx, 1, req); e != nil {
				t.Error(e)
			}
		}()
	}
	wg.Wait()
	a, _ := m.svc.get(ctx, 1)
	if a.Balance != "1.000000" || len(a.Entries) != 1 {
		t.Fatal(a)
	}
	req.Amount = "2"
	if _, e := m.svc.adjust(ctx, 1, req); e != errConflict {
		t.Fatal(e)
	}
	req.RequestID = "different_1234567"
	req.Amount = "-2"
	if _, e := m.svc.adjust(ctx, 1, req); e != errInsufficient {
		t.Fatal(e)
	}
}
func TestRedeemExactlyOnceAndPrivateStorage(t *testing.T) {
	m, ctx := fixture(t)
	codes, e := m.svc.createCodes(ctx, CreateCodesReq{Amount: "3.25", Count: 1, RequestID: "codes_12345678901"})
	if e != nil {
		t.Fatal(e)
	}
	raw := codes[0].Code
	var successes atomic.Int32
	var wg sync.WaitGroup
	for i := int64(1); i <= 50; i++ {
		wg.Add(1)
		go func(id int64) {
			defer wg.Done()
			if _, err := m.svc.redeem(ctx, id, raw); err == nil {
				successes.Add(1)
			}
		}(i)
	}
	wg.Wait()
	if successes.Load() != 1 {
		t.Fatal(successes.Load())
	}
	listed, _ := m.svc.listCodes(ctx)
	if listed[0].Code != "" {
		t.Fatal("plaintext leaked")
	}
	id := listed[0].UsedBy
	if _, e = m.svc.redeem(ctx, id, raw); e != nil {
		t.Fatal(e)
	}
	a, _ := m.svc.get(ctx, id)
	if a.Balance != "3.250000" || len(a.Entries) != 1 {
		t.Fatal(a)
	}
	b, _ := os.ReadFile(m.svc.repo.(*store).path)
	if strings.Contains(string(b), raw) {
		t.Fatal("plaintext stored")
	}
	reloaded, e := New(filepath.Dir(m.svc.repo.(*store).path), nil, func(context.Context, int64) error { return nil })
	if e != nil {
		t.Fatal(e)
	}
	a, _ = reloaded.svc.get(ctx, id)
	if a.Balance != "3.250000" {
		t.Fatal(a)
	}
}
func TestDisabledCodeAndBatchRetry(t *testing.T) {
	m, ctx := fixture(t)
	req := CreateCodesReq{Amount: "1", Count: 2, Label: " test ", RequestID: "batch_12345678901"}
	codes, e := m.svc.createCodes(ctx, req)
	if e != nil {
		t.Fatal(e)
	}
	retry, e := m.svc.createCodes(ctx, req)
	if e != nil || len(retry) != 2 || retry[0].Code != "" {
		t.Fatal(retry, e)
	}
	if e = m.svc.disableCode(ctx, codes[0].ID); e != nil {
		t.Fatal(e)
	}
	if _, e = m.svc.redeem(ctx, 1, codes[0].Code); e == nil {
		t.Fatal("disabled redeemed")
	}
	user := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "user"})
	if _, e = m.svc.createCodes(user, req); e == nil {
		t.Fatal("nonadmin created codes")
	}
	if _, e = m.svc.adjust(user, 1, AdjustReq{"1", "x", "test_12345678901"}); e == nil {
		t.Fatal("nonadmin adjusted")
	}
}
func TestActualSettlementSurvivesFailureAndRetry(t *testing.T) {
	m, ctx := fixture(t)
	_, _ = m.svc.adjust(ctx, 1, AdjustReq{"1", "充值", "charge_12345678901"})
	if e := m.Begin(ctx, 1, "generation1", "图片"); e != nil {
		t.Fatal(e)
	}
	if e := m.Observe(ctx, 1, "generation1", meter.Usage{TaskID: "upstream1", Status: "running", EstimatedCost: "0.5"}); e != nil {
		t.Fatal(e)
	}
	a, _ := m.svc.get(ctx, 1)
	if a.Balance != "1.000000" {
		t.Fatal(a)
	}
	input, output := 100, 200
	u := meter.Usage{Status: "succeeded", ActualCost: "1.2", Settled: true, PricingMode: "per_token", InputPrice: "2.5", OutputPrice: "10", InputTokens: &input, OutputTokens: &output}
	for i := 0; i < 3; i++ {
		if e := m.Observe(ctx, 1, "generation1", u); e != nil {
			t.Fatal(e)
		}
	}
	if e := m.Finish(ctx, 1, "generation1"); e != nil {
		t.Fatal(e)
	}
	a, _ = m.svc.get(ctx, 1)
	if a.Balance != "-0.200000" || len(a.Entries) != 2 || !a.Charges[0].Usage.Settled {
		t.Fatal(a)
	}
	if a.Charges[0].Usage.InputPrice != "2.5" || a.Charges[0].Usage.InputTokens == nil || *a.Charges[0].Usage.InputTokens != 100 {
		t.Fatal("missing pricing audit", a.Charges)
	}
	if e := m.Begin(ctx, 1, "generation2", "图片"); e != errInsufficient {
		t.Fatal(e)
	}
	if _, e := m.svc.adjust(ctx, 1, AdjustReq{"0.1", "部分补充", "credit_12345678901"}); e != nil {
		t.Fatal(e)
	}
}
func TestFailedWriteDoesNotCreditOrRedeem(t *testing.T) {
	m, ctx := fixture(t)
	codes, e := m.svc.createCodes(ctx, CreateCodesReq{Amount: "2", Count: 1, RequestID: "failure_1234567890"})
	if e != nil {
		t.Fatal(e)
	}
	s := m.svc.repo.(*store)
	s.path = filepath.Join(s.path, "invalid")
	if _, e = m.svc.redeem(ctx, 1, codes[0].Code); e == nil {
		t.Fatal("expected write error")
	}
	a, _ := m.svc.get(ctx, 1)
	if a.Balance != "0.000000" {
		t.Fatal(a)
	}
	listed, _ := m.svc.listCodes(ctx)
	if listed[0].UsedBy != 0 {
		t.Fatal("code consumed despite failed write")
	}
}

func TestOutstandingChargesReserveAvailableBalance(t *testing.T) {
	m, ctx := fixture(t)
	_, _ = m.svc.adjust(ctx, 1, AdjustReq{"10", "充值", "reserved_123456789"})
	if e := m.Begin(ctx, 1, "one", "视频"); e != nil {
		t.Fatal(e)
	}
	if e := m.Begin(ctx, 1, "two", "视频"); e != errInsufficient {
		t.Fatal("unknown quote did not block burst", e)
	}
	a, _ := m.svc.get(ctx, 1)
	if a.Available != "0.000000" || a.Balance != "10.000000" {
		t.Fatal(a)
	}
	_ = m.Observe(ctx, 1, "one", meter.Usage{EstimatedCost: "6", Status: "running"})
	a, _ = m.svc.get(ctx, 1)
	if a.Available != "4.000000" {
		t.Fatal(a)
	}
	if e := m.Begin(ctx, 1, "two", "视频"); e != nil {
		t.Fatal(e)
	}
	_ = m.Observe(ctx, 1, "two", meter.Usage{Settled: true, ActualCost: "0", Status: "failed"})
	_ = m.Observe(ctx, 1, "one", meter.Usage{Settled: true, ActualCost: "5", Status: "succeeded"})
	a, _ = m.svc.get(ctx, 1)
	if a.Available != "5.000000" || a.Balance != "5.000000" {
		t.Fatal(a)
	}
}
