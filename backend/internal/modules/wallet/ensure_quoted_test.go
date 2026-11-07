package wallet

import (
	"backend/internal/pkg/meter"
	"sync"
	"testing"
)

func TestEnsureQuotedConcurrentRecoveryKeepsOneReservation(t *testing.T) {
	m, ctx := fixture(t)
	if _, err := m.svc.adjust(ctx, 1, AdjustReq{"10", "充值", "pool_quote_recovery_123"}); err != nil {
		t.Fatal(err)
	}
	quote := meter.Usage{EstimatedCost: "2", PricingMode: "per_request", UnitPrice: "2", CostSource: "configured_price"}
	var wg sync.WaitGroup
	for range 12 {
		wg.Go(func() {
			if _, err := m.EnsureQuoted(ctx, 1, "pool-job", "视频", quote); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	a, err := m.svc.get(ctx, 1)
	if err != nil || len(a.Charges) != 1 || a.Available != "8.000000" || a.Balance != "10.000000" {
		t.Fatal(a, err)
	}
	changed := quote
	changed.UnitPrice, changed.EstimatedCost = "3", "3"
	if _, err = m.EnsureQuoted(ctx, 1, "pool-job", "视频", changed); err != errConflict {
		t.Fatal(err)
	}
	receipt := quote
	receipt.Settled, receipt.ActualCost, receipt.Status = true, "2", "succeeded"
	for range 2 {
		if err = m.Observe(ctx, 1, "pool-job", receipt); err != nil {
			t.Fatal(err)
		}
	}
	a, err = m.svc.get(ctx, 1)
	if err != nil || a.Balance != "8.000000" {
		t.Fatal(a, err)
	}
	for range 2 {
		if _, err = m.Refund(ctx, 1, "pool-job"); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = m.EnsureQuoted(ctx, 1, "pool-job", "视频", quote); err != errConflict {
		t.Fatal("退款后重新预占", err)
	}
	a, err = m.svc.get(ctx, 1)
	if err != nil || a.Available != "10.000000" || a.Balance != "10.000000" {
		t.Fatal(a, err)
	}
}
