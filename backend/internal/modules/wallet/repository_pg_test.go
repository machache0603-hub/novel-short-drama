package wallet

import (
	"context"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestPGConcurrentRedemption(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("isolated PostgreSQL test requires TEST_DATABASE_URL")
	}
	ctx := context.Background()
	base, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer base.Close()
	schema := fmt.Sprintf("wallet_test_%d", time.Now().UnixNano())
	if _, err = base.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	defer base.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE")
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	repo, err := newStore(ctx, "", pool)
	if err != nil {
		t.Fatal(err)
	}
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
