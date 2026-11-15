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
	"path/filepath"
	"strconv"
	"strings"
)

// Updates are serialized by the application's browser-video mutex. Production
// runs one application instance, just like the workflow execution registry.
type BrowserVideoStore struct {
	status connectorStatusCache
	root   string
	pool   *pgxpool.Pool
}

func NewBrowserVideoStore(root string, pool *pgxpool.Pool) *BrowserVideoStore {
	return &BrowserVideoStore{root: root, pool: pool}
}

// List is for startup recovery and administrator auditing only. Worker routes
// must continue to authenticate and Load a single owner.
func (s *BrowserVideoStore) List(ctx context.Context) (map[int64]domain.BrowserVideoState, error) {
	out := map[int64]domain.BrowserVideoState{}
	shared, err := s.Load(ctx, 0)
	if err != nil {
		return nil, fmt.Errorf("读取网站账号池: %w", err)
	}
	out[0] = shared
	if s.pool != nil {
		rows, err := s.pool.Query(ctx, "SELECT user_id,payload FROM workflow_browser_video")
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var owner int64
			var data []byte
			var state domain.BrowserVideoState
			if err := rows.Scan(&owner, &data); err != nil {
				return nil, err
			}
			if err := json.Unmarshal(data, &state); err != nil {
				return nil, err
			}
			out[owner] = state
		}
		return out, rows.Err()
	}
	entries, err := os.ReadDir(s.root)
	if errors.Is(err, os.ErrNotExist) {
		return out, nil
	}
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		owner, err := strconv.ParseInt(strings.TrimSuffix(entry.Name(), ".json"), 10, 64)
		if err != nil || owner <= 0 {
			continue
		}
		state, err := s.Load(ctx, owner)
		if err != nil {
			return nil, err
		}
		out[owner] = state
	}
	return out, nil
}

func (s *BrowserVideoStore) Load(ctx context.Context, owner int64) (domain.BrowserVideoState, error) {
	var data []byte
	var err error
	if s.pool != nil {
		if owner == 0 {
			err = s.pool.QueryRow(ctx, "SELECT payload FROM workflow_browser_pools WHERE singleton=TRUE").Scan(&data)
		} else {
			err = s.pool.QueryRow(ctx, "SELECT payload FROM workflow_browser_video WHERE user_id=$1", owner).Scan(&data)
		}
	} else {
		data, err = os.ReadFile(filepath.Join(s.root, fmt.Sprintf("%d.json", owner)))
	}
	if errors.Is(err, os.ErrNotExist) || errors.Is(err, pgx.ErrNoRows) {
		return domain.BrowserVideoState{}, nil
	}
	if err != nil {
		return domain.BrowserVideoState{}, err
	}
	var state domain.BrowserVideoState
	err = json.Unmarshal(data, &state)
	return state, err
}

func (s *BrowserVideoStore) Save(ctx context.Context, owner int64, state domain.BrowserVideoState) (saveErr error) {
	defer func() {
		if saveErr == nil {
			s.refreshStatus(owner, state)
		}
	}()
	data, err := json.Marshal(state)
	if err != nil {
		return err
	}
	if s.pool != nil {
		if owner == 0 {
			_, err = s.pool.Exec(ctx, "INSERT INTO workflow_browser_pools(singleton,payload) VALUES(TRUE,$1) ON CONFLICT(singleton) DO UPDATE SET payload=EXCLUDED.payload,updated_at=now()", data)
		} else {
			_, err = s.pool.Exec(ctx, "INSERT INTO workflow_browser_video(user_id,payload) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET payload=EXCLUDED.payload", owner, data)
		}
		return err
	}
	if err = os.MkdirAll(s.root, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(s.root, ".browser-video-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), filepath.Join(s.root, fmt.Sprintf("%d.json", owner)))
}
