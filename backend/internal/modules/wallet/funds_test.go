package wallet

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"backend/internal/pkg/meter"
)

func fundedWallet(t *testing.T, amount int64) (*Module, context.Context) {
	t.Helper()
	m, ctx := fixture(t)
	if err := m.svc.repo.transact(ctx, []int64{1}, func(data map[int64]account) error {
		data[1] = account{Balance: amount}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return m, ctx
}

func assertFunds(t *testing.T, m *Module, ctx context.Context, id string, reserved, debited, refunded int64, state string) {
	t.Helper()
	r, d, f, s, err := m.FundsState(ctx, 1, id)
	if err != nil || r != reserved || d != debited || f != refunded || s != state {
		t.Fatalf("fund state: %d/%d/%d/%s, want %d/%d/%d/%s: %v", r, d, f, s, reserved, debited, refunded, state, err)
	}
}

func TestFundsExplicitFreeWorksAtZeroAndNegativeBalance(t *testing.T) {
	for _, balance := range []int64{0, -1000} {
		t.Run(fmt.Sprintf("balance_%d", balance), func(t *testing.T) {
			m, ctx := fundedWallet(t, balance)
			if err := m.ReserveFunds(ctx, 1, "free", "reserve-free", "free-price", "免费模型", 0, 0); err != nil {
				t.Fatal(err)
			}
			if err := m.DebitFunds(ctx, 1, "free", "debit-free", "free-result", "免费模型", 0, 0); err != nil {
				t.Fatal(err)
			}
			assertFunds(t, m, ctx, "free", 0, 0, 0, "settled")
			a, err := m.svc.repo.read(ctx, 1)
			if err != nil || a.Balance != balance {
				t.Fatalf("free changed wallet balance: %+v %v", a, err)
			}
			if err := m.ReserveFunds(ctx, 1, "charged", "reserve-charged", "charged-price", "收费模型", 1, 1); !errors.Is(err, errInsufficient) {
				t.Fatalf("nonzero charge bypassed insufficient balance: %v", err)
			}
		})
	}
}

func TestFundsLifecycleIdempotenceAndLedgerPreservation(t *testing.T) {
	m, ctx := fundedWallet(t, 1000)
	reserve := func() error {
		return m.ReserveFunds(ctx, 1, "invoice", "reserve", "quote-fingerprint", "模型调用", 200, 400)
	}
	if err := reserve(); err != nil {
		t.Fatal(err)
	}
	for range 3 {
		if err := reserve(); err != nil {
			t.Fatal(err)
		}
	}
	a, _ := m.svc.repo.read(ctx, 1)
	if a.Balance != 1000 || available(a) != 800 || len(a.Entries) != 0 || len(a.FundActions) != 1 {
		t.Fatal("reserve debited or duplicated", a)
	}
	if err := m.AdjustFunds(ctx, 1, "invoice", "adjust", "adjust-fingerprint", "模型调用", 300, 400); err != nil {
		t.Fatal(err)
	}
	assertFunds(t, m, ctx, "invoice", 300, 0, 0, "reserved")
	for range 3 {
		if err := m.DebitFunds(ctx, 1, "invoice", "debit", "calculation-fingerprint", "模型调用", 250, 400); err != nil {
			t.Fatal(err)
		}
	}
	assertFunds(t, m, ctx, "invoice", 0, 250, 0, "settled")
	if err := m.ReleaseFunds(ctx, 1, "invoice", "release-after-debit", "release", "模型调用", 0, 400); !errors.Is(err, ErrFundsState) {
		t.Fatal("release must not refund a settled debit", err)
	}
	if err := m.RefundFunds(ctx, 1, "invoice", "refund-1", "refund-fingerprint", "部分退款", 100, 400); err != nil {
		t.Fatal(err)
	}
	assertFunds(t, m, ctx, "invoice", 0, 250, 100, "partially_refunded")
	for range 3 {
		if err := m.RefundFunds(ctx, 1, "invoice", "refund-2", "refund-rest", "退回余款", 150, 400); err != nil {
			t.Fatal(err)
		}
	}
	assertFunds(t, m, ctx, "invoice", 0, 250, 250, "refunded")
	a, _ = m.svc.repo.read(ctx, 1)
	if a.Balance != 1000 || available(a) != 1000 || len(a.Entries) != 3 || a.Entries[0].Delta != -250 || a.Entries[1].Delta != 100 || a.Entries[2].Delta != 150 {
		t.Fatal("refund must preserve original debit and add adjustments", a)
	}
	if err := m.DebitFunds(ctx, 1, "invoice", "debit", "changed-calculation", "模型调用", 250, 400); !errors.Is(err, ErrFundsConflict) {
		t.Fatal("conflicting replay silently accepted", err)
	}
}

func TestFundsRejectsIdempotencyKeyContentConflicts(t *testing.T) {
	cases := []struct {
		name, business, fingerprint, label string
		amount, authorization              int64
		adjust                             bool
	}{
		{"amount", "invoice", "fp", "调用", 9, 20, false},
		{"authorization", "invoice", "fp", "调用", 10, 21, false},
		{"business", "other-invoice", "fp", "调用", 10, 20, false},
		{"fingerprint", "invoice", "other-fp", "调用", 10, 20, false},
		{"label", "invoice", "fp", "不同备注", 10, 20, false},
		{"action", "invoice", "fp", "调用", 10, 20, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			m, ctx := fundedWallet(t, 100)
			if err := m.ReserveFunds(ctx, 1, "invoice", "same-key", "fp", "调用", 10, 20); err != nil {
				t.Fatal(err)
			}
			fn := m.ReserveFunds
			if tc.adjust {
				fn = m.AdjustFunds
			}
			if err := fn(ctx, 1, tc.business, "same-key", tc.fingerprint, tc.label, tc.amount, tc.authorization); !errors.Is(err, ErrFundsConflict) {
				t.Fatal(err)
			}
			assertFunds(t, m, ctx, "invoice", 10, 0, 0, "reserved")
		})
	}
}

func TestFundsZeroAuthorizationAndInvalidAmounts(t *testing.T) {
	m, ctx := fundedWallet(t, 0)
	for _, bad := range []struct{ amount, cap int64 }{{-1, 1}, {1, -1}, {math.MaxInt64, math.MaxInt64}} {
		if err := m.ReserveFunds(ctx, 1, "bad", "bad-key", "fp", "调用", bad.amount, bad.cap); !errors.Is(err, ErrFundsAmount) {
			t.Fatal("invalid amount accepted", bad, err)
		}
	}
	if err := m.ReserveFunds(ctx, 1, "bad", "bad-key", "fp", "调用", 1, 0); !errors.Is(err, ErrFundsAuthorization) {
		t.Fatal("zero cap interpreted as unlimited", err)
	}
	if err := m.ReserveFunds(ctx, 1, "free", "reserve-zero", "fp", "明确免费", 0, 0); err != nil {
		t.Fatal(err)
	}
	if err := m.DebitFunds(ctx, 1, "free", "debit-positive", "calc", "明确免费", 1, 0); !errors.Is(err, ErrFundsAuthorization) {
		t.Fatal(err)
	}
	if err := m.AdjustFunds(ctx, 1, "free", "raise-cap", "calc", "明确免费", 1, 1); !errors.Is(err, ErrFundsAuthorization) {
		t.Fatal("adjust escalated frozen authorization", err)
	}
	if err := m.DebitFunds(ctx, 1, "free", "debit-zero", "calc", "明确免费", 0, 0); err != nil {
		t.Fatal(err)
	}
	assertFunds(t, m, ctx, "free", 0, 0, 0, "settled")
	if _, _, _, _, err := m.FundsState(ctx, 2, "free"); err == nil {
		t.Fatal("foreign user saw another user's funds")
	}
}

func TestFundsProtectsConcurrentBudgetAndLegacyHolds(t *testing.T) {
	m, ctx := fundedWallet(t, 10)
	var accepted atomic.Int32
	var wg sync.WaitGroup
	for i := range 40 {
		wg.Go(func() {
			id := fmt.Sprintf("invoice-%d", i)
			if err := m.ReserveFunds(ctx, 1, id, id, "fp", "调用", 3, 3); err == nil {
				accepted.Add(1)
			} else if !errors.Is(err, errInsufficient) {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	a, _ := m.svc.repo.read(ctx, 1)
	if accepted.Load() != 3 || available(a) != 1 || a.Balance != 10 || len(a.Entries) != 0 {
		t.Fatal("concurrent over-reservation", accepted.Load(), a)
	}
	legacy, legacyCtx := fundedWallet(t, 1000000)
	if err := legacy.BeginQuoted(legacyCtx, 1, "legacy", "旧任务", meter.Usage{EstimatedCost: "0.7"}); err != nil {
		t.Fatal(err)
	}
	if err := legacy.ReserveFunds(legacyCtx, 1, "legacy", "collision", "fp", "旧任务", 0, 0); !errors.Is(err, ErrFundsConflict) {
		t.Fatal("same legacy task acquired a second hold", err)
	}
	if err := legacy.ReserveFunds(legacyCtx, 1, "new", "new", "fp", "新任务", 300001, 300001); !errors.Is(err, errInsufficient) {
		t.Fatal("ignored legacy hold", err)
	}
	if err := legacy.ReserveFunds(legacyCtx, 1, "new", "new", "fp", "新任务", 300000, 300000); err != nil {
		t.Fatal(err)
	}
	if err := legacy.BeginQuoted(legacyCtx, 1, "legacy-next", "旧任务", meter.Usage{EstimatedCost: "0.000001"}); !errors.Is(err, errInsufficient) {
		t.Fatal("legacy admission ignored new hold", err)
	}
}

func TestFundsDebitNeverExceedsAuthorizationOrOtherReservations(t *testing.T) {
	m, ctx := fundedWallet(t, 100)
	if err := m.ReserveFunds(ctx, 1, "a", "reserve-a", "fp", "调用", 10, 100); err != nil {
		t.Fatal(err)
	}
	if err := m.ReserveFunds(ctx, 1, "b", "reserve-b", "fp", "调用", 80, 80); err != nil {
		t.Fatal(err)
	}
	if err := m.DebitFunds(ctx, 1, "a", "debit-a", "calc", "调用", 101, 100); !errors.Is(err, ErrFundsAuthorization) {
		t.Fatal(err)
	}
	if err := m.DebitFunds(ctx, 1, "a", "debit-a", "calc", "调用", 30, 100); !errors.Is(err, errInsufficient) {
		t.Fatal("debit spent another invoice's reserve", err)
	}
	assertFunds(t, m, ctx, "a", 10, 0, 0, "reserved")
	if err := m.DebitFunds(ctx, 1, "a", "debit-a", "calc", "调用", 20, 100); err != nil {
		t.Fatal(err)
	}
	a, _ := m.svc.repo.read(ctx, 1)
	if a.Balance != 80 || available(a) != 0 {
		t.Fatal(a)
	}
}

func TestFundsPreventsLegacyDoubleReservationAndUnlinkedLedgerAdoption(t *testing.T) {
	m, ctx := fundedWallet(t, 1000000)
	if err := m.ReserveFunds(ctx, 1, "new-invoice", "reserve", "fp", "调用", 100, 200); err != nil {
		t.Fatal(err)
	}
	for _, fn := range []func() error{
		func() error { return m.Begin(ctx, 1, "new-invoice", "调用") },
		func() error {
			return m.BeginQuoted(ctx, 1, "new-invoice", "调用", meter.Usage{EstimatedCost: "0.000100"})
		},
		func() error {
			return m.BeginText(ctx, 1, "new-invoice", "调用", meter.Usage{EstimatedCost: "0.000100"})
		},
		func() error {
			_, err := m.EnsureQuoted(ctx, 1, "new-invoice", "调用", meter.Usage{EstimatedCost: "0.000100"})
			return err
		},
	} {
		if err := fn(); !errors.Is(err, ErrFundsConflict) {
			t.Fatal("legacy path established duplicate charge", err)
		}
	}
	if err := m.svc.repo.transact(ctx, []int64{1}, func(data map[int64]account) error {
		a := data[1]
		a.Entries = append(a.Entries, entry{ID: "funds_debit_collision", Delta: -100, After: 1000000, Kind: "模型消费", Reason: "调用"})
		data[1] = a
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := m.DebitFunds(ctx, 1, "new-invoice", "collision", "calc", "调用", 100, 200); !errors.Is(err, ErrFundsConflict) {
		t.Fatal("adopted unlinked historical ledger entry", err)
	}
	assertFunds(t, m, ctx, "new-invoice", 100, 0, 0, "reserved")
}

func TestFundsReleaseDoesNotCreditAndRefundCannotOverRefund(t *testing.T) {
	m, ctx := fundedWallet(t, 100)
	if err := m.ReserveFunds(ctx, 1, "release", "reserve", "fp", "调用", 80, 80); err != nil {
		t.Fatal(err)
	}
	for range 3 {
		if err := m.ReleaseFunds(ctx, 1, "release", "release", "not-dispatched", "释放", 0, 80); err != nil {
			t.Fatal(err)
		}
	}
	if err := m.DebitFunds(ctx, 1, "release", "late", "late-result", "调用", 10, 80); !errors.Is(err, ErrFundsState) {
		t.Fatal("late receipt revived released funds", err)
	}
	a, _ := m.svc.repo.read(ctx, 1)
	if a.Balance != 100 || len(a.Entries) != 0 || available(a) != 100 {
		t.Fatal("release credited a quote", a)
	}
	if err := m.ReserveFunds(ctx, 1, "paid", "reserve-paid", "fp", "调用", 50, 50); err != nil {
		t.Fatal(err)
	}
	if err := m.DebitFunds(ctx, 1, "paid", "debit-paid", "calc", "调用", 50, 50); err != nil {
		t.Fatal(err)
	}
	var refunded atomic.Int32
	var wg sync.WaitGroup
	for i := range 20 {
		wg.Go(func() {
			err := m.RefundFunds(ctx, 1, "paid", fmt.Sprintf("refund-%d", i), "review", "退款", 10, 50)
			if err == nil {
				refunded.Add(1)
			} else if !errors.Is(err, ErrFundsState) {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if refunded.Load() != 5 {
		t.Fatal("refunded more than the debit", refunded.Load())
	}
	assertFunds(t, m, ctx, "paid", 0, 50, 50, "refunded")
}

func TestFundsFailedWriteCancellationAndRestartRecovery(t *testing.T) {
	m, ctx := fundedWallet(t, 100)
	if err := m.ReserveFunds(ctx, 1, "invoice", "reserve", "fp", "调用", 60, 80); err != nil {
		t.Fatal(err)
	}
	repo := m.svc.repo.(*store)
	path := repo.path
	before, _ := os.ReadFile(path)
	repo.path = filepath.Join(path, "not-a-directory")
	if err := m.DebitFunds(ctx, 1, "invoice", "debit", "calc", "调用", 50, 80); err == nil {
		t.Fatal("expected failed write")
	}
	repo.path = path
	assertFunds(t, m, ctx, "invoice", 60, 0, 0, "reserved")
	if now, _ := os.ReadFile(path); string(now) != string(before) {
		t.Fatal("failed write altered persisted wallet")
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if err := m.DebitFunds(cancelled, 1, "invoice", "debit", "calc", "调用", 50, 80); !errors.Is(err, context.Canceled) {
		t.Fatal("cancelled mutation committed", err)
	}
	if err := m.DebitFunds(ctx, 1, "invoice", "debit", "calc", "调用", 50, 80); err != nil {
		t.Fatal(err)
	}
	if err := m.ReserveFunds(ctx, 1, "unresolved", "reserve-unresolved", "fp", "结果不明", 40, 40); err != nil {
		t.Fatal(err)
	}
	reloaded, err := New(filepath.Dir(path), nil, func(context.Context, int64) error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	assertFunds(t, reloaded, ctx, "invoice", 0, 50, 0, "settled")
	assertFunds(t, reloaded, ctx, "unresolved", 40, 0, 0, "reserved")
	if err := reloaded.DebitFunds(ctx, 1, "invoice", "debit", "calc", "调用", 50, 80); err != nil {
		t.Fatal(err)
	}
	a, _ := reloaded.svc.repo.read(ctx, 1)
	if a.Balance != 50 || len(a.Entries) != 1 || available(a) != 10 {
		t.Fatal("restart lost holds or repeated debit", a)
	}
}

func TestFundsCommitSignalAndLegacyHistoryRemainExact(t *testing.T) {
	m, ctx := fundedWallet(t, 100)
	old := charge{ID: "old", Label: "原价目", Usage: meter.Usage{PricingMode: "per_token", InputPrice: "1.230000", OutputPrice: "4", ActualCost: "0.000001", Settled: true}, CreatedAt: "2026-01-01T00:00:00Z"}
	if err := m.svc.repo.transact(ctx, []int64{1}, func(data map[int64]account) error {
		a := data[1]
		a.Charges = map[string]charge{"old": old}
		a.Entries = []entry{{ID: "old-ledger", Delta: -1, After: 100, Kind: "旧消费", Reason: "原始快照"}}
		data[1] = a
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	changes, stop := m.hub.subscribe(1)
	defer stop()
	if err := m.ReserveFunds(ctx, 1, "new", "reserve", "fp", "新调用", 20, 20); err != nil {
		t.Fatal(err)
	}
	if !signalled(changes, time.Second) {
		t.Fatal("committed reservation not notified")
	}
	if err := m.DebitFunds(ctx, 1, "new", "debit", "calc", "新调用", 21, 20); err == nil {
		t.Fatal("expected authorization failure")
	}
	if signalled(changes, 20*time.Millisecond) {
		t.Fatal("failed funds action emitted balance signal")
	}
	a, _ := m.svc.repo.read(ctx, 1)
	before, _ := json.Marshal(old)
	after, _ := json.Marshal(a.Charges["old"])
	if string(before) != string(after) || len(a.Entries) != 1 || a.Entries[0].ID != "old-ledger" || a.Entries[0].Delta != -1 || a.Balance != 100 {
		t.Fatal("new funds rewrote historical record", a)
	}
}
