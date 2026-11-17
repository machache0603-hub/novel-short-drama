package wallet

import (
	"backend/internal/pkg/meter"
	"context"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func pgWalletStore(t *testing.T) (*store, *pgxpool.Pool) {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("isolated PostgreSQL test requires TEST_DATABASE_URL")
	}
	ctx := context.Background()
	baseCfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	if baseCfg.ConnConfig.Host != "localhost" && !net.ParseIP(baseCfg.ConnConfig.Host).IsLoopback() && !strings.HasPrefix(baseCfg.ConnConfig.Host, "/") {
		t.Fatal("wallet tests only allow an explicit local PostgreSQL endpoint")
	}
	base, err := pgxpool.NewWithConfig(ctx, baseCfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(base.Close)
	schema := fmt.Sprintf("wallet_test_%d", time.Now().UnixNano())
	if _, err = base.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = base.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE") })
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	migration, err := os.ReadFile(filepath.Join("..", "..", "..", "migrations", "0026_create_wallet_accounts.up.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, string(migration)); err != nil {
		t.Fatal(err)
	}
	repo, err := newStore(ctx, "", pool)
	if err != nil {
		t.Fatal(err)
	}
	return repo, pool
}

func TestPGConcurrentRedemption(t *testing.T) {
	repo, pool := pgWalletStore(t)
	ctx := context.Background()
	a := account{Codes: map[string]redeemCode{hashCode("some_secret_code_123456"): {ID: "one", Amount: 5000000}}}
	if e := repo.transact(ctx, []int64{0}, func(d map[int64]account) error { d[0] = a; return nil }); e != nil {
		t.Fatal(e)
	}
	var n atomic.Int32
	var wg sync.WaitGroup
	for i := int64(1); i <= 24; i++ {
		wg.Add(1)
		go func(id int64) {
			defer wg.Done()
			other, e := newStore(ctx, "", pool)
			if e != nil {
				t.Error(e)
				return
			}
			s := service{repo: other}
			if _, e = s.redeem(ctx, id, "some_secret_code_123456"); e == nil {
				n.Add(1)
			}
		}(i)
	}
	wg.Wait()
	if n.Load() != 1 {
		t.Fatalf("%d successful redemptions", n.Load())
	}
}

func TestPGConcurrentRefund(t *testing.T) {
	repo, pool := pgWalletStore(t)
	ctx := context.Background()
	if err := repo.transact(ctx, []int64{1}, func(data map[int64]account) error {
		data[1] = account{Balance: 1000000}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	m := &Module{svc: &service{repo: repo}}
	if err := m.Begin(ctx, 1, "paid", "图片"); err != nil {
		t.Fatal(err)
	}
	receipt := meter.Usage{Status: "succeeded", ActualCost: "0.8", Settled: true}
	if err := m.Observe(ctx, 1, "paid", receipt); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for i := 0; i < 24; i++ {
		wg.Go(func() {
			// 各自持有存储实例，验证 PostgreSQL 锁而不是同实例的内存互斥锁。
			other, err := newStore(ctx, "", pool)
			if err != nil {
				t.Error(err)
				return
			}
			worker := &Module{svc: &service{repo: other}}
			if _, err := worker.Refund(ctx, 1, "paid"); err != nil {
				t.Error(err)
			}
			if err := worker.Observe(ctx, 1, "paid", receipt); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	a, err := m.svc.get(ctx, 1)
	if err != nil || a.Balance != "1.000000" || a.Available != a.Balance || len(a.Entries) != 2 {
		t.Fatal("数据库退款未保持原子性和幂等性", a, err)
	}
}
