package repository

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
)

func exerciseUsageStore(t *testing.T, s *UsageStore) {
	t.Helper()
	ctx := context.Background()
	var wg sync.WaitGroup
	for i := 0; i < 35; i++ {
		wg.Go(func() {
			r := domain.UsageRecord{ID: fmt.Sprintf("ur_%03d", i), UserID: int64(i%3 + 1), UserName: "测试用户", Kind: "video", Model: "seedance", Status: "failed", CreatedAt: fmt.Sprintf("2026-10-13T01:00:%02dZ", i), Error: "HTTP 503 No available channel", Events: []domain.UsageEvent{{Time: "2026-10-13T01:00:00Z", Message: "执行失败"}}}
			if i == 0 {
				r.Status = "running"
			}
			if err := s.Save(ctx, r); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	page, err := s.List(ctx, domain.UsageFilter{Query: "HTTP 503", Kind: "video", Status: "failed", Page: 2, PageSize: 10})
	if err != nil || page.Total != 34 || len(page.List) != 10 || page.List[0].ID != "ur_024" || len(page.List[0].Events) != 0 {
		t.Fatalf("pagination: %+v %v", page, err)
	}
	page, err = s.List(ctx, domain.UsageFilter{UserID: 2, From: "2026-10-13T01:00:10Z", To: "2026-10-13T01:00:20Z"})
	if err != nil || page.Total != 4 {
		t.Fatal(page, err)
	}
	full, err := s.Get(ctx, "ur_034")
	if err != nil || len(full.Events) != 1 {
		t.Fatal(full, err)
	}
	for _, id := range []string{"../ur_034", "ur_missing", "ur_/../secret"} {
		if _, err = s.Get(ctx, id); !errors.Is(err, ErrUsageNotFound) {
			t.Fatal(id, err)
		}
	}
	page, err = s.List(ctx, domain.UsageFilter{Query: "%_"})
	if err != nil || page.Total != 0 {
		t.Fatal("search must be literal", page, err)
	}
}

func TestUsageFilePersistenceAndRecovery(t *testing.T) {
	dir := t.TempDir()
	ctx := context.Background()
	s, err := NewUsageStore(ctx, dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	exerciseUsageStore(t, s)
	reloaded, err := NewUsageStore(ctx, dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	r, err := reloaded.Get(ctx, "ur_000")
	if err != nil || r.Status != "interrupted" || len(r.Events) != 2 {
		t.Fatal(r, err)
	}
	page, err := reloaded.List(ctx, domain.UsageFilter{})
	if err != nil || page.Total != 35 {
		t.Fatal(page, err)
	}
	if err = os.WriteFile(filepath.Join(dir, "ur_corrupt.json"), []byte("broken"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = NewUsageStore(ctx, dir, nil); err == nil {
		t.Fatal("corrupt record silently discarded")
	}
}

func TestUsagePostgresPersistence(t *testing.T) {
	pool := concurrencyTestPool(t)
	ctx := context.Background()
	migration, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "migrations", "0031_workflow_usage_records.up.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, string(migration)); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	s, err := NewUsageStore(ctx, dir, pool)
	if err != nil {
		t.Fatal(err)
	}
	exerciseUsageStore(t, s)
	r, err := s.Get(ctx, "ur_034")
	if err != nil {
		t.Fatal(err)
	}
	r.Model = "updated"
	r.Kind = "assist"
	if err = s.Save(ctx, r); err != nil {
		t.Fatal(err)
	}
	reloaded, err := NewUsageStore(ctx, dir, pool)
	if err != nil {
		t.Fatal(err)
	}
	r, err = reloaded.Get(ctx, "ur_000")
	if err != nil || r.Status != "interrupted" {
		t.Fatal(r, err)
	}
	page, err := reloaded.List(ctx, domain.UsageFilter{Kind: "assist"})
	if err != nil || page.Total != 1 || page.List[0].Model != "updated" {
		t.Fatal(page, err)
	}
	fileStore, err := NewUsageStore(ctx, dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	old := domain.UsageRecord{ID: "ur_imported", UserID: 9, Kind: "text", Status: "succeeded", CreatedAt: "2026-10-12T00:00:00Z", Title: "file history"}
	if err = fileStore.Save(ctx, old); err != nil {
		t.Fatal(err)
	}
	if _, err = NewUsageStore(ctx, dir, pool); err != nil {
		t.Fatal(err)
	}
	old.Title = "database copy"
	if err = reloaded.Save(ctx, old); err != nil {
		t.Fatal(err)
	}
	if _, err = NewUsageStore(ctx, dir, pool); err != nil {
		t.Fatal(err)
	}
	old, err = reloaded.Get(ctx, old.ID)
	if err != nil || old.Title != "database copy" {
		t.Fatal("file import overwrote database", old, err)
	}
}
