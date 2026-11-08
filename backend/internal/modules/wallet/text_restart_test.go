package wallet

import (
	"backend/internal/pkg/meter"
	"context"
	"path/filepath"
	"testing"
)

func TestTextRestartNeverRefundsUnknownSubmissionOrSettledUsage(t *testing.T) {
	for _, settled := range []bool{false, true} {
		m, ctx := fixture(t)
		_, err := m.svc.adjust(ctx, 1, AdjustReq{"10", "fixture", "text_restart_123456789"})
		if err != nil {
			t.Fatal(err)
		}
		if err = m.BeginText(ctx, 1, "text_job", "text", meter.Usage{EstimatedCost: "2", Status: "pending"}); err != nil {
			t.Fatal(err)
		}
		if settled {
			if err = m.Observe(ctx, 1, "text_job", meter.Usage{Settled: true, ActualCost: "2", Status: "succeeded"}); err != nil {
				t.Fatal(err)
			}
		}
		for range 2 {
			m, err = New(filepath.Dir(m.svc.repo.(*store).path), nil, func(context.Context, int64) error { return nil })
			if err != nil {
				t.Fatal(err)
			}
			a, err := m.svc.get(ctx, 1)
			if err != nil {
				t.Fatal(err)
			}
			if len(a.Charges) != 1 {
				t.Fatal(a)
			}
			c := a.Charges[0]
			if settled && (a.Balance != "8.000000" || !c.Usage.Settled || c.Usage.Status != "succeeded") {
				t.Fatal(a)
			}
			if !settled && (a.Balance != "10.000000" || a.UnpricedReviewCount != 0 || a.Held != "2.000000" || a.Available != "8.000000" || c.Usage.Status != "待核对") {
				t.Fatal(a)
			}

		}
		if err = m.BeginText(ctx, 1, "second", "text", meter.Usage{EstimatedCost: "2", Status: "pending"}); err != nil {
			t.Fatal("known review blocked new quote", err)
		}
		if err = m.BeginText(ctx, 1, "unknown", "text", meter.Usage{}); err == nil {
			t.Fatal("new unbounded text charge accepted")
		}
	}
}
