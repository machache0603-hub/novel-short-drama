package billing

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"backend/internal/pkg/rating"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type repository struct {
	root string
	pool *pgxpool.Pool
	mu   sync.Mutex
}

func (r *repository) path(key string) string {
	return filepath.Join(r.root, rating.Fingerprint(key)+".json")
}
func (r *repository) loadMany(ctx context.Context, keys []string) ([]document, error) {
	if len(keys) == 0 {
		return []document{}, nil
	}
	if len(keys) > 200 {
		return nil, ErrInvalid
	}
	if r.pool == nil {
		out := []document{}
		for _, key := range keys {
			d, e := r.load(ctx, key)
			if e != nil {
				return nil, e
			}
			if d.Revision > 0 {
				out = append(out, d)
			}
		}
		return out, nil
	}
	rows, e := r.pool.Query(ctx, "SELECT document_key,revision,data FROM billing_documents WHERE document_key=ANY($1) ORDER BY document_key", keys)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	out := []document{}
	for rows.Next() {
		var d document
		if e = rows.Scan(&d.Key, &d.Revision, &d.Data); e != nil {
			return nil, e
		}
		out = append(out, d)
	}
	return out, rows.Err()
}
func (r *repository) load(ctx context.Context, key string) (document, error) {
	if err := ctx.Err(); err != nil {
		return document{}, err
	}
	var d document
	var raw []byte
	var err error
	if r.pool != nil {
		d.Key = key
		err = r.pool.QueryRow(ctx, "SELECT revision,data FROM billing_documents WHERE document_key=$1", key).Scan(&d.Revision, &d.Data)
	} else {
		raw, err = os.ReadFile(r.path(key))
		if err == nil {
			err = json.Unmarshal(raw, &d)
		}
	}
	if errors.Is(err, os.ErrNotExist) || errors.Is(err, pgx.ErrNoRows) {
		return document{Key: key}, nil
	}
	if err != nil {
		return d, fmt.Errorf("读取计费文档: %w", err)
	}
	if d.Key != key {
		return d, fmt.Errorf("计费文档身份冲突")
	}
	return d, nil
}
func (r *repository) cas(ctx context.Context, d document, expected int64) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	d.Revision = expected + 1
	if r.pool != nil {
		tag, err := r.pool.Exec(ctx, `INSERT INTO billing_documents(document_key,revision,data) SELECT $1,$2,$3 WHERE $4=0 ON CONFLICT(document_key) DO NOTHING`, d.Key, d.Revision, d.Data, expected)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 1 {
			return nil
		}
		tag, err = r.pool.Exec(ctx, `UPDATE billing_documents SET revision=$2,data=$3,updated_at=now() WHERE document_key=$1 AND revision=$4`, d.Key, d.Revision, d.Data, expected)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			return ErrConflict
		}
		return nil
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	old, err := r.load(ctx, d.Key)
	if err != nil {
		return err
	}
	if old.Revision != expected {
		return ErrConflict
	}
	raw, err := json.Marshal(d)
	if err != nil {
		return err
	}
	return atomicWrite(r.path(d.Key), raw)
}
func atomicWrite(path string, raw []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".billing-*")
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
	closed := f.Close()
	if err != nil {
		return err
	}
	if closed != nil {
		return closed
	}
	return os.Rename(f.Name(), path)
}
func (r *repository) list(ctx context.Context, prefix string) ([]document, error) {
	out := []document{}
	if r.pool != nil {
		escaped := strings.NewReplacer("\\", "\\\\", "%", "\\%", "_", "\\_").Replace(prefix) + "%"
		rows, err := r.pool.Query(ctx, "SELECT document_key,revision,data FROM billing_documents WHERE document_key LIKE $1 ORDER BY document_key", escaped)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var d document
			if err := rows.Scan(&d.Key, &d.Revision, &d.Data); err != nil {
				return nil, err
			}
			out = append(out, d)
		}
		return out, rows.Err()
	}
	entries, err := os.ReadDir(r.root)
	if errors.Is(err, os.ErrNotExist) {
		return out, nil
	}
	if err != nil {
		return nil, err
	}
	for _, e := range entries {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(r.root, e.Name()))
		if err != nil {
			return nil, err
		}
		var d document
		if err = json.Unmarshal(raw, &d); err != nil {
			return nil, fmt.Errorf("读取计费文件 %s: %w", e.Name(), err)
		}
		if strings.HasPrefix(d.Key, prefix) {
			out = append(out, d)
		}
	}
	return out, nil
}

func (r *repository) pending(ctx context.Context) ([]document, error) {
	if r.pool == nil {
		docs, e := r.list(ctx, "record:")
		if e != nil {
			return nil, e
		}
		out := []document{}
		for _, d := range docs {
			var v record
			if e = decode(d.Data, &v); e != nil {
				return nil, e
			}
			for _, a := range v.Actions {
				if !a.Done && !a.Cancelled {
					out = append(out, d)
					break
				}
			}
		}
		return out, nil
	}
	rows, e := r.pool.Query(ctx, `SELECT document_key,revision,data FROM billing_documents WHERE document_key LIKE 'record:%' AND data->>'hasPendingActions'='true' ORDER BY document_key`)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	out := []document{}
	for rows.Next() {
		var d document
		if e = rows.Scan(&d.Key, &d.Revision, &d.Data); e != nil {
			return nil, e
		}
		out = append(out, d)
	}
	return out, rows.Err()
}
