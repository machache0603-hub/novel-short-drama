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
)

// Updates are serialized by the application's browser-video mutex. Production
// runs one application instance, just like the workflow execution registry.
type BrowserVideoStore struct {
	root string
	pool *pgxpool.Pool
}

func NewBrowserVideoStore(root string, pool *pgxpool.Pool) *BrowserVideoStore {
	return &BrowserVideoStore{root: root, pool: pool}
}

func (s *BrowserVideoStore) Load(ctx context.Context, owner int64) (domain.BrowserVideoState, error) {
	var data []byte
	var err error
	if s.pool != nil {
		err = s.pool.QueryRow(ctx, "SELECT payload FROM workflow_browser_video WHERE user_id=$1", owner).Scan(&data)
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

func (s *BrowserVideoStore) Save(ctx context.Context, owner int64, state domain.BrowserVideoState) error {
	data, err := json.Marshal(state)
	if err != nil {
		return err
	}
	if s.pool != nil {
		_, err = s.pool.Exec(ctx, "INSERT INTO workflow_browser_video(user_id,payload) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET payload=EXCLUDED.payload", owner, data)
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
