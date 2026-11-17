package billing

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"backend/internal/pkg/rating"
	"github.com/jackc/pgx/v5/pgxpool"
)

func pgBillingRepo(t *testing.T) (*repository, *pgxpool.Pool) {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("需要本机隔离 PostgreSQL TEST_DATABASE_URL")
	}
	parsed, e := url.Parse(dsn)
	if e != nil || (parsed.Hostname() != "127.0.0.1" && parsed.Hostname() != "localhost") || !strings.HasSuffix(parsed.Path, "_test") {
		t.Fatal("计费测试只接受回环地址和_test测试库")
	}
	ctx := context.Background()
	root, e := pgxpool.New(ctx, dsn)
	if e != nil {
		t.Fatal(e)
	}
	schema := fmt.Sprintf("billing_test_%d", time.Now().UnixNano())
	if _, e = root.Exec(ctx, "CREATE SCHEMA "+schema); e != nil {
		root.Close()
		t.Fatal(e)
	}
	cfg, e := pgxpool.ParseConfig(dsn)
	if e != nil {
		t.Fatal(e)
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	pool, e := pgxpool.NewWithConfig(ctx, cfg)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() {
		pool.Close()
		_, _ = root.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE")
		root.Close()
	})
	up, e := os.ReadFile(filepath.Join("..", "..", "..", "migrations", "0044_billing_documents.up.sql"))
	if e != nil {
		t.Fatal(e)
	}
	if _, e = pool.Exec(ctx, string(up)); e != nil {
		t.Fatal(e)
	}
	return &repository{pool: pool}, pool
}
func TestPGBillingMigrationRoundTripAndIdempotentUp(t *testing.T) {
	r, pool := pgBillingRepo(t)
	ctx := context.Background()
	up, e := os.ReadFile(filepath.Join("..", "..", "..", "migrations", "0044_billing_documents.up.sql"))
	if e != nil {
		t.Fatal(e)
	}
	if _, e = pool.Exec(ctx, string(up)); e != nil {
		t.Fatal(e)
	}
	if e = r.cas(ctx, document{Key: "evidence", Data: encode(map[string]string{"original": "preserved"})}, 0); e != nil {
		t.Fatal(e)
	}
	d, e := r.load(ctx, "evidence")
	if e != nil || d.Revision != 1 {
		t.Fatal(d, e)
	}
	down, e := os.ReadFile(filepath.Join("..", "..", "..", "migrations", "0044_billing_documents.down.sql"))
	if e != nil {
		t.Fatal(e)
	}
	if _, e = pool.Exec(ctx, string(down)); e != nil {
		t.Fatal(e)
	}
	var exists bool
	if e = pool.QueryRow(ctx, `SELECT to_regclass('billing_documents') IS NOT NULL`).Scan(&exists); e != nil || exists {
		t.Fatal(exists, e)
	}
	if _, e = pool.Exec(ctx, string(up)); e != nil {
		t.Fatal(e)
	}
}
func TestPGConcurrentDispatchReceiptAndRecovery(t *testing.T) {
	repo, _ := pgBillingRepo(t)
	ctx := context.Background()
	m := newLedgerTestMoney()
	base, _ := ledgerService(t)
	base.repo, base.money = repo, m
	b := testSettlement(t, testVersion(t, "per_request"), "pg-call")
	var allowed atomic.Int32
	var wg sync.WaitGroup
	for range 16 {
		wg.Go(func() {
			s := &service{repo: repo, money: m, logger: base.logger}
			out, e := s.Begin(ctx, 1, "pg-call", "PG并发", b)
			if e != nil {
				t.Error(e)
				return
			}
			if out.DispatchAllowed {
				allowed.Add(1)
			}
		})
	}
	wg.Wait()
	if allowed.Load() != 1 || m.commitCount["reserve"] != 1 {
		t.Fatal("CAS duplicated dispatch or reserve", allowed.Load(), m.commitCount)
	}
	receipt := successFacts(b, "pg-call", 1, 1)
	for range 16 {
		wg.Go(func() {
			s := &service{repo: repo, money: m, logger: base.logger}
			if _, e := s.Observe(ctx, 1, "pg-call", receipt); e != nil {
				t.Error(e)
			}
		})
	}
	wg.Wait()
	if m.commitCount["debit"] != 1 {
		t.Fatal(m.commitCount)
	}
	restarted := &service{repo: repo, money: m, logger: base.logger}
	if e := restarted.Recover(ctx); e != nil {
		t.Fatal(e)
	}
	out, e := restarted.Record(ctx, 1, "pg-call")
	if e != nil || out.Settlement.Status != "settled" || out.Settlement.Quote.Version.ID != b.Quote.Version.ID {
		t.Fatal(out, e)
	}
}
func TestPGPriceDraftCASAndSafePrefixQueries(t *testing.T) {
	repo, _ := pgBillingRepo(t)
	ctx := context.Background()
	s, _ := ledgerService(t)
	s.repo = repo
	v := pricedInventory(t, s)
	d, e := s.SaveDraft(ctx, v.Subject, DraftReq{Revision: "0", Draft: v})
	if e != nil {
		t.Fatal(e)
	}
	p, e := s.Publish(ctx, v.Subject, PublishReq{Revision: d.Revision})
	if e != nil || p.Published == nil {
		t.Fatal(p, e)
	}
	for _, key := range []string{"price:100%_safe", "price:100xxsafe"} {
		if e = repo.cas(ctx, document{Key: key, Data: encode(rating.Version{})}, 0); e != nil {
			t.Fatal(e)
		}
	}
	rows, e := repo.list(ctx, "price:100%_")
	if e != nil || len(rows) != 1 || rows[0].Key != "price:100%_safe" {
		t.Fatal(rows, e)
	}
}
