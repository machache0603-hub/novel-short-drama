//go:build integration

package agent

import (
	"context"
	"flag"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// 只接受显式传入的 loopback 测试库，不加载项目 .env 或生产连接串。
func TestAgentPostgresMigrationAndStorage(t *testing.T) {
	dsn := ""
	for _, arg := range flag.Args() {
		if strings.HasPrefix(arg, "agent-pg-dsn=") {
			dsn = strings.TrimPrefix(arg, "agent-pg-dsn=")
		}
	}
	if dsn == "" {
		t.Skip("请显式传入隔离的本机 agent 测试库")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.ConnConfig.Host != "127.0.0.1" || !strings.HasPrefix(cfg.ConnConfig.Database, "agent_fixture") {
		t.Fatal("仅允许本机 agent_fixture 测试库")
	}
	ctx := context.Background()
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	schema := "agent_" + newID()
	quoted := pgx.Identifier{schema}.Sanitize()
	if _, err = pool.Exec(ctx, "CREATE SCHEMA "+quoted); err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = pool.Exec(ctx, "DROP SCHEMA "+quoted+" CASCADE") }()
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	scoped, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer scoped.Close()
	up, err := os.ReadFile(filepath.Join("..", "..", "..", "migrations", "0042_agent_threads.up.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = scoped.Exec(ctx, string(up)); err != nil {
		t.Fatal(err)
	}
	repo := &repository{pool: scoped}
	state := userThreads{Threads: []ThreadDTO{{ID: "a", Title: "保留换行\n😀", Messages: []MessageDTO{{Role: "user", Content: "正文"}}}}}
	if err = repo.write(ctx, 1, state); err != nil {
		t.Fatal(err)
	}
	read, err := repo.read(ctx, 1)
	if err != nil || len(read.Threads) != 1 || read.Threads[0].Title != state.Threads[0].Title {
		t.Fatal(read, err)
	}
	other, err := repo.read(ctx, 2)
	if err != nil || len(other.Threads) != 0 {
		t.Fatal("cross-user", other, err)
	}
	first := defaultSettings()
	first.Revision = 1
	if err = repo.saveSettings(ctx, first); err != nil {
		t.Fatal(err)
	}
	second := first
	second.Revision = 2
	second.CostLimitMicros = 700000
	if err = repo.saveSettings(ctx, second); err != nil {
		t.Fatal(err)
	}
	if err = repo.saveSettings(ctx, first); err == nil {
		t.Fatal("stale settings accepted")
	}
	saved, err := repo.settings(ctx)
	if err != nil || saved.Revision != 2 || saved.CostLimitMicros != 700000 {
		t.Fatal(saved, err)
	}
	if err = repo.write(ctx, 1, userThreads{Threads: []ThreadDTO{}}); err != nil {
		t.Fatal(err)
	}
	read, _ = repo.read(ctx, 1)
	if len(read.Threads) != 0 {
		t.Fatal("delete not persisted")
	}
	down, err := os.ReadFile(filepath.Join("..", "..", "..", "migrations", "0042_agent_threads.down.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = scoped.Exec(ctx, string(down)); err != nil {
		t.Fatal(err)
	}
	var exists bool
	if err = scoped.QueryRow(ctx, "SELECT to_regclass('agent_threads') IS NOT NULL").Scan(&exists); err != nil || exists {
		t.Fatal("migration down", exists, err)
	}
}
