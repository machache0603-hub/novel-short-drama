package wallet

import (
	"backend/internal/pkg/meter"
	"fmt"
	"reflect"
	"sync"
	"sync/atomic"
	"testing"
)

func TestFinishedUnpricedReviewAllowsQuotedWorkWithoutForgivingBill(t *testing.T) {
	m, ctx := fixture(t)
	if _, err := m.svc.adjust(ctx, 1, AdjustReq{"2.3", "test", "review_balance_123456"}); err != nil {
		t.Fatal(err)
	}
	for i := range 4 {
		if err := m.BeginQuoted(ctx, 1, fmt.Sprintf("paused_%d", i), "image", meter.Usage{EstimatedCost: "0.3"}); err != nil {
			t.Fatal(err)
		}
	}
	if err := m.Begin(ctx, 1, "completed_video", "37"); err != nil {
		t.Fatal(err)
	}
	if err := m.Observe(ctx, 1, "completed_video", meter.Usage{TaskID: "video_receipt", Status: "succeeded"}); err != nil {
		t.Fatal(err)
	}
	a, _ := m.svc.get(ctx, 1)
	if a.Available != "0.000000" || a.Held != "2.300000" || a.UnpricedReviewCount != 0 {
		t.Fatal("active unknown charge must reserve funds", a)
	}
	if err := m.Finish(ctx, 1, "completed_video"); err != nil {
		t.Fatal(err)
	}
	before, _ := m.svc.repo.read(ctx, 1)
	if err := m.MarkInterrupted(ctx, func(_ int64, id string) bool { return id != "completed_video" }); err != nil {
		t.Fatal(err)
	}
	a, _ = m.svc.get(ctx, 1)
	if a.Balance != "2.300000" || a.Available != "1.100000" || a.Held != "1.200000" || a.UnpricedReviewCount != 1 {
		t.Fatal("review blocked all funds or paused reservations were lost", a)
	}
	if err := m.Begin(ctx, 1, "another_unknown", "unknown"); err != errReviewRequired {
		t.Fatal("unpriced debt allowed to accumulate", err)
	}
	if err := m.ReserveUnknown(ctx, 1, "paused_0", meter.Usage{PricingMode: "per_token"}); err != errReviewRequired {
		t.Fatal("route switch bypassed review", err)
	}
	after, _ := m.svc.repo.read(ctx, 1)
	if !reflect.DeepEqual(before, after) {
		t.Fatal("reads, restart or rejected admission changed old charges")
	}
	// Admission remains atomic: only three 0.30 images fit into the remaining 1.10.
	var successes atomic.Int32
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := range 8 {
		wg.Go(func() {
			<-start
			err := m.BeginQuoted(ctx, 1, fmt.Sprintf("new_%d", i), "image", meter.Usage{EstimatedCost: "0.3"})
			if err == nil {
				successes.Add(1)
			} else if err != errInsufficient {
				t.Error(err)
			}
		})
	}
	close(start)
	wg.Wait()
	a, _ = m.svc.get(ctx, 1)
	if successes.Load() != 3 || a.Available != "0.200000" || a.Balance != "2.300000" || len(a.Entries) != 1 {
		t.Fatal("quoted admission overcommitted or deducted before settlement", successes.Load(), a)
	}
	after, _ = m.svc.repo.read(ctx, 1)
	for id, old := range before.Charges {
		if !reflect.DeepEqual(old, after.Charges[id]) {
			t.Fatal("historical charge changed", id)
		}
	}
	// A late confirmed bill still debits exactly once, even if it exceeds the balance.
	for range 3 {
		if err := m.Observe(ctx, 1, "completed_video", meter.Usage{Status: "succeeded", ActualCost: "2.5", Settled: true}); err != nil {
			t.Fatal(err)
		}
	}
	a, _ = m.svc.get(ctx, 1)
	if a.Balance != "-0.200000" || a.Available != "-0.200000" || a.UnpricedReviewCount != 0 || len(a.Entries) != 2 {
		t.Fatal("late bill waived, duplicated or clipped", a)
	}
	if err := m.BeginQuoted(ctx, 1, "unaffordable", "image", meter.Usage{EstimatedCost: "0.3"}); err != errInsufficient {
		t.Fatal("negative balance admitted paid work", err)
	}
}

func TestOnlyExplicitUnpricedReviewReleasesUnknownHold(t *testing.T) {
	for _, tc := range []struct {
		name      string
		active    bool
		usage     meter.Usage
		available int64
		reviews   int
	}{
		{"review", false, meter.Usage{Status: "待核对"}, 2300000, 1},
		{"active_review", true, meter.Usage{Status: "待核对"}, 0, 0},
		{"inactive_without_outcome", false, meter.Usage{Status: "pending"}, 0, 0},
		{"known_review", false, meter.Usage{Status: "待核对", EstimatedCost: "0.3"}, 2000000, 0},
		{"malformed_review", false, meter.Usage{Status: "待核对", EstimatedCost: "NaN"}, 0, 0},
		{"settled", false, meter.Usage{Status: "待核对", Settled: true}, 2300000, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a := account{Balance: 2300000, Charges: map[string]charge{"test": {Active: tc.active, Usage: tc.usage}}}
			if available(a) != tc.available || unpricedReviews(a) != tc.reviews {
				t.Fatal(a, available(a), unpricedReviews(a))
			}
		})
	}
}
