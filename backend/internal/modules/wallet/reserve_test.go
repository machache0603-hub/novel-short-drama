package wallet

import (
	"backend/internal/pkg/meter"
	"testing"
)

func TestReserveHonorsOtherHoldsAndNeverCharges(t *testing.T) {
	m, ctx := fixture(t)
	if _, err := m.svc.adjust(ctx, 1, AdjustReq{"10", "充值", "reserve_quote_123456"}); err != nil {
		t.Fatal(err)
	}
	if err := m.Begin(ctx, 1, "first", "API 视频"); err != nil {
		t.Fatal(err)
	}
	q := meter.Usage{EstimatedCost: "6", PricingMode: "per_second", UnitPrice: "0.4", CostSource: "configured_price"}
	for i := 0; i < 2; i++ {
		if err := m.Reserve(ctx, 1, "first", q); err != nil {
			t.Fatal(err)
		}
	}
	if err := m.Begin(ctx, 1, "second", "API 视频"); err != nil {
		t.Fatal(err)
	}
	if err := m.Reserve(ctx, 1, "second", meter.Usage{EstimatedCost: "5"}); err != errInsufficient {
		t.Fatalf("overcommit: %v", err)
	}
	if err := m.Reserve(ctx, 1, "second", meter.Usage{EstimatedCost: "4"}); err != nil {
		t.Fatal(err)
	}
	a, err := m.svc.get(ctx, 1)
	if err != nil || a.Balance != "10.000000" || a.Available != "0.000000" || len(a.Entries) != 1 {
		t.Fatal(a, err)
	}
	if _, err := m.Refund(ctx, 1, "second"); err != nil {
		t.Fatal(err)
	}
	if err := m.Reserve(ctx, 1, "second", q); err != errConflict {
		t.Fatalf("reopened refunded hold: %v", err)
	}
	if err := m.Observe(ctx, 1, "first", meter.Usage{Settled: true, ActualCost: "6", Status: "succeeded"}); err != nil {
		t.Fatal(err)
	}
	if err := m.Finish(ctx, 1, "first"); err != nil {
		t.Fatal(err)
	}
	if err := m.Reserve(ctx, 1, "first", q); err != errConflict {
		t.Fatalf("reopened settled hold: %v", err)
	}
	a, _ = m.svc.get(ctx, 1)
	if a.Balance != "4.000000" || a.Available != "4.000000" || len(a.Entries) != 2 {
		t.Fatal(a)
	}
}

func TestReserveRejectsInvalidOrForeignQuote(t *testing.T) {
	m, ctx := fixture(t)
	_, _ = m.svc.adjust(ctx, 1, AdjustReq{"1", "充值", "reserve_invalid_1234"})
	if err := m.Begin(ctx, 1, "task", "视频"); err != nil {
		t.Fatal(err)
	}
	for _, q := range []meter.Usage{{}, {EstimatedCost: "-1"}, {EstimatedCost: "NaN"}, {EstimatedCost: "1", Settled: true}, {EstimatedCost: "1", ActualCost: "1"}, {EstimatedCost: "1.0000001"}} {
		if err := m.Reserve(ctx, 1, "task", q); err == nil {
			t.Fatalf("accepted invalid/oversized quote: %+v", q)
		}
	}
	if err := m.Reserve(ctx, 2, "task", meter.Usage{EstimatedCost: "0"}); err == nil {
		t.Fatal("foreign charge accepted")
	}
	if err := m.Reserve(ctx, 1, "task", meter.Usage{EstimatedCost: "0"}); err != nil {
		t.Fatal(err)
	}
	a, _ := m.svc.get(ctx, 1)
	if a.Available != "1.000000" || a.Balance != "1.000000" || len(a.Entries) != 1 {
		t.Fatal(a)
	}
}
