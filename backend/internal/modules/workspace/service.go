package workspace

import (
	"context"
	"fmt"
	"log/slog"
	"path"
	"strings"
	"unicode/utf8"

	"backend/internal/pkg/ctxutil"
)

// 在线编辑的限制。
const (
	maxFileSize = 2 << 20 // 单文件上限 2MB
	maxQueryLen = 100     // 搜索关键词最大长度(字符)
)

// editableExts 允许在线编辑的文件类型。
var editableExts = map[string]bool{".md": true, ".txt": true, ".html": true, ".json": true}

// Repository 数据读写接口,接口定义在使用方,由本模块的文件系统实现满足。
// 所有路径参数均为已经 cleanPath 校验过的相对路径。
type Repository interface {
	Tree(ctx context.Context) ([]TreeNode, error)
	Read(ctx context.Context, rel string) (string, error)
	Write(ctx context.Context, rel string, content string) error
	Create(ctx context.Context, rel string, isDir bool) error
	Rename(ctx context.Context, from, to string) error
	Delete(ctx context.Context, rel string) error
	Search(ctx context.Context, query string) ([]SearchResult, error)
}

// Service 工作区文件管理对外能力。
type Service interface {
	Tree(ctx context.Context) ([]TreeNode, error)
	ReadFile(ctx context.Context, p string) (FileDTO, error)
	SaveFile(ctx context.Context, p, content string) error
	Create(ctx context.Context, p string, isDir bool) error
	Rename(ctx context.Context, from, to string) error
	Delete(ctx context.Context, p string) error
	Search(ctx context.Context, query string) ([]SearchResult, error)
}

type service struct {
	repo   Repository
	logger *slog.Logger
}

func newService(repo Repository, logger *slog.Logger) *service {
	return &service{repo: repo, logger: logger}
}

func requireOwner(ctx context.Context) (int64, error) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.ID <= 0 {
		return 0, ErrUnauthorized
	}
	return u.ID, nil
}

func (s *service) Tree(ctx context.Context) ([]TreeNode, error) {
	if _, err := requireOwner(ctx); err != nil {
		return nil, err
	}
	nodes, err := s.repo.Tree(ctx)
	if err != nil {
		return nil, fmt.Errorf("load workspace tree: %w", err)
	}
	if nodes == nil {
		nodes = []TreeNode{}
	}
	return nodes, nil
}

func (s *service) ReadFile(ctx context.Context, p string) (FileDTO, error) {
	if _, err := requireOwner(ctx); err != nil {
		return FileDTO{}, err
	}
	rel, err := cleanPath(p)
	if err != nil {
		return FileDTO{}, err
	}
	if !isEditable(rel) {
		return FileDTO{}, ErrUnsupported
	}
	content, err := s.repo.Read(ctx, rel)
	if err != nil {
		return FileDTO{}, fmt.Errorf("read file %s: %w", rel, err)
	}
	return FileDTO{Path: rel, Name: path.Base(rel), Content: content}, nil
}

func (s *service) SaveFile(ctx context.Context, p, content string) error {
	if _, err := requireOwner(ctx); err != nil {
		return err
	}
	rel, err := cleanPath(p)
	if err != nil {
		return err
	}
	if !isEditable(rel) {
		return ErrUnsupported
	}
	if len(content) > maxFileSize {
		return ErrTooLarge
	}
	if err := s.repo.Write(ctx, rel, content); err != nil {
		return fmt.Errorf("save file %s: %w", rel, err)
	}
	return nil
}

func (s *service) Create(ctx context.Context, p string, isDir bool) error {
	if _, err := requireOwner(ctx); err != nil {
		return err
	}
	rel, err := cleanPath(p)
	if err != nil {
		return err
	}
	if !isDir && !isEditable(rel) {
		return ErrUnsupported
	}
	if err := s.repo.Create(ctx, rel, isDir); err != nil {
		return fmt.Errorf("create %s: %w", rel, err)
	}
	return nil
}

func (s *service) Rename(ctx context.Context, from, to string) error {
	if _, err := requireOwner(ctx); err != nil {
		return err
	}
	relFrom, err := cleanPath(from)
	if err != nil {
		return err
	}
	relTo, err := cleanPath(to)
	if err != nil {
		return err
	}
	if relFrom == relTo {
		return nil
	}
	if err := s.repo.Rename(ctx, relFrom, relTo); err != nil {
		return fmt.Errorf("rename %s -> %s: %w", relFrom, relTo, err)
	}
	return nil
}

func (s *service) Delete(ctx context.Context, p string) error {
	if _, err := requireOwner(ctx); err != nil {
		return err
	}
	rel, err := cleanPath(p)
	if err != nil {
		return err
	}
	if err := s.repo.Delete(ctx, rel); err != nil {
		return fmt.Errorf("delete %s: %w", rel, err)
	}
	return nil
}

func (s *service) Search(ctx context.Context, query string) ([]SearchResult, error) {
	if _, err := requireOwner(ctx); err != nil {
		return nil, err
	}
	q := strings.TrimSpace(query)
	if q == "" || utf8.RuneCountInString(q) > maxQueryLen {
		return nil, ErrInvalidQuery
	}
	results, err := s.repo.Search(ctx, q)
	if err != nil {
		return nil, fmt.Errorf("search %q: %w", q, err)
	}
	if results == nil {
		results = []SearchResult{}
	}
	return results, nil
}

// cleanPath 校验并规整客户端传入的相对路径:
// 拒绝空路径、绝对路径逃逸(..)、隐藏文件段(以 . 开头)。
func cleanPath(p string) (string, error) {
	p = strings.TrimSpace(p)
	p = strings.ReplaceAll(p, "\\", "/")
	p = strings.Trim(p, "/")
	if p == "" {
		return "", ErrInvalidPath
	}
	cp := path.Clean(p)
	if cp == "." || cp == ".." || strings.HasPrefix(cp, "../") {
		return "", ErrInvalidPath
	}
	for _, seg := range strings.Split(cp, "/") {
		if seg == "" || strings.HasPrefix(seg, ".") {
			return "", ErrInvalidPath
		}
	}
	return cp, nil
}

// isEditable 判断文件是否属于允许在线编辑的类型。
func isEditable(rel string) bool {
	return editableExts[strings.ToLower(path.Ext(rel))]
}
