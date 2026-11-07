package asset

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestObjectCatalogPostgresMigrationAndCAS(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires isolated TEST_DATABASE_URL")
	}
	ctx := objectTestContext(1)
	base, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer base.Close()
	schema := fmt.Sprintf("asset_oss_test_%d", time.Now().UnixNano())
	quoted := pgx.Identifier{schema}.Sanitize()
	if _, err := base.Exec(ctx, "CREATE SCHEMA "+quoted); err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = base.Exec(context.Background(), "DROP SCHEMA "+quoted+" CASCADE") }()
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	apply := func(name string) {
		t.Helper()
		data, err := os.ReadFile(filepath.Join("..", "..", "..", "migrations", name))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, string(data)); err != nil {
			t.Fatal(err)
		}
	}
	apply("0003_create_assets.up.sql")
	apply("0004_add_asset_sort.up.sql")
	if _, err := pool.Exec(ctx, `CREATE TABLE users (id BIGINT PRIMARY KEY); INSERT INTO users VALUES (1),(2);
		ALTER TABLE assets ADD COLUMN user_id BIGINT NOT NULL DEFAULT 1;
		ALTER TABLE assets DROP CONSTRAINT assets_asset_id_key, DROP CONSTRAINT assets_path_key;
		ALTER TABLE assets ADD UNIQUE(user_id,asset_id), ADD UNIQUE(user_id,path);`); err != nil {
		t.Fatal(err)
	}
	apply("0036_asset_download_states.up.sql")
	apply("0040_asset_object_catalogs.up.sql")
	legacy := newService(newPGRepository(pool))
	items, err := legacy.Upload(ctx, "", []UploadFile{{RelPath: "legacy.txt", Data: []byte("from bytea")}}, "")
	if err != nil {
		t.Fatal(err)
	}
	store := &testObjects{files: map[string][]byte{}}
	m, err := NewWithObjectStore(t.TempDir(), pool, store)
	if err != nil {
		t.Fatal(err)
	}
	r := m.svc.repo.(*objectRepository)
	e, err := r.entry(ctx, items[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := r.migrateOne(ctx, e); err != nil {
		t.Fatal(err)
	}
	if dto, data, err := m.svc.File(ctx, e.Entity.ID); err != nil || string(data) != "from bytea" || dto.ContentVersion != items[0].ContentVersion {
		t.Fatal("Postgres migration failed", err)
	}
	if _, _, err := m.svc.File(objectTestContext(2), e.Entity.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("cross-user query accepted", err)
	}
	catalog, _, err := r.catalogs.Load(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	if err := r.catalogs.Save(ctx, 1, catalog, catalog.Revision); err != nil {
		t.Fatal(err)
	}
	if err := r.catalogs.Save(ctx, 1, catalog, catalog.Revision); !errors.Is(err, errCatalogConflict) {
		t.Fatal("stale write accepted", err)
	}
	down, err := os.ReadFile(filepath.Join("..", "..", "..", "migrations", "0040_asset_object_catalogs.down.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, string(down)); err == nil {
		t.Fatal("destructive migration rollback accepted")
	}
	if _, err := pool.Exec(ctx, "TRUNCATE asset_object_catalogs"); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, string(down)); err != nil {
		t.Fatal("empty rollback failed", err)
	}
}
