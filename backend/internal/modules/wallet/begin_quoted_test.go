package wallet

import (
	"fmt"
	"sync"
	"sync/atomic"
	"testing"

	"backend/internal/pkg/meter"
)

func TestBeginQuotedConcurrentAffordableJobsDoNotCreateUnknownHolds(t *testing.T) {
	m, ctx := fixture(t)
	if _, err := m.svc.adjust(ctx, 1, AdjustReq{"10", "充值", "quoted_concurrent_1234"}); err != nil {
		t.Fatal(err)
	}
	quote := meter.Usage{Status: "queued", EstimatedCost: "4", PricingMode: "per_second", UnitPrice: "0.8", DurationSec: 5, Resolution: "720p", CostSource: "configured_price"}
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := range 2 {
		wg.Go(func() {
			<-start
			if err := m.BeginQuoted(ctx, 1, fmt.Sprintf("quoted_%d", i), "开放 API", quote); err != nil {
				t.Errorf("affordable concurrent job rejected: %v", err)
			}
		})
	}
	close(start)
	wg.Wait()
	a, err := m.svc.get(ctx, 1)
	if err != nil || a.Balance != "10.000000" || a.Available != "2.000000" || len(a.Entries) != 1 || len(a.Charges) != 2 {
		t.Fatal(a, err)
	}
	for _, c := range a.Charges {
		if c.Usage.EstimatedCost != "4.000000" || c.Usage.PricingMode != "per_second" || c.Usage.DurationSec != 5 || c.Usage.Resolution != "720p" || c.Usage.Settled {
			t.Fatal("initial local quote not preserved", c)
		}
	}
	if err = m.BeginQuoted(ctx, 1, "quoted_0", "duplicate", quote); err != errConflict {
		t.Fatal("same billing identity accepted twice", err)
	}
	if err = m.Reserve(ctx, 1, "quoted_0", meter.Usage{EstimatedCost: "7"}); err != errInsufficient {
		t.Fatal("fallback exceeded remaining balance", err)
	}
	if _, err = m.Refund(ctx, 1, "quoted_0"); err != nil {
		t.Fatal(err)
	}
	if err = m.Reserve(ctx, 1, "quoted_1", meter.Usage{EstimatedCost: "6"}); err != nil {
		t.Fatal(err)
	}
	if err = m.Observe(ctx, 1, "quoted_1", meter.Usage{Status: "succeeded", Settled: true, ActualCost: "6"}); err != nil {
		t.Fatal(err)
	}
	if err = m.Finish(ctx, 1, "quoted_1"); err != nil {
		t.Fatal(err)
	}
	a, _ = m.svc.get(ctx, 1)
	if a.Balance != "4.000000" || a.Available != "4.000000" || len(a.Entries) != 2 {
		t.Fatal("quote opening debited money or refund changed other job", a)
	}
}

func TestBeginQuotedConcurrentOvercommitIsAtomic(t *testing.T) {
	m, ctx := fixture(t)
	_, _ = m.svc.adjust(ctx, 1, AdjustReq{"10", "充值", "quoted_overcommit_1234"})
	var successes atomic.Int32
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := range 8 {
		wg.Go(func() {
			<-start
			err := m.BeginQuoted(ctx, 1, fmt.Sprintf("overcommit_%d", i), "API", meter.Usage{EstimatedCost: "6"})
			if err == nil {
				successes.Add(1)
			} else if err != errInsufficient {
				t.Errorf("unexpected error: %v", err)
			}
		})
	}
	close(start)
	wg.Wait()
	a, err := m.svc.get(ctx, 1)
	if err != nil || successes.Load() != 1 || len(a.Charges) != 1 || a.Balance != "10.000000" || a.Available != "4.000000" || len(a.Entries) != 1 {
		t.Fatal(successes.Load(), a, err)
	}
}

func TestBeginQuotedRejectsInvalidQuoteAndPreservesUnknownHoldRules(t *testing.T) {
	m, ctx := fixture(t)
	_, _ = m.svc.adjust(ctx, 1, AdjustReq{"10", "充值", "quoted_validation_1234"})
	for i, quote := range []meter.Usage{{}, {EstimatedCost: "-1"}, {EstimatedCost: "NaN"}, {EstimatedCost: "1", Settled: true}, {EstimatedCost: "1", ActualCost: "1"}} {
		if err := m.BeginQuoted(ctx, 1, fmt.Sprintf("invalid_%d", i), "API", quote); err != errAmount {
			t.Fatal(quote, err)
		}
	}
	if err := m.Begin(ctx, 1, "unknown", "Token API"); err != nil {
		t.Fatal(err)
	}
	if err := m.BeginQuoted(ctx, 1, "known", "API", meter.Usage{EstimatedCost: "1"}); err != errInsufficient {
		t.Fatal("unknown token reservation was ignored", err)
	}
	a, _ := m.svc.get(ctx, 1)
	if len(a.Charges) != 1 || a.Balance != "10.000000" || a.Available != "0.000000" {
		t.Fatal(a)
	}
}
