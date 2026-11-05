package repository

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func concurrencyTestPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("PostgreSQL 并发设置测试需要 TEST_DATABASE_URL")
	}
	ctx := context.Background()
	base, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(base.Close)
	schema := fmt.Sprintf("concurrency_test_%d", time.Now().UnixNano())
	quoted := pgx.Identifier{schema}.Sanitize()
	if _, err := base.Exec(ctx, "CREATE SCHEMA "+quoted); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = base.Exec(ctx, "DROP SCHEMA "+quoted+" CASCADE") })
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
	migration, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "migrations", "0030_workflow_concurrency_settings.up.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, string(migration)); err != nil {
		t.Fatal(err)
	}
	return pool
}

func TestConcurrencyPGCompetingSaves(t *testing.T) {
	pool := concurrencyTestPool(t)
	s := &ConcurrencyStore{Pool: pool, Path: filepath.Join(t.TempDir(), "missing.json")}
	ctx := context.Background()
	if value, err := s.Load(ctx); err != nil || value != nil {
		t.Fatal(value, err)
	}
	for revision := int64(0); revision < 2; revision++ {
		var winners atomic.Int32
		var wg sync.WaitGroup
		for range 12 {
			wg.Go(func() {
				// 独立存储实例，确认使用数据库版本检查而非同实例的互斥锁。
				other := &ConcurrencyStore{Pool: pool}
				_, err := other.Save(ctx, domain.ConcurrencySettingsDTO{PerUser: 3, PerProvider: 2, Revision: revision})
				if err == nil {
					winners.Add(1)
				} else if !errors.Is(err, domain.ErrConcurrencyConflict) {
					t.Error(err)
				}
			})
		}
		wg.Wait()
		if winners.Load() != 1 {
			t.Fatalf("版本 %d 有 %d 次成功保存", revision, winners.Load())
		}
	}
	value, err := s.Load(ctx)
	if err != nil || value == nil || *value != (domain.ConcurrencySettingsDTO{PerUser: 3, PerProvider: 2, Revision: 2}) {
		t.Fatal(value, err)
	}
}

func TestConcurrencyPGImportsFileOnce(t *testing.T) {
	pool := concurrencyTestPool(t)
	path := filepath.Join(t.TempDir(), "settings.json")
	file := &ConcurrencyStore{Path: path}
	ctx := context.Background()
	initial, err := file.Save(ctx, domain.ConcurrencySettingsDTO{PerUser: 5, PerProvider: 3})
	if err != nil {
		t.Fatal(err)
	}
	s := &ConcurrencyStore{Pool: pool, Path: path}
	loaded, err := s.Load(ctx)
	if err != nil || loaded == nil || *loaded != initial {
		t.Fatal("未导入文件", loaded, err)
	}
	loaded.PerUser = 9
	saved, err := s.Save(ctx, *loaded)
	if err != nil {
		t.Fatal(err)
	}
	loaded, err = (&ConcurrencyStore{Pool: pool, Path: path}).Load(ctx)
	if err != nil || loaded == nil || *loaded != saved {
		t.Fatal("旧文件覆盖了数据库设置", loaded, err)
	}
}
