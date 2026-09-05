package workspace

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"backend/internal/pkg/ctxutil"
)

// 搜索限制。
const (
	searchMaxFiles   = 50  // 最多返回的命中文件数
	searchMaxMatches = 5   // 单文件最多返回的命中行数
	searchLineLimit  = 160 // 返回行的最大长度(字符)
)

// fsRepository 基于本地文件系统的存储实现,root 为工作区根目录的绝对路径。
type fsRepository struct {
	root          string
	legacyOwnerID int64
}

func newFSRepository(root string, ownerIDs ...int64) (*fsRepository, error) {
	abs, err := filepath.Abs(root)
	if err != nil {
		return nil, fmt.Errorf("resolve workspace root %s: %w", root, err)
	}
	if err := os.MkdirAll(abs, 0o755); err != nil {
		return nil, fmt.Errorf("create workspace root %s: %w", abs, err)
	}
	legacyOwnerID := int64(1)
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		legacyOwnerID = ownerIDs[0]
	}
	return &fsRepository{root: abs, legacyOwnerID: legacyOwnerID}, nil
}

func (r *fsRepository) ownerRoot(ctx context.Context) string {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.ID == r.legacyOwnerID {
		return r.root
	}
	return filepath.Join(r.root, ".users", fmt.Sprintf("%d", u.ID))
}

// absPath 将相对路径映射到根目录内的绝对路径,并做逃逸兜底校验。
func (r *fsRepository) absPath(parts ...string) (string, error) {
	root, rel := r.root, ""
	if len(parts) == 1 {
		rel = parts[0]
	} else if len(parts) >= 2 {
		root, rel = parts[0], parts[1]
	}
	abs := filepath.Join(root, filepath.FromSlash(rel))
	back, err := filepath.Rel(root, abs)
	if err != nil || back == ".." || strings.HasPrefix(back, ".."+string(filepath.Separator)) {
		return "", ErrInvalidPath
	}
	return abs, nil
}

func (r *fsRepository) Tree(ctx context.Context) ([]TreeNode, error) {
	root := r.ownerRoot(ctx)
	if err := os.MkdirAll(root, 0o755); err != nil {
		return nil, fmt.Errorf("create owner workspace: %w", err)
	}
	return r.readDir(ctx, root, "")
}

func (r *fsRepository) readDir(ctx context.Context, root, rel string) ([]TreeNode, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	abs := root
	if rel != "" {
		var err error
		if abs, err = r.absPath(root, rel); err != nil {
			return nil, err
		}
	}
	entries, err := os.ReadDir(abs)
	if err != nil {
		return nil, fmt.Errorf("read dir %s: %w", rel, mapFSErr(err))
	}
	var dirs, files []TreeNode
	for _, e := range entries {
		name := e.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		childRel := name
		if rel != "" {
			childRel = rel + "/" + name
		}
		if e.IsDir() {
			children, err := r.readDir(ctx, root, childRel)
			if err != nil {
				return nil, err
			}
			dirs = append(dirs, TreeNode{Type: "dir", Name: name, Path: childRel, Children: children})
		} else if isEditable(name) {
			files = append(files, TreeNode{Type: "file", Name: name, Path: childRel})
		}
	}
	// os.ReadDir 已按名称排序,这里只做目录在前、文件在后的分组
	return append(dirs, files...), nil
}

func (r *fsRepository) Read(ctx context.Context, rel string) (string, error) {
	abs, err := r.absPath(r.ownerRoot(ctx), rel)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(abs)
	if err != nil {
		return "", mapFSErr(err)
	}
	if info.IsDir() {
		return "", ErrInvalidPath
	}
	if info.Size() > maxFileSize {
		return "", ErrTooLarge
	}
	b, err := os.ReadFile(abs)
	if err != nil {
		return "", mapFSErr(err)
	}
	return string(b), nil
}

func (r *fsRepository) Write(ctx context.Context, rel string, content string) error {
	abs, err := r.absPath(r.ownerRoot(ctx), rel)
	if err != nil {
		return err
	}
	// 保存要求文件已存在,新建走 Create
	info, err := os.Stat(abs)
	if err != nil {
		return mapFSErr(err)
	}
	if info.IsDir() {
		return ErrInvalidPath
	}
	if err := os.WriteFile(abs, []byte(content), 0o644); err != nil {
		return fmt.Errorf("write %s: %w", rel, err)
	}
	return nil
}

func (r *fsRepository) Create(ctx context.Context, rel string, isDir bool) error {
	root := r.ownerRoot(ctx)
	if err := os.MkdirAll(root, 0o755); err != nil {
		return fmt.Errorf("create owner workspace: %w", err)
	}
	abs, err := r.absPath(root, rel)
	if err != nil {
		return err
	}
	if _, err := os.Stat(abs); err == nil {
		return ErrExists
	}
	if isDir {
		if err := os.MkdirAll(abs, 0o755); err != nil {
			return fmt.Errorf("mkdir %s: %w", rel, err)
		}
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(abs), 0o755); err != nil {
		return fmt.Errorf("mkdir parent of %s: %w", rel, err)
	}
	f, err := os.OpenFile(abs, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		if errors.Is(err, fs.ErrExist) {
			return ErrExists
		}
		return fmt.Errorf("create %s: %w", rel, err)
	}
	return f.Close()
}

func (r *fsRepository) Rename(ctx context.Context, from, to string) error {
	root := r.ownerRoot(ctx)
	absFrom, err := r.absPath(root, from)
	if err != nil {
		return err
	}
	absTo, err := r.absPath(root, to)
	if err != nil {
		return err
	}
	if _, err := os.Stat(absFrom); err != nil {
		return mapFSErr(err)
	}
	if _, err := os.Stat(absTo); err == nil {
		return ErrExists
	}
	if err := os.MkdirAll(filepath.Dir(absTo), 0o755); err != nil {
		return fmt.Errorf("mkdir parent of %s: %w", to, err)
	}
	if err := os.Rename(absFrom, absTo); err != nil {
		return fmt.Errorf("rename %s -> %s: %w", from, to, err)
	}
	return nil
}

func (r *fsRepository) Delete(ctx context.Context, rel string) error {
	abs, err := r.absPath(r.ownerRoot(ctx), rel)
	if err != nil {
		return err
	}
	if _, err := os.Stat(abs); err != nil {
		return mapFSErr(err)
	}
	if err := os.RemoveAll(abs); err != nil {
		return fmt.Errorf("remove %s: %w", rel, err)
	}
	return nil
}

func (r *fsRepository) Search(ctx context.Context, query string) ([]SearchResult, error) {
	lower := strings.ToLower(query)
	var results []SearchResult
	root := r.ownerRoot(ctx)
	if err := os.MkdirAll(root, 0o755); err != nil {
		return nil, fmt.Errorf("create owner workspace: %w", err)
	}
	err := filepath.WalkDir(root, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		name := d.Name()
		if p != root && strings.HasPrefix(name, ".") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() || !isEditable(name) {
			return nil
		}
		if len(results) >= searchMaxFiles {
			return filepath.SkipAll
		}
		info, err := d.Info()
		if err != nil || info.Size() > maxFileSize {
			return nil
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return nil
		}
		rel, err := filepath.Rel(root, p)
		if err != nil {
			return nil
		}
		var matches []SearchMatch
		for i, line := range strings.Split(string(b), "\n") {
			if len(matches) >= searchMaxMatches {
				break
			}
			if strings.Contains(strings.ToLower(line), lower) {
				matches = append(matches, SearchMatch{Line: i + 1, Text: clipLine(line, lower)})
			}
		}
		if len(matches) > 0 {
			results = append(results, SearchResult{Path: filepath.ToSlash(rel), Name: name, Matches: matches})
		}
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("walk workspace: %w", err)
	}
	return results, nil
}

// clipLine 截取命中位置附近的片段,避免超长行撑大响应。
func clipLine(line, lowerQuery string) string {
	runes := []rune(line)
	if len(runes) <= searchLineLimit {
		return line
	}
	idx := strings.Index(strings.ToLower(line), lowerQuery)
	if idx < 0 {
		idx = 0
	}
	runeIdx := utf8.RuneCountInString(line[:idx])
	start := runeIdx - searchLineLimit/2
	if start < 0 {
		start = 0
	}
	end := start + searchLineLimit
	if end > len(runes) {
		end = len(runes)
		start = end - searchLineLimit
	}
	return string(runes[start:end])
}

func mapFSErr(err error) error {
	if errors.Is(err, fs.ErrNotExist) {
		return ErrNotFound
	}
	if errors.Is(err, fs.ErrExist) {
		return ErrExists
	}
	return err
}
