package repository

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
)

func testUserConcurrencyStore(t *testing.T, s *UserConcurrencyStore) {
	t.Helper()
	ctx := context.Background()
	first, err := s.Save(ctx, 42, domain.UserConcurrencyOverride{Limit: 12})
	if err != nil || first.Revision != 1 {
		t.Fatal(first, err)
	}
	if _, err := s.Save(ctx, 43, domain.UserConcurrencyOverride{Limit: 2}); err != nil {
		t.Fatal(err)
	}
	var winners atomic.Int32
	var wg sync.WaitGroup
	for range 12 {
		wg.Go(func() {
			candidate := first
			candidate.Limit = 3
			store := s
			if s.Pool != nil {
				store = &UserConcurrencyStore{Pool: s.Pool, Path: s.Path}
			}
			_, err := store.Save(ctx, 42, candidate)
			if err == nil {
				winners.Add(1)
			} else if !errors.Is(err, domain.ErrConcurrencyConflict) {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if winners.Load() != 1 {
		t.Fatal("stale writes accepted", winners.Load())
	}
	loaded, err := (&UserConcurrencyStore{Path: s.Path, Pool: s.Pool}).Load(ctx)
	if err != nil || loaded[42].Limit != 3 || loaded[43].Limit != 2 {
		t.Fatal(loaded, err)
	}
	reset := loaded[42]
	reset.Limit = 0
	saved, err := s.Save(ctx, 42, reset)
	if err != nil || saved.Revision != 3 {
		t.Fatal(saved, err)
	}
	loaded, err = (&UserConcurrencyStore{Path: s.Path, Pool: s.Pool}).Load(ctx)
	if err != nil || loaded[42].Limit != 0 || loaded[42].Revision != 3 {
		t.Fatal("reset lost after restart", loaded, err)
	}
	if _, err := s.Save(ctx, 42, domain.UserConcurrencyOverride{Limit: 12}); !errors.Is(err, domain.ErrConcurrencyConflict) {
		t.Fatal("reset resurrected", err)
	}
}

func TestUserConcurrencyFile(t *testing.T) {
	testUserConcurrencyStore(t, &UserConcurrencyStore{Path: filepath.Join(t.TempDir(), "settings", "users.json")})
}

func TestUserConcurrencyCorruptFile(t *testing.T) {
	for _, data := range []string{"broken", "null", `{"1":{"limit":65,"revision":1}}`} {
		path := filepath.Join(t.TempDir(), "users.json")
		if err := os.WriteFile(path, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
		s := &UserConcurrencyStore{Path: path}
		if _, err := s.Load(context.Background()); err == nil {
			t.Fatal("accepted corrupt file")
		}
		if _, err := s.Save(context.Background(), 1, domain.UserConcurrencyOverride{Limit: 1}); err == nil {
			t.Fatal("overwrote corrupt file")
		}
		actual, _ := os.ReadFile(path)
		if string(actual) != data {
			t.Fatal("modified corrupt file")
		}
	}
}

func TestUserConcurrencyPG(t *testing.T) {
	pool := concurrencyTestPool(t)
	migration, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "migrations", "0035_workflow_user_concurrency.up.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(context.Background(), string(migration)); err != nil {
		t.Fatal(err)
	}
	testUserConcurrencyStore(t, &UserConcurrencyStore{Path: filepath.Join(t.TempDir(), "users.json"), Pool: pool})
}
