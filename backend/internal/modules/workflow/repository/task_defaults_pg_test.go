package repository

import (
	"context"
	"fmt"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestTaskDefaultsPostgresIsolationAndRevision(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires isolated TEST_DATABASE_URL")
	}
	ctx := context.Background()
	base, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer base.Close()
	schema := fmt.Sprintf("task_defaults_test_%d", time.Now().UnixNano())
	quoted := pgx.Identifier{schema}.Sanitize()
	if _, err = base.Exec(ctx, "CREATE SCHEMA "+quoted); err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = base.Exec(ctx, "DROP SCHEMA "+quoted+" CASCADE") }()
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
	if _, err = pool.Exec(ctx, "CREATE TABLE users(id bigint PRIMARY KEY); INSERT INTO users VALUES(1),(2)"); err != nil {
		t.Fatal(err)
	}
	read := func(suffix string) string {
		t.Helper()
		data, e := os.ReadFile(filepath.Join("..", "..", "..", "..", "migrations", "0037_workflow_task_defaults."+suffix+".sql"))
		if e != nil {
			t.Fatal(e)
		}
		return string(data)
	}
	for _, suffix := range []string{"up", "down", "up"} {
		if _, err = pool.Exec(ctx, read(suffix)); err != nil {
			t.Fatal(err)
		}
	}
	exerciseTaskDefaultsStore(t, NewTaskDefaultsStore("", pool))
}
