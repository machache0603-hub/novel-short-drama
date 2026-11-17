package wallet

import (
	"context"
	"errors"
	"fmt"
	"os"
	"testing"
)

func TestFundsActionRejectedDistinguishesDefiniteRejectionAndUnknownOutcome(t *testing.T) {
	m, ctx := fundedWallet(t, 10)
	for name, err := range map[string]error{
		"insufficient":  m.ReserveFunds(ctx, 1, "a", "a-reserve", "quote", "调用", 11, 11),
		"negative":      m.ReserveFunds(ctx, 1, "b", "b-reserve", "quote", "调用", -1, 1),
		"zero_auth":     m.ReserveFunds(ctx, 1, "c", "c-reserve", "quote", "调用", 1, 0),
		"legacy_amount": errAmount,
	} {
		t.Run(name, func(t *testing.T) {
			if err == nil || !m.FundsActionRejected(fmt.Errorf("outer call: %w", err)) {
				t.Fatalf("definite precommit rejection not classified: %v", err)
			}
		})
	}
	unknown := errors.New("commit acknowledgement unavailable")
	for name, err := range map[string]error{
		"nil":             nil,
		"persistence":     &os.PathError{Op: "rename", Path: "isolated-test-wallet", Err: os.ErrPermission},
		"unknown_commit":  unknown,
		"cancelled":       context.Canceled,
		"deadline":        context.DeadlineExceeded,
		"idempotency":     ErrFundsConflict,
		"state":           ErrFundsState,
		"legacy_conflict": errConflict,
		"joined_unknown":  errors.Join(ErrFundsAmount, unknown),
	} {
		t.Run(name, func(t *testing.T) {
			if m.FundsActionRejected(err) || err != nil && m.FundsActionRejected(fmt.Errorf("outer call: %w", err)) {
				t.Fatalf("uncertain or historical action marked as definitely uncommitted: %v", err)
			}
		})
	}
	a, err := m.svc.repo.read(ctx, 1)
	if err != nil || a.Balance != 10 || len(a.Funds) != 0 || len(a.Entries) != 0 {
		t.Fatalf("rejected action changed wallet: %+v %v", a, err)
	}
}
