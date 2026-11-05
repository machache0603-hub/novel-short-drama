package wallet

import (
	"backend/internal/pkg/meter"
	"reflect"
	"sync"
	"sync/atomic"
	"testing"
)

func TestReserveUnknownReplacesKnownHoldWithoutCharging(t *testing.T) {
	m, ctx := fixture(t)
	if _, err := m.svc.adjust(ctx, 1, AdjustReq{"10", "test", "unknown_replace_1234"}); err != nil {
		t.Fatal(err)
	}
	if err := m.BeginQuoted(ctx, 1, "first", "image", meter.Usage{EstimatedCost: "4", PricingMode: "per_request", UnitPrice: "4"}); err != nil {
		t.Fatal(err)
	}
	if err := m.BeginQuoted(ctx, 1, "other", "image", meter.Usage{EstimatedCost: "2"}); err != nil {
		t.Fatal(err)
	}
	before, _ := m.svc.repo.read(ctx, 1)
	quote := meter.Usage{PricingMode: "per_token", InputPrice: "1", OutputPrice: "2", CostSource: "configured_price", Resolution: "4K"}
	for range 2 {
		if err := m.ReserveUnknown(ctx, 1, "first", quote); err != nil {
			t.Fatal(err)
		}
	}
	after, _ := m.svc.repo.read(ctx, 1)
	u := after.Charges["first"].Usage
	if available(after) != 0 || u.EstimatedCost != "" || u.UnitPrice != "" || u.PricingMode != "per_token" || u.OutputPrice != "2" {
		t.Fatal("known quote leaked into unknown route", after)
	}
	if after.Balance != before.Balance || !reflect.DeepEqual(after.Entries, before.Entries) || !reflect.DeepEqual(after.Charges["other"], before.Charges["other"]) {
		t.Fatal("changing a reservation changed money or another request")
	}
	if err := m.BeginQuoted(ctx, 1, "new", "image", meter.Usage{EstimatedCost: "0.1"}); err != errInsufficient {
		t.Fatal("unknown request allowed another paid request", err)
	}
	if err := m.Reserve(ctx, 1, "first", meter.Usage{EstimatedCost: "4"}); err != nil {
		t.Fatal(err)
	}
	account, _ := m.svc.get(ctx, 1)
	if account.Available != "4.000000" || account.Balance != "10.000000" || len(account.Entries) != 1 {
		t.Fatal("return to a known quote changed balance", account)
	}
}

func TestReserveUnknownCannotDisplaceAnotherUnknownHold(t *testing.T) {
	m, ctx := fixture(t)
	_, _ = m.svc.adjust(ctx, 1, AdjustReq{"10", "test", "unknown_blocked_1234"})
	if err := m.BeginQuoted(ctx, 1, "first", "image", meter.Usage{EstimatedCost: "4"}); err != nil {
		t.Fatal(err)
	}
	if err := m.Begin(ctx, 1, "other", "image"); err != nil {
		t.Fatal(err)
	}
	before, _ := m.svc.repo.read(ctx, 1)
	if err := m.ReserveUnknown(ctx, 1, "first", meter.Usage{}); err != errInsufficient {
		t.Fatal("another unknown hold was bypassed", err)
	}
	after, _ := m.svc.repo.read(ctx, 1)
	if !reflect.DeepEqual(before, after) {
		t.Fatal("failed reservation changed the wallet")
	}
}

func TestReserveUnknownRejectsForeignInvalidAndAcceptedCharges(t *testing.T) {
	m, ctx := fixture(t)
	_, _ = m.svc.adjust(ctx, 1, AdjustReq{"10", "test", "unknown_invalid_1234"})
	if err := m.BeginQuoted(ctx, 1, "job", "image", meter.Usage{EstimatedCost: "0.3"}); err != nil {
		t.Fatal(err)
	}
	before, _ := m.svc.repo.read(ctx, 1)
	for _, quote := range []meter.Usage{{EstimatedCost: "0"}, {Settled: true}, {ActualCost: "0"}, {RefundedCost: "0"}, {TaskID: "remote"}} {
		if err := m.ReserveUnknown(ctx, 1, "job", quote); err == nil {
			t.Fatalf("accepted invalid unknown quote: %+v", quote)
		}
	}
	if err := m.ReserveUnknown(ctx, 2, "job", meter.Usage{}); err == nil {
		t.Fatal("foreign charge was accepted")
	}
	after, _ := m.svc.repo.read(ctx, 1)
	if !reflect.DeepEqual(before, after) {
		t.Fatal("rejected operations changed the wallet")
	}
	for _, state := range []string{"accepted", "settled", "refunded", "finished"} {
		t.Run(state, func(t *testing.T) {
			m, ctx := fixture(t)
			_, _ = m.svc.adjust(ctx, 1, AdjustReq{"10", "test", "unknown_terminal_1234"})
			if err := m.BeginQuoted(ctx, 1, "job", "image", meter.Usage{EstimatedCost: "0.3"}); err != nil {
				t.Fatal(err)
			}
			var err error
			switch state {
			case "accepted":
				err = m.Observe(ctx, 1, "job", meter.Usage{TaskID: "remote", Status: "queued"})
			case "settled":
				err = m.Observe(ctx, 1, "job", meter.Usage{Status: "succeeded", Settled: true, ActualCost: "0.3"})
			case "refunded":
				_, err = m.Refund(ctx, 1, "job")
			case "finished":
				err = m.Finish(ctx, 1, "job")
			}
			if err != nil {
				t.Fatal(err)
			}
			before, _ := m.svc.repo.read(ctx, 1)
			if err := m.ReserveUnknown(ctx, 1, "job", meter.Usage{}); err != errConflict {
				t.Fatal("reopened accepted or completed request", err)
			}
			after, _ := m.svc.repo.read(ctx, 1)
			if !reflect.DeepEqual(before, after) {
				t.Fatal("rejected change mutated wallet")
			}
		})
	}
}

func TestReserveUnknownConcurrentFallbacksRemainExclusive(t *testing.T) {
	m, ctx := fixture(t)
	_, _ = m.svc.adjust(ctx, 1, AdjustReq{"1", "test", "unknown_concurrent_1234"})
	for _, id := range []string{"first", "second"} {
		if err := m.BeginQuoted(ctx, 1, id, "image", meter.Usage{EstimatedCost: "0.3"}); err != nil {
			t.Fatal(err)
		}
	}
	start := make(chan struct{})
	var successes atomic.Int32
	var wg sync.WaitGroup
	for _, id := range []string{"first", "second"} {
		wg.Go(func() {
			<-start
			err := m.ReserveUnknown(ctx, 1, id, meter.Usage{})
			if err == nil {
				successes.Add(1)
			} else if err != errInsufficient {
				t.Error(err)
			}
		})
	}
	close(start)
	wg.Wait()
	a, _ := m.svc.get(ctx, 1)
	if successes.Load() != 1 || a.Available != "0.000000" || a.Balance != "1.000000" || len(a.Entries) != 1 {
		t.Fatal("unknown fallback admission was not atomic", successes.Load(), a)
	}
}
