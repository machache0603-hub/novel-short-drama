package workspace

import (
	"context"
	"errors"
	"fmt"
	"path"
	"sort"
	"strings"

	"backend/internal/pkg/ctxutil"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// pgRepository 基于 PostgreSQL 的工作区存储:目录与文件都是 workspace_entries 表的一行,
// path 为规范化相对路径(/ 分隔),目录的 content 恒为空;语义与文件系统实现保持一致。
type pgRepository struct {
	pool          *pgxpool.Pool
	legacyOwnerID int64
}

func newPGRepository(pool *pgxpool.Pool, ownerIDs ...int64) *pgRepository {
	ownerID := int64(1)
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		ownerID = ownerIDs[0]
	}
	return &pgRepository{pool: pool, legacyOwnerID: ownerID}
}

func (r *pgRepository) ownerID(ctx context.Context) int64 {
	if u, ok := ctxutil.CurrentUser(ctx); ok && u.ID > 0 {
		return u.ID
	}
	return r.legacyOwnerID
}

// parentOf 取父目录路径,顶层条目的父路径为空串。
func parentOf(p string) string {
	if i := strings.LastIndexByte(p, '/'); i >= 0 {
		return p[:i]
	}
	return ""
}

type pgEntry struct {
	path  string
	isDir bool
}

func (r *pgRepository) Tree(ctx context.Context) ([]TreeNode, error) {
	rows, err := r.pool.Query(ctx, `SELECT path, is_dir FROM workspace_entries WHERE user_id = $1 ORDER BY path`, r.ownerID(ctx))
	if err != nil {
		return nil, fmt.Errorf("query workspace tree: %w", err)
	}
	defer rows.Close()
	childrenOf := map[string][]pgEntry{}
	for rows.Next() {
		var e pgEntry
		if err := rows.Scan(&e.path, &e.isDir); err != nil {
			return nil, fmt.Errorf("scan workspace entry: %w", err)
		}
		parent := parentOf(e.path)
		childrenOf[parent] = append(childrenOf[parent], e)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("query workspace tree: %w", err)
	}

	var build func(dir string) []TreeNode
	build = func(dir string) []TreeNode {
		entries := childrenOf[dir]
		sort.Slice(entries, func(i, j int) bool { return entries[i].path < entries[j].path })
		var dirs, files []TreeNode
		for _, e := range entries {
			name := path.Base(e.path)
			if e.isDir {
				dirs = append(dirs, TreeNode{Type: "dir", Name: name, Path: e.path, Children: build(e.path)})
			} else if isEditable(name) {
				files = append(files, TreeNode{Type: "file", Name: name, Path: e.path})
			}
		}
		return append(dirs, files...)
	}
	return build(""), nil
}

func (r *pgRepository) Read(ctx context.Context, rel string) (string, error) {
	var content string
	var isDir bool
	err := r.pool.QueryRow(ctx,
		`SELECT content, is_dir FROM workspace_entries WHERE user_id = $1 AND path = $2`, r.ownerID(ctx), rel).Scan(&content, &isDir)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", ErrNotFound
		}
		return "", fmt.Errorf("read entry %s: %w", rel, err)
	}
	if isDir {
		return "", ErrInvalidPath
	}
	if len(content) > maxFileSize {
		return "", ErrTooLarge
	}
	return content, nil
}

func (r *pgRepository) Write(ctx context.Context, rel string, content string) error {
	// 保存要求文件已存在,新建走 Create(与文件实现语义一致)
	tag, err := r.pool.Exec(ctx,
		`UPDATE workspace_entries SET content = $3, updated_at = now() WHERE user_id = $1 AND path = $2 AND NOT is_dir`,
		r.ownerID(ctx), rel, content)
	if err != nil {
		return fmt.Errorf("write entry %s: %w", rel, err)
	}
	if tag.RowsAffected() == 0 {
		var isDir bool
		err := r.pool.QueryRow(ctx,
			`SELECT is_dir FROM workspace_entries WHERE user_id = $1 AND path = $2`, r.ownerID(ctx), rel).Scan(&isDir)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("write entry %s: %w", rel, err)
		}
		return ErrInvalidPath // 目标是目录
	}
	return nil
}

// ensureParents 逐级补齐目标路径的祖先目录行(与文件实现的 MkdirAll 语义一致)。
func ensureParents(ctx context.Context, tx pgx.Tx, ownerID int64, rel string) error {
	segs := strings.Split(rel, "/")
	for i := 1; i < len(segs); i++ {
		dir := strings.Join(segs[:i], "/")
		if _, err := tx.Exec(ctx,
			`INSERT INTO workspace_entries (user_id, path, is_dir) VALUES ($1, $2, TRUE) ON CONFLICT (user_id, path) DO NOTHING`,
			ownerID, dir); err != nil {
			return fmt.Errorf("ensure parent %s: %w", dir, err)
		}
	}
	return nil
}

func (r *pgRepository) Create(ctx context.Context, rel string, isDir bool) error {
	ownerID := r.ownerID(ctx)
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("create entry %s: %w", rel, err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var exists bool
	if err := tx.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM workspace_entries WHERE user_id = $1 AND path = $2)`, ownerID, rel).Scan(&exists); err != nil {
		return fmt.Errorf("create entry %s: %w", rel, err)
	}
	if exists {
		return ErrExists
	}
	if err := ensureParents(ctx, tx, ownerID, rel); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx,
		`INSERT INTO workspace_entries (user_id, path, is_dir) VALUES ($1, $2, $3)`, ownerID, rel, isDir); err != nil {
		return fmt.Errorf("create entry %s: %w", rel, err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("create entry %s: %w", rel, err)
	}
	return nil
}

func (r *pgRepository) Rename(ctx context.Context, from, to string) error {
	ownerID := r.ownerID(ctx)
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("rename %s -> %s: %w", from, to, err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var isDir bool
	err = tx.QueryRow(ctx, `SELECT is_dir FROM workspace_entries WHERE user_id = $1 AND path = $2`, ownerID, from).Scan(&isDir)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("rename %s -> %s: %w", from, to, err)
	}
	var exists bool
	if err := tx.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM workspace_entries WHERE user_id = $1 AND path = $2)`, ownerID, to).Scan(&exists); err != nil {
		return fmt.Errorf("rename %s -> %s: %w", from, to, err)
	}
	if exists {
		return ErrExists
	}
	if err := ensureParents(ctx, tx, ownerID, to); err != nil {
		return err
	}
	if isDir {
		// 整棵子树跟随改名(substr 按字符计,兼容中文路径)
		if _, err := tx.Exec(ctx,
			`UPDATE workspace_entries
				 SET path = $3 || substr(path, char_length($2) + 1), updated_at = now()
				 WHERE user_id = $1 AND (path = $2 OR substr(path, 1, char_length($2) + 1) = $2 || '/')`,
			ownerID, from, to); err != nil {
			return fmt.Errorf("rename %s -> %s: %w", from, to, err)
		}
	} else {
		if _, err := tx.Exec(ctx,
			`UPDATE workspace_entries SET path = $3, updated_at = now() WHERE user_id = $1 AND path = $2`,
			ownerID, from, to); err != nil {
			return fmt.Errorf("rename %s -> %s: %w", from, to, err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("rename %s -> %s: %w", from, to, err)
	}
	return nil
}

func (r *pgRepository) Delete(ctx context.Context, rel string) error {
	tag, err := r.pool.Exec(ctx,
		`DELETE FROM workspace_entries
			 WHERE user_id = $1 AND (path = $2 OR substr(path, 1, char_length($2) + 1) = $2 || '/')`, r.ownerID(ctx), rel)
	if err != nil {
		return fmt.Errorf("delete entry %s: %w", rel, err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *pgRepository) Search(ctx context.Context, query string) ([]SearchResult, error) {
	lower := strings.ToLower(query)
	rows, err := r.pool.Query(ctx,
		`SELECT path, content FROM workspace_entries WHERE user_id = $1 AND NOT is_dir ORDER BY path`, r.ownerID(ctx))
	if err != nil {
		return nil, fmt.Errorf("search workspace: %w", err)
	}
	defer rows.Close()
	var results []SearchResult
	for rows.Next() {
		var p, content string
		if err := rows.Scan(&p, &content); err != nil {
			return nil, fmt.Errorf("scan workspace entry: %w", err)
		}
		if len(results) >= searchMaxFiles {
			break
		}
		name := path.Base(p)
		if !isEditable(name) || len(content) > maxFileSize {
			continue
		}
		var matches []SearchMatch
		for i, line := range strings.Split(content, "\n") {
			if len(matches) >= searchMaxMatches {
				break
			}
			if strings.Contains(strings.ToLower(line), lower) {
				matches = append(matches, SearchMatch{Line: i + 1, Text: clipLine(line, lower)})
			}
		}
		if len(matches) > 0 {
			results = append(results, SearchResult{Path: p, Name: name, Matches: matches})
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("search workspace: %w", err)
	}
	return results, nil
}

var _ Repository = (*pgRepository)(nil)
