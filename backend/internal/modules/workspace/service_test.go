package workspace

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"

	"backend/internal/pkg/ctxutil"
)

// mockRepo 手写 mock,按需覆盖各方法。
type mockRepo struct {
	readFn  func(ctx context.Context, rel string) (string, error)
	writeFn func(ctx context.Context, rel, content string) error
}

func (m *mockRepo) Tree(context.Context) ([]TreeNode, error) { return nil, nil }
func (m *mockRepo) Read(ctx context.Context, rel string) (string, error) {
	if m.readFn != nil {
		return m.readFn(ctx, rel)
	}
	return "", nil
}
func (m *mockRepo) Write(ctx context.Context, rel, content string) error {
	if m.writeFn != nil {
		return m.writeFn(ctx, rel, content)
	}
	return nil
}
func (m *mockRepo) Create(context.Context, string, bool) error { return nil }
func (m *mockRepo) Rename(context.Context, string, string) error {
	return nil
}
func (m *mockRepo) Delete(context.Context, string) error { return nil }
func (m *mockRepo) Search(context.Context, string) ([]SearchResult, error) {
	return nil, nil
}

func newTestService(repo Repository) Service {
	return newService(repo, slog.Default())
}

func testWorkspaceContext() context.Context {
	return ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "user"})
}

func TestCleanPath(t *testing.T) {
	tests := []struct {
		name    string
		in      string
		want    string
		wantErr bool
	}{
		{"普通路径", "正文/第一章.md", "正文/第一章.md", false},
		{"去除首尾斜杠", "/正文/第一章.md/", "正文/第一章.md", false},
		{"反斜杠归一化", "正文\\第一章.md", "正文/第一章.md", false},
		{"空路径", "  ", "", true},
		{"父级逃逸", "../etc/passwd", "", true},
		{"中段逃逸", "a/../../b", "", true},
		{"隐藏文件段", ".git/config", "", true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := cleanPath(tt.in)
			if (err != nil) != tt.wantErr {
				t.Fatalf("cleanPath(%q) err = %v, wantErr %v", tt.in, err, tt.wantErr)
			}
			if !tt.wantErr && got != tt.want {
				t.Fatalf("cleanPath(%q) = %q, want %q", tt.in, got, tt.want)
			}
		})
	}
}

func TestServiceReadFile(t *testing.T) {
	svc := newTestService(&mockRepo{
		readFn: func(_ context.Context, rel string) (string, error) {
			if rel != "正文/第一章.md" {
				t.Fatalf("传给 repo 的路径 = %q", rel)
			}
			return "内容", nil
		},
	})

	dto, err := svc.ReadFile(testWorkspaceContext(), "/正文/第一章.md")
	if err != nil {
		t.Fatalf("ReadFile 出错: %v", err)
	}
	if dto.Name != "第一章.md" || dto.Content != "内容" {
		t.Fatalf("ReadFile 结果不符: %+v", dto)
	}

	if _, err := svc.ReadFile(testWorkspaceContext(), "../x.md"); !errors.Is(err, ErrInvalidPath) {
		t.Fatalf("逃逸路径应返回 ErrInvalidPath,得到 %v", err)
	}
	if _, err := svc.ReadFile(testWorkspaceContext(), "a.exe"); !errors.Is(err, ErrUnsupported) {
		t.Fatalf("不支持的类型应返回 ErrUnsupported,得到 %v", err)
	}
}

func TestServiceSaveFile(t *testing.T) {
	svc := newTestService(&mockRepo{})

	if err := svc.SaveFile(testWorkspaceContext(), "a.md", strings.Repeat("x", maxFileSize+1)); !errors.Is(err, ErrTooLarge) {
		t.Fatalf("超大内容应返回 ErrTooLarge,得到 %v", err)
	}
	if err := svc.SaveFile(testWorkspaceContext(), "a.md", "ok"); err != nil {
		t.Fatalf("正常保存出错: %v", err)
	}
}

func TestServiceSearchQuery(t *testing.T) {
	svc := newTestService(&mockRepo{})

	if _, err := svc.Search(testWorkspaceContext(), "   "); !errors.Is(err, ErrInvalidQuery) {
		t.Fatalf("空关键词应返回 ErrInvalidQuery,得到 %v", err)
	}
	if _, err := svc.Search(testWorkspaceContext(), strings.Repeat("长", maxQueryLen+1)); !errors.Is(err, ErrInvalidQuery) {
		t.Fatalf("超长关键词应返回 ErrInvalidQuery,得到 %v", err)
	}
	results, err := svc.Search(testWorkspaceContext(), "沈砚")
	if err != nil {
		t.Fatalf("正常搜索出错: %v", err)
	}
	if results == nil {
		t.Fatal("无命中时应返回空切片而非 nil")
	}
}

func TestFilesystemUserIsolation(t *testing.T) {
	repo, err := newFSRepository(t.TempDir(), 1)
	if err != nil {
		t.Fatal(err)
	}
	svc := newService(repo, slog.Default())
	ctx1 := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"})
	ctx2 := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2, Role: "user"})

	for _, tc := range []struct {
		ctx     context.Context
		content string
	}{{ctx1, "用户一内容"}, {ctx2, "用户二内容"}} {
		if err := svc.Create(tc.ctx, "正文/第一章.md", false); err != nil {
			t.Fatalf("同路径创建失败: %v", err)
		}
		if err := svc.SaveFile(tc.ctx, "正文/第一章.md", tc.content); err != nil {
			t.Fatalf("同路径保存失败: %v", err)
		}
	}
	got1, err1 := svc.ReadFile(ctx1, "正文/第一章.md")
	got2, err2 := svc.ReadFile(ctx2, "正文/第一章.md")
	if err1 != nil || err2 != nil || got1.Content != "用户一内容" || got2.Content != "用户二内容" {
		t.Fatalf("同路径数据发生串读: user1=%+v/%v user2=%+v/%v", got1, err1, got2, err2)
	}
	if err := svc.Create(ctx1, "仅用户一.md", false); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ReadFile(ctx2, "仅用户一.md"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("用户二不得读取用户一独占路径: %v", err)
	}
	if _, err := svc.Tree(context.Background()); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("匿名访问必须被拒绝: %v", err)
	}
}
