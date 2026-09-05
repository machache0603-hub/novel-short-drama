// Package workspace 服务器端工作区文件管理模块:
// 目录树、文件读写、新建、重命名、删除与跨文件搜索。
// 持久化:配置 DATABASE_URL 时存 PostgreSQL(workspace_entries 表,
// 首次启动自动从旧的本地文件导入),留空回落到服务器本地文件系统(WORKSPACE_ROOT)。
package workspace

import (
	"context"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Module 模块门面,模块对外的唯一入口。
type Module struct {
	svc *service
	h   *handler
}

// New 组装 workspace 模块。root 为本地工作区根目录(pool 为 nil 时启用,
// 也是接入数据库后一次性导入旧文件的来源);pool 非 nil 时存 PostgreSQL。
func New(root string, logger *slog.Logger, pool *pgxpool.Pool, ownerIDs ...int64) (*Module, error) {
	legacyOwnerID := int64(1)
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		legacyOwnerID = ownerIDs[0]
	}
	fsRepo, err := newFSRepository(root, legacyOwnerID)
	if err != nil {
		return nil, fmt.Errorf("init workspace module: %w", err)
	}
	var repo Repository = fsRepo
	if pool != nil {
		repo = newPGRepository(pool, legacyOwnerID)
		if err := importLegacyFiles(fsRepo, pool, logger, legacyOwnerID); err != nil {
			return nil, fmt.Errorf("init workspace module: %w", err)
		}
	}
	svc := newService(repo, logger)
	return &Module{svc: svc, h: &handler{svc: svc}}, nil
}

// importLegacyFiles 接入数据库后的一次性迁移:workspace_entries 表为空时,
// 把本地工作区的目录与可编辑文件导入 PostgreSQL(不删除原文件,便于回退)。
func importLegacyFiles(fsRepo *fsRepository, pool *pgxpool.Pool, logger *slog.Logger, ownerID int64) error {
	ctx := context.Background()
	var count int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM workspace_entries WHERE user_id = $1`, ownerID).Scan(&count); err != nil {
		return fmt.Errorf("count workspace entries: %w", err)
	}
	if count > 0 {
		return nil
	}

	imported := 0
	err := filepath.WalkDir(fsRepo.root, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if p == fsRepo.root {
			return nil
		}
		name := d.Name()
		if strings.HasPrefix(name, ".") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		rel, err := filepath.Rel(fsRepo.root, p)
		if err != nil {
			return nil
		}
		rel = filepath.ToSlash(rel)
		if d.IsDir() {
			_, err := pool.Exec(ctx,
				`INSERT INTO workspace_entries (user_id, path, is_dir) VALUES ($1, $2, TRUE) ON CONFLICT (user_id, path) DO NOTHING`, ownerID, rel)
			if err != nil {
				return fmt.Errorf("import dir %s: %w", rel, err)
			}
			imported++
			return nil
		}
		if !isEditable(name) {
			return nil
		}
		info, err := d.Info()
		if err != nil || info.Size() > maxFileSize {
			return nil
		}
		content, err := os.ReadFile(p)
		if err != nil {
			return nil
		}
		if _, err := pool.Exec(ctx,
			`INSERT INTO workspace_entries (user_id, path, is_dir, content) VALUES ($1, $2, FALSE, $3)
				 ON CONFLICT (user_id, path) DO NOTHING`, ownerID, rel, string(content)); err != nil {
			return fmt.Errorf("import file %s: %w", rel, err)
		}
		imported++
		return nil
	})
	if err != nil {
		return fmt.Errorf("import legacy workspace: %w", err)
	}
	if imported > 0 {
		logger.Info("已从本地文件导入工作区到 PostgreSQL", slog.Int("count", imported))
	}
	return nil
}

// Service 暴露给其他模块的能力入口。
func (m *Module) Service() Service { return m.svc }

// RegisterRoutes 注册本模块全部路由。
func (m *Module) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/workspace/tree", m.h.tree)
	mux.HandleFunc("GET /api/workspace/file", m.h.readFile)
	mux.HandleFunc("PUT /api/workspace/file", m.h.saveFile)
	mux.HandleFunc("POST /api/workspace/entries", m.h.create)
	mux.HandleFunc("DELETE /api/workspace/entries", m.h.remove)
	mux.HandleFunc("POST /api/workspace/entries/rename", m.h.rename)
	mux.HandleFunc("GET /api/workspace/search", m.h.search)
}
