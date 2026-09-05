package workspace

import (
	"context"
	"errors"
	"testing"
)

func newTestRepo(t *testing.T) *fsRepository {
	t.Helper()
	repo, err := newFSRepository(t.TempDir())
	if err != nil {
		t.Fatalf("初始化仓库失败: %v", err)
	}
	return repo
}

func TestFSRepositoryCRUD(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)

	// 新建目录与文件
	if err := repo.Create(ctx, "正文", true); err != nil {
		t.Fatalf("新建目录失败: %v", err)
	}
	if err := repo.Create(ctx, "正文/第一章.md", false); err != nil {
		t.Fatalf("新建文件失败: %v", err)
	}
	if err := repo.Create(ctx, "正文/第一章.md", false); !errors.Is(err, ErrExists) {
		t.Fatalf("重复创建应返回 ErrExists,得到 %v", err)
	}

	// 写入并读取
	if err := repo.Write(ctx, "正文/第一章.md", "<h1>第一章</h1>"); err != nil {
		t.Fatalf("写入失败: %v", err)
	}
	got, err := repo.Read(ctx, "正文/第一章.md")
	if err != nil || got != "<h1>第一章</h1>" {
		t.Fatalf("读取结果 = %q, err = %v", got, err)
	}

	// 写入不存在的文件应报 ErrNotFound(新建必须走 Create)
	if err := repo.Write(ctx, "不存在.md", "x"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("写入不存在文件应返回 ErrNotFound,得到 %v", err)
	}

	// 目录树
	tree, err := repo.Tree(ctx)
	if err != nil {
		t.Fatalf("读取目录树失败: %v", err)
	}
	if len(tree) != 1 || tree[0].Type != "dir" || tree[0].Name != "正文" {
		t.Fatalf("目录树不符: %+v", tree)
	}
	if len(tree[0].Children) != 1 || tree[0].Children[0].Path != "正文/第一章.md" {
		t.Fatalf("子节点不符: %+v", tree[0].Children)
	}

	// 搜索
	hits, err := repo.Search(ctx, "第一章")
	if err != nil {
		t.Fatalf("搜索失败: %v", err)
	}
	if len(hits) != 1 || hits[0].Path != "正文/第一章.md" || len(hits[0].Matches) == 0 {
		t.Fatalf("搜索结果不符: %+v", hits)
	}

	// 重命名
	if err := repo.Rename(ctx, "正文/第一章.md", "正文/第1章.md"); err != nil {
		t.Fatalf("重命名失败: %v", err)
	}
	if _, err := repo.Read(ctx, "正文/第一章.md"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("旧路径应已不存在,得到 %v", err)
	}

	// 删除
	if err := repo.Delete(ctx, "正文"); err != nil {
		t.Fatalf("删除失败: %v", err)
	}
	if err := repo.Delete(ctx, "正文"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("重复删除应返回 ErrNotFound,得到 %v", err)
	}
}

func TestFSRepositoryEscape(t *testing.T) {
	repo := newTestRepo(t)
	// absPath 是 cleanPath 之外的第二道防线
	if _, err := repo.absPath("../outside"); !errors.Is(err, ErrInvalidPath) {
		t.Fatalf("逃逸路径应返回 ErrInvalidPath,得到 %v", err)
	}
}
