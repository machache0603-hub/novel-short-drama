package wallet

import (
	"context"
	"errors"
	"sync"
	"testing"
)

// 各协程持有独立 store，验证 PostgreSQL 事务锁、重放与恢复，不依赖同实例内存互斥。
func TestPGFundsConcurrentReplayAndRecovery(t *testing.T) {
	repo, pool := pgWalletStore(t)
	ctx := context.Background()
	if err := repo.transact(ctx, []int64{1}, func(data map[int64]account) error {
		data[1] = account{Balance: 1000}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	workers := func(fn func(*Module) error) {
		t.Helper()
		var wg sync.WaitGroup
		for range 24 {
			wg.Go(func() {
				r, err := newStore(ctx, "", pool)
				if err != nil {
					t.Error(err)
					return
				}
				if err := fn(&Module{svc: &service{repo: r}}); err != nil {
					t.Error(err)
				}
			})
		}
		wg.Wait()
	}
	workers(func(m *Module) error {
		return m.ReserveFunds(ctx, 1, "invoice", "reserve", "price-snapshot", "模型调用", 400, 500)
	})
	workers(func(m *Module) error {
		return m.DebitFunds(ctx, 1, "invoice", "debit", "calculation", "模型调用", 250, 500)
	})
	workers(func(m *Module) error {
		return m.RefundFunds(ctx, 1, "invoice", "refund", "adjustment", "部分退款", 100, 500)
	})
	m := &Module{svc: &service{repo: repo}}
	assertFunds(t, m, ctx, "invoice", 0, 250, 100, "partially_refunded")
	a, err := repo.read(ctx, 1)
	if err != nil || a.Balance != 850 || len(a.Entries) != 2 || len(a.FundActions) != 3 {
		t.Fatal("concurrent replay duplicated funds", a, err)
	}
	if err := m.RefundFunds(ctx, 1, "invoice", "refund", "conflicting-calculation", "部分退款", 100, 500); !errors.Is(err, ErrFundsConflict) {
		t.Fatal("database replay ignored fingerprint conflict", err)
	}
	if err := m.ReserveFunds(ctx, 1, "unresolved", "reserve-next", "price-snapshot", "结果不明", 500, 500); err != nil {
		t.Fatal(err)
	}
	reloaded, err := New("", pool, func(context.Context, int64) error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	assertFunds(t, reloaded, ctx, "invoice", 0, 250, 100, "partially_refunded")
	assertFunds(t, reloaded, ctx, "unresolved", 500, 0, 0, "reserved")
	if err := reloaded.RefundFunds(ctx, 1, "invoice", "refund", "adjustment", "部分退款", 100, 500); err != nil {
		t.Fatal(err)
	}
	a, err = repo.read(ctx, 1)
	if err != nil || a.Balance != 850 || available(a) != 350 || len(a.Entries) != 2 {
		t.Fatal("recovery altered ledger or lost original hold", a, err)
	}
}
