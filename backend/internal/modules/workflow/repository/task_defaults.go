package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"sync"

	"backend/internal/modules/workflow/domain"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type TaskDefaultsStore struct {
	mu   sync.Mutex
	root string
	pool *pgxpool.Pool
}

func NewTaskDefaultsStore(root string, pool *pgxpool.Pool) *TaskDefaultsStore {
	return &TaskDefaultsStore{root: root, pool: pool}
}

func emptyTaskDefaults() domain.TaskDefaultsDTO {
	return domain.TaskDefaultsDTO{Items: map[string]domain.TaskDefaultDTO{}}
}

func (s *TaskDefaultsStore) file(owner int64) string {
	return filepath.Join(s.root, strconv.FormatInt(owner, 10)+".json")
}

func (s *TaskDefaultsStore) loadFile(owner int64) (domain.TaskDefaultsDTO, error) {
	result := emptyTaskDefaults()
	data, err := os.ReadFile(s.file(owner))
	if errors.Is(err, os.ErrNotExist) {
		return result, nil
	}
	if err != nil {
		return result, err
	}
	if err = json.Unmarshal(data, &result); err != nil {
		return result, err
	}
	if result.Revision < 1 || result.Items == nil {
		return result, fmt.Errorf("invalid task defaults archive")
	}
	return result, nil
}

func (s *TaskDefaultsStore) Get(ctx context.Context, owner int64) (domain.TaskDefaultsDTO, error) {
	result := emptyTaskDefaults()
	if owner <= 0 {
		return result, domain.ErrUnauthorized
	}
	if s.pool != nil {
		var data []byte
		err := s.pool.QueryRow(ctx, `SELECT revision, items FROM workflow_task_defaults WHERE user_id=$1`, owner).Scan(&result.Revision, &data)
		if errors.Is(err, pgx.ErrNoRows) {
			return result, nil
		}
		if err != nil {
			return result, err
		}
		err = json.Unmarshal(data, &result.Items)
		return result, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.loadFile(owner)
}

func (s *TaskDefaultsStore) Save(ctx context.Context, owner int64, next domain.TaskDefaultsDTO) (domain.TaskDefaultsDTO, error) {
	if owner <= 0 {
		return domain.TaskDefaultsDTO{}, domain.ErrUnauthorized
	}
	if next.Revision < 0 || next.Revision >= 9007199254740991 || next.Items == nil {
		return domain.TaskDefaultsDTO{}, domain.ErrInvalidTaskDefaults
	}
	if s.pool != nil {
		data, err := json.Marshal(next.Items)
		if err != nil {
			return domain.TaskDefaultsDTO{}, err
		}
		var revision int64
		if next.Revision == 0 {
			err = s.pool.QueryRow(ctx, `INSERT INTO workflow_task_defaults(user_id, revision, items) VALUES($1, 1, $2) ON CONFLICT(user_id) DO NOTHING RETURNING revision`, owner, data).Scan(&revision)
		} else {
			err = s.pool.QueryRow(ctx, `UPDATE workflow_task_defaults SET revision=revision+1, items=$3, updated_at=now() WHERE user_id=$1 AND revision=$2 RETURNING revision`, owner, next.Revision, data).Scan(&revision)
		}
		if errors.Is(err, pgx.ErrNoRows) {
			return domain.TaskDefaultsDTO{}, domain.ErrTaskDefaultsConflict
		}
		if err != nil {
			return domain.TaskDefaultsDTO{}, err
		}
		next.Revision = revision
		return next, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	current, err := s.loadFile(owner)
	if err != nil {
		return domain.TaskDefaultsDTO{}, err
	}
	if next.Revision != current.Revision {
		return domain.TaskDefaultsDTO{}, domain.ErrTaskDefaultsConflict
	}
	next.Revision++
	data, err := json.Marshal(next)
	if err != nil {
		return domain.TaskDefaultsDTO{}, err
	}
	if err = os.MkdirAll(s.root, 0o700); err != nil {
		return domain.TaskDefaultsDTO{}, err
	}
	f, err := os.CreateTemp(s.root, ".defaults-*")
	if err != nil {
		return domain.TaskDefaultsDTO{}, err
	}
	defer os.Remove(f.Name())
	if err = f.Chmod(0o600); err == nil {
		_, err = f.Write(data)
	}
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(f.Name(), s.file(owner))
	}
	if err != nil {
		return domain.TaskDefaultsDTO{}, err
	}
	return next, nil
}
