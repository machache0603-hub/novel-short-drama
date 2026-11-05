package repository

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type ConcurrencyStore struct {
	mu   sync.Mutex
	Path string
	Pool *pgxpool.Pool
}

func (s *ConcurrencyStore) readFile() (*domain.ConcurrencySettingsDTO, error) {
	data, err := os.ReadFile(s.Path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read concurrency settings file: %w", err)
	}
	var value domain.ConcurrencySettingsDTO
	if err := json.Unmarshal(data, &value); err != nil {
		return nil, fmt.Errorf("decode concurrency settings file: %w", err)
	}
	return &value, nil
}

func (s *ConcurrencyStore) Load(ctx context.Context) (*domain.ConcurrencySettingsDTO, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if s.Pool == nil {
		return s.readFile()
	}
	var value domain.ConcurrencySettingsDTO
	query := "SELECT per_user, per_provider, revision FROM workflow_concurrency_settings WHERE singleton=TRUE"
	err := s.Pool.QueryRow(ctx, query).Scan(&value.PerUser, &value.PerProvider, &value.Revision)
	if errors.Is(err, pgx.ErrNoRows) {
		// 切换到数据库时只导入一次本地设置，不覆盖数据库中的后续修改。
		legacy, readErr := s.readFile()
		if readErr != nil || legacy == nil {
			return legacy, readErr
		}
		_, err = s.Pool.Exec(ctx, `INSERT INTO workflow_concurrency_settings(per_user,per_provider,revision) VALUES($1,$2,$3) ON CONFLICT(singleton) DO NOTHING`, legacy.PerUser, legacy.PerProvider, legacy.Revision)
		if err == nil {
			err = s.Pool.QueryRow(ctx, query).Scan(&value.PerUser, &value.PerProvider, &value.Revision)
		}
	}
	if err != nil {
		return nil, fmt.Errorf("load concurrency settings: %w", err)
	}
	return &value, nil
}

// Save 使用版本号防止旧页面覆盖新设置；只有持久化成功才返回新版本。
func (s *ConcurrencyStore) Save(ctx context.Context, value domain.ConcurrencySettingsDTO) (domain.ConcurrencySettingsDTO, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.Pool != nil {
		var saved domain.ConcurrencySettingsDTO
		var err error
		if value.Revision == 0 {
			err = s.Pool.QueryRow(ctx, `INSERT INTO workflow_concurrency_settings(per_user,per_provider,revision) VALUES($1,$2,1) ON CONFLICT(singleton) DO NOTHING RETURNING per_user,per_provider,revision`, value.PerUser, value.PerProvider).Scan(&saved.PerUser, &saved.PerProvider, &saved.Revision)
		} else {
			err = s.Pool.QueryRow(ctx, `UPDATE workflow_concurrency_settings SET per_user=$1,per_provider=$2,revision=revision+1,updated_at=now() WHERE singleton=TRUE AND revision=$3 RETURNING per_user,per_provider,revision`, value.PerUser, value.PerProvider, value.Revision).Scan(&saved.PerUser, &saved.PerProvider, &saved.Revision)
		}
		if errors.Is(err, pgx.ErrNoRows) {
			return saved, domain.ErrConcurrencyConflict
		}
		if err != nil {
			return saved, fmt.Errorf("save concurrency settings: %w", err)
		}
		return saved, nil
	}
	if err := ctx.Err(); err != nil {
		return domain.ConcurrencySettingsDTO{}, err
	}
	current, err := s.readFile()
	if err != nil {
		return domain.ConcurrencySettingsDTO{}, fmt.Errorf("read concurrency settings: %w", err)
	}
	var revision int64
	if current != nil {
		revision = current.Revision
	}
	if value.Revision != revision {
		return domain.ConcurrencySettingsDTO{}, domain.ErrConcurrencyConflict
	}
	value.Revision++
	data, err := json.Marshal(value)
	if err != nil {
		return domain.ConcurrencySettingsDTO{}, fmt.Errorf("encode concurrency settings: %w", err)
	}
	if err = os.MkdirAll(filepath.Dir(s.Path), 0700); err != nil {
		return domain.ConcurrencySettingsDTO{}, fmt.Errorf("create concurrency settings directory: %w", err)
	}
	f, err := os.CreateTemp(filepath.Dir(s.Path), ".concurrency-*")
	if err != nil {
		return domain.ConcurrencySettingsDTO{}, fmt.Errorf("create temporary concurrency settings file: %w", err)
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(f.Name(), s.Path)
	}
	if err != nil {
		return domain.ConcurrencySettingsDTO{}, fmt.Errorf("write concurrency settings: %w", err)
	}
	return value, nil
}
