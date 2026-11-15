package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"backend/internal/modules/workflow/domain"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// CanvasVideoStore uses its own table/directory and the application canvas mutex.
// Like existing workflow execution this is a single-backend-instance registry.
type CanvasVideoStore struct {
	knownOwners sync.Map
	versions    sync.Map
	status      connectorStatusCache
	root        string
	pool        *pgxpool.Pool
}

// OwnerExists 只探测账号是否存在；已知账号不再进行 I/O。不读取任务正文。
func (s *CanvasVideoStore) OwnerExists(ctx context.Context, owner int64) (bool, error) {
	if _, ok := s.knownOwners.Load(owner); ok {
		return true, nil
	}
	if s.pool != nil {
		var exists bool
		err := s.pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM workflow_canvas_video WHERE user_id=$1)", owner).Scan(&exists)
		if err == nil && exists {
			s.knownOwners.Store(owner, true)
		}
		return exists, err
	}
	info, err := os.Stat(filepath.Join(s.root, fmt.Sprintf("%d.json", owner)))
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	exists := info.Mode().IsRegular()
	if exists {
		s.knownOwners.Store(owner, true)
	}
	return exists, nil
}

// Version 仅作本次请求的乐观复核，不持久化，不替代外层任务互斥锁。
func (s *CanvasVideoStore) Version(owner int64) uint64 {
	value, ok := s.versions.Load(owner)
	if !ok {
		return 0
	}
	return value.(*atomic.Uint64).Load()
}

func NewCanvasVideoStore(root string, pool *pgxpool.Pool) *CanvasVideoStore {
	return &CanvasVideoStore{root: root, pool: pool}
}

func (s *CanvasVideoStore) List(ctx context.Context) (map[int64]domain.CanvasVideoState, error) {
	out := map[int64]domain.CanvasVideoState{}
	if s.pool != nil {
		rows, err := s.pool.Query(ctx, "SELECT user_id,payload FROM workflow_canvas_video")
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var owner int64
			var data []byte
			var state domain.CanvasVideoState
			if err = rows.Scan(&owner, &data); err != nil {
				return nil, err
			}
			if err = json.Unmarshal(data, &state); err != nil {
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
func (s *CanvasVideoStore) Load(ctx context.Context, owner int64) (domain.CanvasVideoState, error) {
	started := time.Now()
	var state domain.CanvasVideoState
	var data []byte
	defer func() { domain.RecordCanvasStateTiming(ctx, false, started, len(data), len(state.Jobs)) }()
	var err error
	if s.pool != nil {
		err = s.pool.QueryRow(ctx, "SELECT payload FROM workflow_canvas_video WHERE user_id=$1", owner).Scan(&data)
	} else {
		data, err = os.ReadFile(filepath.Join(s.root, fmt.Sprintf("%d.json", owner)))
	}
	if errors.Is(err, os.ErrNotExist) || errors.Is(err, pgx.ErrNoRows) {
		return domain.CanvasVideoState{}, nil
	}
	if err != nil {
		return domain.CanvasVideoState{}, err
	}
	err = json.Unmarshal(data, &state)
	if err == nil {
		s.knownOwners.Store(owner, true)
	}
	return state, err
}
func (s *CanvasVideoStore) Save(ctx context.Context, owner int64, state domain.CanvasVideoState) (saveErr error) {
	started, size := time.Now(), 0
	defer func() { domain.RecordCanvasStateTiming(ctx, true, started, size, len(state.Jobs)) }()
	defer func() {
		if saveErr == nil {
			s.knownOwners.Store(owner, true)
			value, _ := s.versions.LoadOrStore(owner, &atomic.Uint64{})
			value.(*atomic.Uint64).Add(1)
			s.refreshStatus(owner, state)
		}
	}()
	data, err := json.Marshal(state)
	size = len(data)
	if err != nil {
		return err
	}
	if s.pool != nil {
		_, err = s.pool.Exec(ctx, "INSERT INTO workflow_canvas_video(user_id,payload) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET payload=EXCLUDED.payload", owner, data)
		return err
	}
	if err = os.MkdirAll(s.root, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(s.root, ".canvas-video-*")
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
