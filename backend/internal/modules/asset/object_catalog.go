package asset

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
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// This catalog becomes authoritative once seeded. Old filesystem/bytea bodies
// stay untouched for migration recovery; they must not reappear after deletion.
type objectAsset struct {
	Entity   assetEntity       `json:"entity"`
	Key      string            `json:"key,omitempty"`
	SHA256   string            `json:"sha256,omitempty"`
	Download *DownloadStateDTO `json:"download,omitempty"`
}

type objectCatalog struct {
	Revision int64                  `json:"revision"`
	Store    string                 `json:"store"`
	Entries  map[string]objectAsset `json:"entries"`
	Garbage  map[string]time.Time   `json:"garbage"`
}

type catalogStore interface {
	Load(context.Context, int64) (objectCatalog, bool, error)
	Save(context.Context, int64, objectCatalog, int64) error
	Owners(context.Context) ([]int64, error)
}

var errCatalogConflict = errors.New("asset metadata changed; retry the operation")

type fileCatalogStore struct {
	root string
	mu   sync.Mutex
}

func newFileCatalogStore(root string) (*fileCatalogStore, error) {
	dir := filepath.Join(root, ".oss-assets-v1")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	return &fileCatalogStore{root: dir}, nil
}

func (s *fileCatalogStore) path(owner int64) string {
	return filepath.Join(s.root, strconv.FormatInt(owner, 10)+".json")
}
func (s *fileCatalogStore) Load(ctx context.Context, owner int64) (objectCatalog, bool, error) {
	if err := ctx.Err(); err != nil {
		return objectCatalog{}, false, err
	}
	data, err := os.ReadFile(s.path(owner))
	if os.IsNotExist(err) {
		return objectCatalog{}, false, nil
	}
	if err != nil {
		return objectCatalog{}, false, err
	}
	var out objectCatalog
	if err := json.Unmarshal(data, &out); err != nil {
		return out, false, fmt.Errorf("read OSS asset catalog: %w", err)
	}
	if out.Revision < 1 || out.Entries == nil || out.Garbage == nil || out.Store == "" {
		return out, false, errors.New("invalid OSS asset catalog; restore its metadata backup")
	}
	return out, true, nil
}

func (s *fileCatalogStore) Save(ctx context.Context, owner int64, next objectCatalog, revision int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	before, _, err := s.Load(ctx, owner)
	if err != nil {
		return err
	}
	if before.Revision != revision {
		return errCatalogConflict
	}
	next.Revision = revision + 1
	data, err := json.Marshal(next)
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(s.root, ".catalog-*")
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
	if err = ctx.Err(); err != nil {
		return err
	}
	return os.Rename(f.Name(), s.path(owner))
}

func (s *fileCatalogStore) Owners(ctx context.Context) ([]int64, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	files, err := os.ReadDir(s.root)
	if err != nil {
		return nil, err
	}
	var out []int64
	for _, f := range files {
		if f.IsDir() || !strings.HasSuffix(f.Name(), ".json") {
			continue
		}
		id, err := strconv.ParseInt(strings.TrimSuffix(f.Name(), ".json"), 10, 64)
		if err == nil && id > 0 {
			out = append(out, id)
		}
	}
	return out, nil
}

type pgCatalogStore struct{ pool *pgxpool.Pool }

func (s *pgCatalogStore) Load(ctx context.Context, owner int64) (objectCatalog, bool, error) {
	var data []byte
	var revision int64
	err := s.pool.QueryRow(ctx, `SELECT revision, payload FROM asset_object_catalogs WHERE user_id = $1`, owner).Scan(&revision, &data)
	if errors.Is(err, pgx.ErrNoRows) {
		return objectCatalog{}, false, nil
	}
	if err != nil {
		return objectCatalog{}, false, err
	}
	var out objectCatalog
	if err = json.Unmarshal(data, &out); err != nil {
		return out, false, err
	}
	if out.Entries == nil || out.Garbage == nil || out.Store == "" {
		return out, false, errors.New("invalid OSS asset catalog")
	}
	out.Revision = revision
	return out, true, nil
}

func (s *pgCatalogStore) Save(ctx context.Context, owner int64, next objectCatalog, revision int64) error {
	next.Revision = revision + 1
	data, err := json.Marshal(next)
	if err != nil {
		return err
	}
	// A short compare-and-swap; no network/storage call holds a database lock.
	if revision == 0 {
		tag, err := s.pool.Exec(ctx, `INSERT INTO asset_object_catalogs (user_id, revision, payload)
			VALUES ($1, 1, $2) ON CONFLICT (user_id) DO NOTHING`, owner, data)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return errCatalogConflict
		}
		return nil
	}
	tag, err := s.pool.Exec(ctx, `UPDATE asset_object_catalogs SET revision = revision + 1, payload = $3, updated_at = now()
		WHERE user_id = $1 AND revision = $2`, owner, revision, data)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return errCatalogConflict
	}
	return nil
}

func (s *pgCatalogStore) Owners(ctx context.Context) ([]int64, error) {
	rows, err := s.pool.Query(ctx, `SELECT user_id FROM asset_object_catalogs ORDER BY user_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}
