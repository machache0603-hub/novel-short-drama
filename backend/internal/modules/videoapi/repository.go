package videoapi

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type state struct {
	Aliases map[string]Alias      `json:"aliases"`
	Keys    map[string]keyRecord  `json:"keys"`
	Tasks   map[string]taskRecord `json:"tasks"`
}

func emptyState() state {
	return state{Aliases: map[string]Alias{}, Keys: map[string]keyRecord{}, Tasks: map[string]taskRecord{}}
}
func decodeState(data []byte) (state, error) {
	s := emptyState()
	if err := json.Unmarshal(data, &s); err != nil {
		return s, err
	}
	if s.Aliases == nil || s.Keys == nil || s.Tasks == nil {
		return s, fmt.Errorf("invalid video API storage")
	}
	return s, nil
}

// All mutations, including the idempotency decision, hold one transaction lock.
// The advisory lock deliberately permits only one application dispatcher per DB.
type repository struct {
	mu       sync.Mutex
	path     string
	pool     *pgxpool.Pool
	lock     *pgxpool.Conn
	fileLock *os.File
}

func newRepository(dir string, pool *pgxpool.Pool) (*repository, error) {
	r := &repository{pool: pool}
	if pool != nil {
		ctx := context.Background()
		conn, err := pool.Acquire(ctx)
		if err != nil {
			return nil, err
		}
		var held bool
		if err := conn.QueryRow(ctx, "SELECT pg_try_advisory_lock(687402001)").Scan(&held); err != nil || !held {
			conn.Release()
			return nil, fmt.Errorf("video API dispatcher already active or lock unavailable")
		}
		r.lock = conn
		_, err = conn.Exec(ctx, `INSERT INTO video_api_state (id, data) VALUES (1, '{"aliases":{},"keys":{},"tasks":{}}') ON CONFLICT (id) DO NOTHING`)
		if err != nil {
			r.close()
			return nil, err
		}
		return r, nil
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	lock, err := os.OpenFile(filepath.Join(dir, ".video-api.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err := lockStateFile(lock); err != nil {
		lock.Close()
		return nil, fmt.Errorf("video API dispatcher already active or storage lock unavailable")
	}
	r.fileLock = lock
	r.path = filepath.Join(dir, "video-api.json")
	if _, err := os.Stat(r.path); os.IsNotExist(err) {
		if err := r.save(emptyState()); err != nil {
			r.close()
			return nil, err
		}
	}
	return r, nil
}
func (r *repository) close() {
	if r.fileLock != nil {
		_ = unlockStateFile(r.fileLock)
		_ = r.fileLock.Close()
		r.fileLock = nil
	}
	if r.lock != nil {
		_, _ = r.lock.Exec(context.Background(), "SELECT pg_advisory_unlock(687402001)")
		r.lock.Release()
		r.lock = nil
	}
}
func (r *repository) access(ctx context.Context, write bool, fn func(*state) error) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.pool != nil {
		tx, err := r.lock.BeginTx(ctx, pgx.TxOptions{})
		if err != nil {
			return err
		}
		defer tx.Rollback(ctx)
		var data []byte
		query := `SELECT data FROM video_api_state WHERE id=1`
		if write {
			query += " FOR UPDATE"
		}
		if err := tx.QueryRow(ctx, query).Scan(&data); err != nil {
			return err
		}
		s, err := decodeState(data)
		if err != nil {
			return err
		}
		if err := fn(&s); err != nil {
			return err
		}
		if write {
			data, err := json.Marshal(s)
			if err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `UPDATE video_api_state SET data=$1, updated_at=now() WHERE id=1`, data); err != nil {
				return err
			}
		}
		return tx.Commit(ctx)
	}
	data, err := os.ReadFile(r.path)
	if err != nil {
		return err
	}
	s, err := decodeState(data)
	if err != nil {
		return err
	}
	if err := fn(&s); err != nil {
		return err
	}
	if write {
		return r.save(s)
	}
	return nil
}
func (r *repository) save(s state) error {
	data, err := json.Marshal(s)
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(r.path), ".video-api-*")
	if err != nil {
		return err
	}
	name := f.Name()
	defer os.Remove(name)
	if err := f.Chmod(0600); err != nil {
		f.Close()
		return err
	}
	if _, err := f.Write(data); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(name, r.path)
}
