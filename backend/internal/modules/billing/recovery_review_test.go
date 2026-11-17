package billing

import (
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"context"
	"testing"
)

func TestReviewInsufficientReserveThenTopup(t *testing.T) {
	s, m := ledgerService(t)
	ctx := context.Background()
	m.balance = 0
	b := testSettlement(t, testVersion(t, "per_request"), "rejected-before-dispatch")
	if _, err := s.Begin(ctx, 1, "rejected-before-dispatch", "rejected user request", b); err == nil {
		t.Fatal("expected insufficient reserve")
	}
	initial, err := s.Record(ctx, 1, "rejected-before-dispatch")
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("after rejected Begin: dispatch=%v pending=%d status=%s", initial.DispatchIntent, initial.PendingActions, initial.Settlement.Status)
	m.balance = 10000000
	if err = s.Replay(ctx); err != nil {
		t.Fatal(err)
	}
	out, err := s.Record(ctx, 1, "rejected-before-dispatch")
	if err != nil {
		t.Fatal(err)
	}
	reserved, debited, _, state, err := m.FundsState(ctx, 1, "rejected-before-dispatch")
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("after topup+Replay: reserved=%d debited=%d state=%s dispatch=%v pending=%d status=%s", reserved, debited, state, out.DispatchIntent, out.PendingActions, out.Settlement.Status)
	if reserved != 0 {
		t.Fatalf("rejected undispatched request unexpectedly reserved %d after topup+Replay", reserved)
	}
}

func TestReviewConflictWhileDebitPending(t *testing.T) {
	s, m := ledgerService(t)
	ctx := context.Background()
	b := testSettlement(t, testVersion(t, "per_token"), "conflict-while-wallet-pending")
	if _, err := s.Begin(ctx, 1, b.InvocationID, "pending wallet", b); err != nil {
		t.Fatal(err)
	}
	m.failBefore = "debit"
	if _, err := s.Observe(ctx, 1, b.InvocationID, successFacts(b, b.InvocationID, 10, 20)); err == nil {
		t.Fatal("expected failed debit")
	}
	before, _ := s.Record(ctx, 1, b.InvocationID)
	t.Logf("before conflicting receipt: status=%s reason=%s pending=%d debits=%d", before.Settlement.Status, before.Settlement.ReviewReason, before.PendingActions, m.commitCount["debit"])
	out, err := s.Observe(ctx, 1, b.InvocationID, successFacts(b, b.InvocationID, 100, 200))
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("after conflict: status=%s reason=%s total=%d pending=%d debits=%d balance=%d", out.Settlement.Status, out.Settlement.ReviewReason, out.Settlement.Result.TotalMicros, out.PendingActions, m.commitCount["debit"], m.balance)
	if out.Settlement.Status != "review" || m.commitCount["debit"] != 0 {
		t.Fatalf("conflicting receipt unexpectedly committed prior unexecuted debit and hid review: %+v", out)
	}
}

func TestReviewDifferenceReserveFailureCanStillRelease(t *testing.T) {
	for _, action := range []string{"release", "refund"} {
		t.Run(action, func(t *testing.T) {
			r, m := runtimeFixture(t)
			ctx := context.Background()
			m.balance = 100
			quote := runtimeQuoted(t, rating.Template{Mode: "per_token", InputPrice: "1", OutputPrice: "0"}, map[string]int64{rating.InputTokens: 100, rating.OutputTokens: 0})
			if err := r.BeginQuoted(ctx, 1, "difference-rejected", "known base hold", quote); err != nil {
				t.Fatal(err)
			}
			input, output := 200, 0
			if err := r.Observe(ctx, 1, "difference-rejected", meter.Usage{Status: "succeeded", InputTokens: &input, OutputTokens: &output}); err == nil {
				t.Fatal("expected exceeds authorization")
			}
			before, _ := r.svc.Record(ctx, 1, "difference-rejected")
			if _, err := r.svc.Authorize(ctx, 1, "difference-rejected", AuthorizeReq{Fingerprint: before.Fingerprint, AdditionalMicros: 100, IdempotencyKey: "user-extra-approval"}); err == nil {
				t.Fatal("expected insufficient difference reservation")
			}
			current, _ := r.svc.Record(ctx, 1, "difference-rejected")
			_, err := r.svc.Review(ctx, 1, "difference-rejected", ReviewReq{Fingerprint: current.Fingerprint, Action: action, Reason: "administrator decided no charge"})
			held, debited, _, state, _ := m.FundsState(ctx, 1, "difference-rejected")
			t.Logf("action=%s reviewError=%v baseHeld=%d debited=%d state=%s pending=%d", action, err, held, debited, state, current.PendingActions)
			if err != nil || held != 0 {
				t.Fatalf("failed difference reserve prevents confirmed cancellation without topup: error=%v held=%d", err, held)
			}
		})
	}
}
