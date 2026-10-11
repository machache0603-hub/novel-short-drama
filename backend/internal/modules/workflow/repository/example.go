package repository

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"path/filepath"
	"sync"
	"time"
)

type ExampleStore struct {
	mu       sync.Mutex
	cached   *domain.ExampleCanvas
	modified time.Time
	Path     string
	Pool     *pgxpool.Pool
}

func (s *ExampleStore) Load(ctx context.Context) (domain.ExampleCanvas, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out domain.ExampleCanvas
	var data []byte
	var err error
	if s.Pool != nil {
		var revision string
		var enabled bool
		err = s.Pool.QueryRow(ctx, "SELECT data->>'revision', (data->>'enabled')::boolean FROM workflow_example WHERE id=1").Scan(&revision, &enabled)
		if err == nil && s.cached != nil && s.cached.Revision == revision && s.cached.Enabled == enabled {
			return *s.cached, nil
		}
		if errors.Is(err, pgx.ErrNoRows) {
			legacy, readErr := os.ReadFile(s.Path)
			if errors.Is(readErr, os.ErrNotExist) {
				return out, nil
			}
			if readErr != nil {
				return out, readErr
			}
			if err := json.Unmarshal(legacy, &out); err != nil {
				return out, err
			}
			if _, err = s.Pool.Exec(ctx, "INSERT INTO workflow_example(id,data) VALUES(1,$1) ON CONFLICT(id) DO NOTHING", legacy); err != nil {
				return out, err
			}
		} else if err != nil {
			return out, err
		}
		err = s.Pool.QueryRow(ctx, "SELECT data FROM workflow_example WHERE id=1").Scan(&data)
	} else {
		info, statErr := os.Stat(s.Path)
		if statErr == nil && s.cached != nil && info.ModTime().Equal(s.modified) {
			return *s.cached, nil
		}
		data, err = os.ReadFile(s.Path)
		if statErr == nil {
			s.modified = info.ModTime()
		}
	}
	if errors.Is(err, pgx.ErrNoRows) || errors.Is(err, os.ErrNotExist) {
		return out, nil
	}
	if err != nil {
		return out, err
	}
	err = json.Unmarshal(data, &out)
	if err == nil {
		s.cached = &out
	}
	return out, err
}
func (s *ExampleStore) Save(ctx context.Context, value domain.ExampleCanvas) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cached = nil
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	if s.Pool != nil {
		_, err = s.Pool.Exec(ctx, "INSERT INTO workflow_example(id,data) VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data", data)
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(s.Path), ".example-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err != nil {
		f.Close()
		return err
	}
	if err = f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	return os.Rename(f.Name(), s.Path)
}
