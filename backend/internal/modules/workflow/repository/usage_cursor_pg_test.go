package repository

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// 数据库模式的游标分页：按 created_at DESC, id DESC 连续读取，同一时刻的记录按编号区分，相邻页不重复、不漏项，
// 结果与文件模式一致。
func TestUsageStoreCursorPagingPostgres(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires isolated TEST_DATABASE_URL")
	}
	ctx := context.Background()
	base, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer base.Close()
	schema := fmt.Sprintf("usage_cursor_test_%d", time.Now().UnixNano())
	quoted := pgx.Identifier{schema}.Sanitize()
	if _, err = base.Exec(ctx, "CREATE SCHEMA "+quoted); err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = base.Exec(ctx, "DROP SCHEMA "+quoted+" CASCADE") }()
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
	up, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "migrations", "0031_workflow_usage_records.up.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, string(up)); err != nil {
		t.Fatal(err)
	}
	pgStore, err := NewUsageStore(ctx, t.TempDir(), pool)
	if err != nil {
		t.Fatal(err)
	}
	fileStore, err := NewUsageStore(ctx, t.TempDir(), nil)
	if err != nil {
		t.Fatal(err)
	}
	// 7 条同一时刻（含纳秒）、5 条不同时刻。
	records := []domain.UsageRecord{}
	for i := 0; i < 7; i++ {
		records = append(records, domain.UsageRecord{ID: fmt.Sprintf("ur_same%02d", i), Kind: "agent", UserID: 1, Status: "succeeded", CreatedAt: "2026-11-17T01:02:03.123456Z"})
	}
	for i := 0; i < 5; i++ {
		records = append(records, domain.UsageRecord{ID: fmt.Sprintf("ur_diff%02d", i), Kind: "agent", UserID: 1, Status: "succeeded", CreatedAt: fmt.Sprintf("2026-11-17T0%d:00:00Z", i)})
	}
	for _, r := range records {
		if err = pgStore.Save(ctx, r); err != nil {
			t.Fatal(err)
		}
		if err = fileStore.Save(ctx, r); err != nil {
			t.Fatal(err)
		}
	}
	walk := func(store *UsageStore) []string {
		ids := []string{}
		f := domain.UsageFilter{Page: 1, PageSize: 3}
		for range 10 {
			page, err := store.List(ctx, f)
			if err != nil {
				t.Fatal(err)
			}
			for _, r := range page.List {
				ids = append(ids, r.ID)
			}
			if len(page.List) < f.PageSize {
				return ids
			}
			last := page.List[len(page.List)-1]
			f.AfterCreatedAt, f.AfterID = last.CreatedAt, last.ID
		}
		t.Fatal("cursor paging did not finish")
		return nil
	}
	pgIDs, fileIDs := walk(pgStore), walk(fileStore)
	if len(pgIDs) != len(records) || fmt.Sprint(pgIDs) != fmt.Sprint(fileIDs) {
		t.Fatalf("PG %v\nfile %v", pgIDs, fileIDs)
	}
	seen := map[string]bool{}
	for _, id := range pgIDs {
		if seen[id] {
			t.Fatal("duplicate", id)
		}
		seen[id] = true
	}
}
