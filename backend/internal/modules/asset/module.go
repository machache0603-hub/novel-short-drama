// Package asset 素材资产管理模块:目录(可嵌套)+ 文件(图片/音频/视频等)+ 标签,
// 支持多文件与保留层级的文件夹上传、按类型/标签/文件名筛选、Range 拉流预览。
// 持久化:配置 DATABASE_URL 时存 PostgreSQL(assets 表,内容 BYTEA),
// 留空回落到本地文件系统(ASSET_DATA 目录 + 隐藏 meta 文件存标签)。
package asset

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"path/filepath"

	"backend/internal/pkg/objectstore"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Module 模块门面,模块对外的唯一入口。
type Module struct {
	svc *service
	h   *handler
}

// New 组装 asset 模块。dataDir 为文件系统回落的根目录(pool 为 nil 时启用);
// pool 非 nil 时全部数据存 PostgreSQL。
func New(dataDir string, pool *pgxpool.Pool, ownerIDs ...int64) (*Module, error) {
	return newModule(dataDir, pool, nil, ownerIDs...)
}

// NewWithObjectStore keeps metadata private and preserves the original
// repository only as a source for unmigrated assets.
func NewWithObjectStore(dataDir string, pool *pgxpool.Pool, objects objectstore.Store, ownerIDs ...int64) (*Module, error) {
	return newModule(dataDir, pool, objects, ownerIDs...)
}

func newModule(dataDir string, pool *pgxpool.Pool, objects objectstore.Store, ownerIDs ...int64) (*Module, error) {
	legacyOwnerID := int64(1)
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		legacyOwnerID = ownerIDs[0]
	}
	var repo Repository
	if pool != nil {
		repo = newPGRepository(pool, legacyOwnerID)
	} else {
		fsRepo, err := newFSRepository(dataDir, legacyOwnerID)
		if err != nil {
			return nil, fmt.Errorf("init asset module: %w", err)
		}
		repo = fsRepo
	}
	var catalogs catalogStore
	if pool != nil {
		catalogs = &pgCatalogStore{pool: pool}
	} else if objects != nil {
		store, err := newFileCatalogStore(dataDir)
		if err != nil {
			return nil, err
		}
		catalogs = store
	} else if _, err := os.Stat(filepath.Join(dataDir, ".oss-assets-v1")); err == nil {
		catalogs = &fileCatalogStore{root: filepath.Join(dataDir, ".oss-assets-v1")}
	}
	if catalogs != nil {
		ctx := context.Background()
		owners, err := catalogs.Owners(ctx)
		if err != nil {
			return nil, err
		}
		if objects == nil && len(owners) > 0 {
			return nil, fmt.Errorf("OSS asset catalog exists: keep ASSET_STORAGE=oss to avoid exposing stale local assets")
		}
		for _, owner := range owners {
			c, _, err := catalogs.Load(ctx, owner)
			if err != nil {
				return nil, err
			}
			if objects != nil && c.Store != objects.Identity() {
				return nil, fmt.Errorf("OSS target differs from the existing asset catalog; restore its Bucket/Region/Prefix configuration")
			}
		}
	}
	if objects != nil {
		repo = &objectRepository{legacy: repo, catalogs: catalogs, objects: objects, uploadGate: make(chan struct{}, 2)}
	}
	svc := newService(repo)
	svc.derived = newDerivativeStore(dataDir)
	return &Module{svc: svc, h: &handler{svc: svc, uploadGate: make(chan struct{}, 1)}}, nil
}

// Service 暴露给其他模块的能力入口。
func (m *Module) Service() Service { return m.svc }

// RegisterRoutes 注册本模块全部路由。
func (m *Module) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/assets/media-manifest", m.h.mediaManifest)
	mux.HandleFunc("GET /api/assets/{id}/identity", m.h.mediaIdentity)
	mux.HandleFunc("GET /api/assets/download-states", m.h.downloadStates)
	mux.HandleFunc("PUT /api/assets/{id}/download-state", m.h.markDownloaded)
	mux.HandleFunc("GET /api/assets/tree", m.h.tree)
	mux.HandleFunc("GET /api/assets", m.h.list)
	mux.HandleFunc("GET /api/assets/tags", m.h.tags)
	mux.HandleFunc("POST /api/assets/dirs", m.h.createDir)
	mux.HandleFunc("PUT /api/assets/dirs", m.h.renameDir)
	mux.HandleFunc("DELETE /api/assets/dirs", m.h.deleteDir)
	mux.HandleFunc("POST /api/assets/upload", m.h.upload)
	mux.HandleFunc("GET /api/assets/{id}/raw", m.h.raw)
	mux.HandleFunc("GET /api/assets/{id}/preview", m.h.preview)
	mux.HandleFunc("POST /api/assets/reorder", m.h.reorder)
	mux.HandleFunc("POST /api/assets/{id}/copy", m.h.copy)
	mux.HandleFunc("POST /api/assets/{id}/move", m.h.move)
	mux.HandleFunc("PUT /api/assets/{id}", m.h.update)
	mux.HandleFunc("DELETE /api/assets/{id}", m.h.remove)
}
