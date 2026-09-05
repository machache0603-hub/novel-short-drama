package workspace

import (
	"context"
	"errors"
	"fmt"
	"os"
	"testing"
	"time"

	"backend/internal/pkg/ctxutil"
	"github.com/jackc/pgx/v5/pgxpool"

	"backend/internal/database"
)

// newTestPGRepo 连接 TEST_DATABASE_URL 指向的测试库并创建独立测试用户；未配置时跳过。
func newTestPGRepo(t *testing.T) *pgRepository {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("未配置 TEST_DATABASE_URL,跳过 PostgreSQL 集成测试")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatalf("连接测试库失败: %v", err)
	}
	t.Cleanup(pool.Close)
	if err := database.Migrate(ctx, pool, "../../../migrations"); err != nil {
		t.Fatalf("执行迁移失败: %v", err)
	}
	email := fmt.Sprintf("workspace-test-%d@example.invalid", time.Now().UnixNano())
	var ownerID int64
	if err := pool.QueryRow(ctx,
		`INSERT INTO users (email, nickname, role) VALUES ($1, 'workspace-test', 'user') RETURNING id`, email,
	).Scan(&ownerID); err != nil {
		t.Fatalf("创建测试用户失败: %v", err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id = $1`, ownerID) })
	return newPGRepository(pool, ownerID)
}

func TestPGRepositoryCRUD(t *testing.T) {
	repo := newTestPGRepo(t)
	ctx := context.Background()

	// 新建:自动补齐父目录
	if err := repo.Create(ctx, "小说/第一章/开篇.md", false); err != nil {
		t.Fatalf("创建失败: %v", err)
	}
	if err := repo.Create(ctx, "小说/第一章/开篇.md", false); !errors.Is(err, ErrExists) {
		t.Fatalf("重复创建应返回 ErrExists,得到 %v", err)
	}

	// 写入与读取
	if err := repo.Write(ctx, "小说/第一章/开篇.md", "雨夜,她撞进了回春堂。"); err != nil {
		t.Fatalf("写入失败: %v", err)
	}
	content, err := repo.Read(ctx, "小说/第一章/开篇.md")
	if err != nil || content != "雨夜,她撞进了回春堂。" {
		t.Fatalf("读取不符: %q err=%v", content, err)
	}
	if _, err := repo.Read(ctx, "不存在.md"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("读不存在的文件应返回 ErrNotFound,得到 %v", err)
	}
	if err := repo.Write(ctx, "小说", "x"); !errors.Is(err, ErrInvalidPath) {
		t.Fatalf("向目录写入应返回 ErrInvalidPath,得到 %v", err)
	}

	// 目录树:目录在前,层级正确
	tree, err := repo.Tree(ctx)
	if err != nil || len(tree) != 1 || tree[0].Path != "小说" || tree[0].Type != "dir" {
		t.Fatalf("目录树不符: %+v err=%v", tree, err)
	}
	if len(tree[0].Children) != 1 || tree[0].Children[0].Children[0].Path != "小说/第一章/开篇.md" {
		t.Fatalf("子树不符: %+v", tree[0].Children)
	}

	// 目录重命名:整棵子树路径跟随
	if err := repo.Rename(ctx, "小说", "长篇"); err != nil {
		t.Fatalf("重命名失败: %v", err)
	}
	if _, err := repo.Read(ctx, "长篇/第一章/开篇.md"); err != nil {
		t.Fatalf("重命名后子树文件应可读: %v", err)
	}
	if _, err := repo.Read(ctx, "小说/第一章/开篇.md"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("旧路径应不存在,得到 %v", err)
	}

	// 搜索
	results, err := repo.Search(ctx, "回春堂")
	if err != nil || len(results) != 1 || results[0].Path != "长篇/第一章/开篇.md" || len(results[0].Matches) != 1 {
		t.Fatalf("搜索不符: %+v err=%v", results, err)
	}

	// 删除目录:整棵子树删除
	if err := repo.Delete(ctx, "长篇"); err != nil {
		t.Fatalf("删除失败: %v", err)
	}
	if err := repo.Delete(ctx, "长篇"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("重复删除应返回 ErrNotFound,得到 %v", err)
	}
	tree, _ = repo.Tree(ctx)
	if len(tree) != 0 {
		t.Fatalf("删除后目录树应为空,得到 %+v", tree)
	}
}

func TestPGRepositoryUserIsolation(t *testing.T) {
	repo := newTestPGRepo(t)
	ctx1 := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: repo.legacyOwnerID, Role: "user"})
	email := fmt.Sprintf("workspace-test-other-%d@example.invalid", time.Now().UnixNano())
	var owner2 int64
	if err := repo.pool.QueryRow(ctx1,
		`INSERT INTO users (email, nickname, role) VALUES ($1, 'workspace-test-other', 'user') RETURNING id`, email,
	).Scan(&owner2); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = repo.pool.Exec(context.Background(), `DELETE FROM users WHERE id = $1`, owner2) })
	ctx2 := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: owner2, Role: "user"})

	for _, tc := range []struct {
		ctx     context.Context
		content string
	}{{ctx1, "用户一"}, {ctx2, "用户二"}} {
		if err := repo.Create(tc.ctx, "相同路径.md", false); err != nil {
			t.Fatal(err)
		}
		if err := repo.Write(tc.ctx, "相同路径.md", tc.content); err != nil {
			t.Fatal(err)
		}
	}
	got1, err1 := repo.Read(ctx1, "相同路径.md")
	got2, err2 := repo.Read(ctx2, "相同路径.md")
	if err1 != nil || err2 != nil || got1 != "用户一" || got2 != "用户二" {
		t.Fatalf("PostgreSQL 同路径发生串读: user1=%q/%v user2=%q/%v", got1, err1, got2, err2)
	}
}
