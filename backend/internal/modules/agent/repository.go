package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"path/filepath"
	"strconv"
)

type repository struct {
	root string
	pool *pgxpool.Pool
}

func (r *repository) read(ctx context.Context, uid int64) (userThreads, error) {
	var state userThreads
	var raw []byte
	var err error
	if r.pool != nil {
		err = r.pool.QueryRow(ctx, "SELECT data FROM agent_threads WHERE user_id=$1", uid).Scan(&raw)
	} else {
		raw, err = os.ReadFile(filepath.Join(r.root, strconv.FormatInt(uid, 10), "threads.json"))
	}
	if errors.Is(err, os.ErrNotExist) || errors.Is(err, pgx.ErrNoRows) {
		return userThreads{Threads: []ThreadDTO{}}, nil
	}
	if err != nil {
		return state, fmt.Errorf("read agent threads: %w", err)
	}
	err = json.Unmarshal(raw, &state)
	return state, err
}
func (r *repository) write(ctx context.Context, uid int64, state userThreads) error {
	raw, err := json.Marshal(state)
	if err != nil {
		return err
	}
	if r.pool != nil {
		_, err = r.pool.Exec(ctx, "INSERT INTO agent_threads(user_id,data) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET data=EXCLUDED.data,updated_at=now()", uid, raw)
		return err
	}
	return atomicWrite(filepath.Join(r.root, strconv.FormatInt(uid, 10), "threads.json"), raw)
}
func (r *repository) settings(ctx context.Context) (SettingsDTO, error) {
	var settings SettingsDTO
	var raw []byte
	var err error
	if r.pool != nil {
		err = r.pool.QueryRow(ctx, "SELECT data FROM agent_settings WHERE name='default'").Scan(&raw)
	} else {
		raw, err = os.ReadFile(filepath.Join(r.root, "settings.json"))
	}
	if errors.Is(err, os.ErrNotExist) || errors.Is(err, pgx.ErrNoRows) {
		return defaultSettings(), nil
	}
	if err != nil {
		return settings, err
	}
	err = json.Unmarshal(raw, &settings)
	return settings, err
}
func (r *repository) saveSettings(ctx context.Context, v SettingsDTO) error {
	raw, err := json.Marshal(v)
	if err != nil {
		return err
	}
	if r.pool != nil {
		tag, e := r.pool.Exec(ctx, "INSERT INTO agent_settings(name,data) VALUES('default',$1::jsonb) ON CONFLICT(name) DO UPDATE SET data=EXCLUDED.data,updated_at=now() WHERE (agent_settings.data->>'revision')::bigint=$2", raw, v.Revision-1)
		if e != nil {
			return e
		}
		if tag.RowsAffected() == 0 {
			return ErrConflict
		}
		return nil
	}
	old, err := r.settings(ctx)
	if err != nil {
		return err
	}
	if old.Revision != v.Revision-1 {
		return ErrConflict
	}
	return atomicWrite(filepath.Join(r.root, "settings.json"), raw)
}
func atomicWrite(path string, raw []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".agent-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if err = f.Chmod(0600); err == nil {
		_, err = f.Write(raw)
	}
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), path)
}
