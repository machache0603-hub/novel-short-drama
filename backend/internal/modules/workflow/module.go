// Package workflow 小说 → 分镜提示词的工作流编排模块:
// 工作流(DAG)定义的增删改查、无环校验、按依赖拓扑的异步执行引擎(分支并行、汇聚等待)、
// 共享记忆池与运行日志。AI 接入:.env 配置服务商后走真实接口,否则内置模拟执行。
// 持久化:配置 DATABASE_URL 时存 PostgreSQL,否则回落到 dataDir 下的 JSON 文件。
package workflow

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"

	"backend/internal/pkg/ctxutil"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Module 模块门面,模块对外的唯一入口。
type Module struct {
	svc *service
	h   *handler
}

// New 组装 workflow 模块。dataDir 为 JSON 持久化目录(pool 为 nil 时启用,
// 也是接入数据库后一次性导入旧数据的来源);platforms 为 .env 配置的平台文本 AI 服务商,
// videoPlatforms 为 .env 配置的平台视频服务商(VIDEO_PROVIDER_*);
// pool 非 nil 时全部数据(工作流、任务模板、用户模型)存 PostgreSQL;
// assets 为节点附件的内容来源,assetSink 为媒体产物(视频)写回资产库的出口,
// chars 为 {{角色:名字}} 引用的角色卡来源(均由 main.go 适配注入,可为 nil)。
func New(dataDir string, platforms []PlatformAI, videoPlatforms []PlatformVideo, logger *slog.Logger, pool *pgxpool.Pool, assets AssetReader, assetSink AssetWriter, chars CharacterReader, ownerIDs ...int64) (*Module, error) {
	legacyOwnerID := int64(1)
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		legacyOwnerID = ownerIDs[0]
	}
	fsRepo, err := newFSRepository(dataDir, legacyOwnerID)
	if err != nil {
		return nil, fmt.Errorf("init workflow module: %w", err)
	}

	var repo Repository = fsRepo
	var modelStore userModelStore = newFileUserModelStore(fsRepo.root, legacyOwnerID)
	var videoModelStore userVideoModelStore = newFileUserVideoModelStore(fsRepo.root)
	var templates templateStore
	if pool != nil {
		repo = newPGRepository(pool, legacyOwnerID)
		modelStore = newPGUserModelStore(pool, legacyOwnerID)
		videoModelStore = newPGUserVideoModelStore(pool)
		templates = newPGTemplateStore(pool, legacyOwnerID)
		if err := importLegacyData(fsRepo, pool, logger, legacyOwnerID); err != nil {
			return nil, fmt.Errorf("init workflow module: %w", err)
		}
	} else {
		fileTpls, err := newFileTemplateStore(fsRepo.root, legacyOwnerID)
		if err != nil {
			return nil, fmt.Errorf("init workflow module: %w", err)
		}
		templates = fileTpls
	}

	registry, err := newModelRegistry(modelStore, platforms)
	if err != nil {
		return nil, fmt.Errorf("init workflow module: %w", err)
	}
	videoRegistry, err := newVideoModelRegistry(videoModelStore, videoPlatforms)
	if err != nil {
		return nil, fmt.Errorf("init workflow module: %w", err)
	}
	svc := newService(repo, registry, videoRegistry, templates, nil, assets, assetSink, chars, logger)
	return &Module{svc: svc, h: &handler{svc: svc}}, nil
}

// importLegacyData 接入数据库后的一次性迁移:对应表为空且本地存在旧 JSON 数据时,
// 把工作流、任务模板与用户模型导入 PostgreSQL(不删除原文件,便于回退)。
func importLegacyData(fsRepo *fsRepository, pool *pgxpool.Pool, logger *slog.Logger, ownerID int64) error {
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: ownerID, Role: "admin"})

	var wfCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM workflows WHERE user_id = $1`, ownerID).Scan(&wfCount); err != nil {
		return fmt.Errorf("count workflows: %w", err)
	}
	if wfCount == 0 {
		files, err := fsRepo.List(ctx)
		if err != nil {
			return fmt.Errorf("import legacy workflows: %w", err)
		}
		pgRepo := newPGRepository(pool, ownerID)
		for _, f := range files {
			if err := pgRepo.Store(ctx, f); err != nil {
				return fmt.Errorf("import legacy workflow %s: %w", f.Workflow.ID, err)
			}
		}
		if len(files) > 0 {
			logger.Info("已从 JSON 文件导入工作流到 PostgreSQL", slog.Int("count", len(files)))
		}
	}

	var tplCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM workflow_templates WHERE user_id = $1`, ownerID).Scan(&tplCount); err != nil {
		return fmt.Errorf("count templates: %w", err)
	}
	if tplCount == 0 {
		fileTpls, err := newFileTemplateStore(fsRepo.root, ownerID)
		if err != nil {
			return fmt.Errorf("import legacy templates: %w", err)
		}
		items, _ := fileTpls.List(ownerID)
		pgTpls := newPGTemplateStore(pool, ownerID)
		for _, t := range items {
			if err := pgTpls.insert(ownerID, t); err != nil {
				return fmt.Errorf("import legacy template %s: %w", t.ID, err)
			}
		}
		if len(items) > 0 {
			logger.Info("已从 JSON 文件导入任务模板到 PostgreSQL", slog.Int("count", len(items)))
		}
	}

	var umCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM user_models WHERE user_id = $1`, ownerID).Scan(&umCount); err != nil {
		return fmt.Errorf("count user models: %w", err)
	}
	if umCount == 0 {
		users, err := newFileUserModelStore(fsRepo.root, ownerID).Load()
		if err != nil {
			return fmt.Errorf("import legacy user models: %w", err)
		}
		if len(users) > 0 {
			if err := newPGUserModelStore(pool, ownerID).Save(ownerID, users); err != nil {
				return fmt.Errorf("import legacy user models: %w", err)
			}
			logger.Info("已从 JSON 文件导入用户模型到 PostgreSQL", slog.Int("count", len(users)))
		}
	}

	var vmCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM user_video_models`).Scan(&vmCount); err != nil {
		return fmt.Errorf("count user video models: %w", err)
	}
	if vmCount == 0 {
		users, err := newFileUserVideoModelStore(fsRepo.root).Load()
		if err != nil {
			return fmt.Errorf("import legacy user video models: %w", err)
		}
		owners := map[int64]bool{}
		for i := range users {
			if users[i].OwnerID == 0 {
				users[i].OwnerID = ownerID
			}
			owners[users[i].OwnerID] = true
		}
		store := newPGUserVideoModelStore(pool)
		for o := range owners {
			if err := store.Save(o, users); err != nil {
				return fmt.Errorf("import legacy user video models: %w", err)
			}
		}
		if len(users) > 0 {
			logger.Info("已从 JSON 文件导入用户视频模型到 PostgreSQL", slog.Int("count", len(users)))
		}
	}

	return nil
}

// Service 暴露给其他模块的能力入口。
func (m *Module) Service() Service { return m.svc }

// RegisterRoutes 注册本模块全部路由。
func (m *Module) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/workflows", m.h.list)
	mux.HandleFunc("POST /api/workflows", m.h.create)
	mux.HandleFunc("POST /api/workflows/assist", m.h.assist)
	mux.HandleFunc("GET /api/workflows/models", m.h.models)
	mux.HandleFunc("POST /api/workflows/models", m.h.createModel)
	mux.HandleFunc("PUT /api/workflows/models/{modelId}", m.h.updateModel)
	mux.HandleFunc("DELETE /api/workflows/models/{modelId}", m.h.deleteModel)
	mux.HandleFunc("GET /api/workflows/video-models", m.h.videoModels)
	mux.HandleFunc("POST /api/workflows/video-models", m.h.createVideoModel)
	mux.HandleFunc("PUT /api/workflows/video-models/{modelId}", m.h.updateVideoModel)
	mux.HandleFunc("DELETE /api/workflows/video-models/{modelId}", m.h.deleteVideoModel)
	mux.HandleFunc("GET /api/workflows/templates", m.h.templates)
	mux.HandleFunc("POST /api/workflows/templates", m.h.createTemplate)
	mux.HandleFunc("DELETE /api/workflows/templates/{tplId}", m.h.deleteTemplate)
	mux.HandleFunc("GET /api/workflows/{id}", m.h.get)
	mux.HandleFunc("PUT /api/workflows/{id}", m.h.save)
	mux.HandleFunc("DELETE /api/workflows/{id}", m.h.remove)
	mux.HandleFunc("POST /api/workflows/{id}/run", m.h.run)
	mux.HandleFunc("GET /api/workflows/{id}/history", m.h.runHistory)
	// 注:记忆池路由不能用 PUT/DELETE {id}/memory 形态,会与 models/{modelId} 等通配冲突
	mux.HandleFunc("POST /api/workflows/{id}/memory", m.h.upsertMemory)
	mux.HandleFunc("DELETE /api/workflows/{id}/memory/{key}", m.h.deleteMemory)
	mux.HandleFunc("GET /api/workflows/{id}/runs/{runId}", m.h.runStatus)
	mux.HandleFunc("POST /api/workflows/{id}/runs/{runId}/stop", m.h.stopRun)
}
