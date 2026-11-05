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

func TestConcurrencyFilePersistenceAndConflict(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings", "concurrency-settings.json")
	s := &ConcurrencyStore{Path: path}
	ctx := context.Background()
	if value, err := s.Load(ctx); value != nil || err != nil {
		t.Fatalf("未保存时应回落默认配置: %v %v", value, err)
	}
	first, err := s.Save(ctx, domain.ConcurrencySettingsDTO{PerUser: 8, PerProvider: 4})
	if err != nil || first.Revision != 1 {
		t.Fatalf("首次保存: %+v %v", first, err)
	}
	loaded, err := (&ConcurrencyStore{Path: path}).Load(ctx)
	if err != nil || loaded == nil || *loaded != first {
		t.Fatalf("重启读取: %+v %v", loaded, err)
	}
	var winners atomic.Int32
	var wg sync.WaitGroup
	for range 12 {
		wg.Go(func() {
			candidate := first
			candidate.PerUser = 2
			_, err := s.Save(ctx, candidate)
			if err == nil {
				winners.Add(1)
			} else if !errors.Is(err, domain.ErrConcurrencyConflict) {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if winners.Load() != 1 {
		t.Fatalf("同一版本应只允许一次保存，实际 %d", winners.Load())
	}
	current, err := s.Load(ctx)
	if err != nil || current.PerUser != 2 || current.Revision != 2 {
		t.Fatalf("旧页面覆盖了最新版本: %+v %v", current, err)
	}
	ctx, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := s.Save(ctx, *current); !errors.Is(err, context.Canceled) {
		t.Fatalf("取消的保存仍执行: %v", err)
	}
	files, err := filepath.Glob(filepath.Join(filepath.Dir(path), ".concurrency-*"))
	if err != nil || len(files) != 0 {
		t.Fatalf("临时文件未清理: %v %v", files, err)
	}
}

func TestConcurrencyCorruptFileIsNotOverwritten(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	if err := os.WriteFile(path, []byte("broken"), 0600); err != nil {
		t.Fatal(err)
	}
	s := &ConcurrencyStore{Path: path}
	if _, err := s.Load(context.Background()); err == nil {
		t.Fatal("未报告损坏配置")
	}
	if _, err := s.Save(context.Background(), domain.ConcurrencySettingsDTO{PerUser: 1, PerProvider: 1}); err == nil {
		t.Fatal("不应静默覆盖损坏配置")
	}
	data, err := os.ReadFile(path)
	if err != nil || string(data) != "broken" {
		t.Fatal("修改了原文件", err)
	}
}
