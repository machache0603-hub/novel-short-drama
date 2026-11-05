package repository

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"sync"
)

type UserConcurrencyStore struct {
	mu   sync.Mutex
	Path string
	Pool *pgxpool.Pool
}

func (s *UserConcurrencyStore) readFile() (map[int64]domain.UserConcurrencyOverride, error) {
	values := map[int64]domain.UserConcurrencyOverride{}
	data, err := os.ReadFile(s.Path)
	if errors.Is(err, os.ErrNotExist) {
		return values, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read user concurrency: %w", err)
	}
	if err := json.Unmarshal(data, &values); err != nil {
		return nil, fmt.Errorf("decode user concurrency: %w", err)
	}
	if values == nil {
		return nil, fmt.Errorf("invalid user concurrency document")
	}
	for id, value := range values {
		if id <= 0 || value.Revision <= 0 || value.Validate() != nil {
			return nil, domain.ErrInvalidConcurrency
		}
	}
	return values, nil
}

func (s *UserConcurrencyStore) loadPG(ctx context.Context) (map[int64]domain.UserConcurrencyOverride, error) {
	rows, err := s.Pool.Query(ctx, `SELECT user_id, concurrency_limit, revision FROM workflow_user_concurrency`)
	if err != nil {
		return nil, fmt.Errorf("load user concurrency: %w", err)
	}
	defer rows.Close()
	values := map[int64]domain.UserConcurrencyOverride{}
	for rows.Next() {
		var id int64
		var value domain.UserConcurrencyOverride
		if err := rows.Scan(&id, &value.Limit, &value.Revision); err != nil {
			return nil, err
		}
		values[id] = value
	}
	return values, rows.Err()
}

func (s *UserConcurrencyStore) Load(ctx context.Context) (map[int64]domain.UserConcurrencyOverride, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if s.Pool == nil {
		return s.readFile()
	}
	values, err := s.loadPG(ctx)
	if err != nil || len(values) != 0 {
		return values, err
	}
	legacy, err := s.readFile()
	if err != nil || len(legacy) == 0 {
		return values, err
	}
	// 切换数据库时一次性批量导入；包括恢复默认的版本标记，防止旧配置复活。
	data, err := json.Marshal(legacy)
	if err != nil {
		return nil, err
	}
	_, err = s.Pool.Exec(ctx, `INSERT INTO workflow_user_concurrency(user_id,concurrency_limit,revision)
 SELECT key::bigint,(value->>'limit')::integer,(value->>'revision')::bigint FROM jsonb_each($1::jsonb)
 ON CONFLICT(user_id) DO NOTHING`, string(data))
	if err != nil {
		return nil, fmt.Errorf("import user concurrency: %w", err)
	}
	return s.loadPG(ctx)
}

func (s *UserConcurrencyStore) Save(ctx context.Context, id int64, value domain.UserConcurrencyOverride) (domain.UserConcurrencyOverride, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if id <= 0 || value.Validate() != nil {
		return value, domain.ErrInvalidConcurrency
	}
	if err := ctx.Err(); err != nil {
		return value, err
	}
	if s.Pool != nil {
		var saved domain.UserConcurrencyOverride
		var err error
		if value.Revision == 0 {
			err = s.Pool.QueryRow(ctx, `INSERT INTO workflow_user_concurrency(user_id,concurrency_limit,revision) VALUES($1,$2,1) ON CONFLICT(user_id) DO NOTHING RETURNING concurrency_limit,revision`, id, value.Limit).Scan(&saved.Limit, &saved.Revision)
		} else {
			err = s.Pool.QueryRow(ctx, `UPDATE workflow_user_concurrency SET concurrency_limit=$2, revision=revision+1, updated_at=now() WHERE user_id=$1 AND revision=$3 RETURNING concurrency_limit,revision`, id, value.Limit, value.Revision).Scan(&saved.Limit, &saved.Revision)
		}
		if errors.Is(err, pgx.ErrNoRows) {
			return saved, domain.ErrConcurrencyConflict
		}
		if err != nil {
			return saved, fmt.Errorf("save user concurrency: %w", err)
		}
		return saved, nil
	}
	values, err := s.readFile()
	if err != nil {
		return value, err
	}
	if values[id].Revision != value.Revision {
		return value, domain.ErrConcurrencyConflict
	}
	value.Revision++
	values[id] = value
	if err := writeJSONAtomic(s.Path, values); err != nil {
		return value, fmt.Errorf("save user concurrency: %w", err)
	}
	return value, nil
}
