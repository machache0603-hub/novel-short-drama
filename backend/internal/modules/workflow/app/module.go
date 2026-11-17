// Package workflow 小说 → 分镜提示词的工作流编排模块:
// 工作流(DAG)定义的增删改查、无环校验、按依赖拓扑的异步执行引擎(分支并行、汇聚等待)、
// 共享记忆池与运行日志。AI 接入:.env 配置服务商后走真实接口,否则内置模拟执行。
// 持久化:配置 DATABASE_URL 时存 PostgreSQL,否则回落到 dataDir 下的 JSON 文件。
package app

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"path/filepath"
	"sort"

	"backend/internal/modules/workflow/execution"
	workflowhttp "backend/internal/modules/workflow/http"
	"backend/internal/modules/workflow/providers/ai"
	"backend/internal/modules/workflow/repository"

	"backend/internal/database"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/netguard"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Module 模块门面,模块对外的唯一入口。
type Module struct {
	svc     *service
	h       *workflowhttp.Handler
	example *repository.ExampleStore
}

// New 组装 workflow 模块。dataDir 为 JSON 持久化目录(pool 为 nil 时启用,
// 也是接入数据库后一次性导入旧数据的来源);platforms 为 .env 配置的平台文本 AI 服务商,
// videoPlatforms 为 .env 配置的平台视频服务商(VIDEO_PROVIDER_*);
// pool 非 nil 时全部数据(工作流、任务模板、用户模型)存 PostgreSQL;
// assets 为节点附件的内容来源,assetSink 为媒体产物(视频)写回资产库的出口,
// chars 为 {{角色:名字}} 引用的角色卡来源(均由 main.go 适配注入,可为 nil)。
func New(dataDir string, platforms []PlatformAI, videoPlatforms []PlatformVideo, videoResolver netguard.Resolver, logger *slog.Logger, pool *pgxpool.Pool, assets AssetReader, assetSink AssetWriter, chars CharacterReader, limits RunLimitsDTO, ownerIDs ...int64) (*Module, error) {
	legacyOwnerID := int64(1)
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		legacyOwnerID = ownerIDs[0]
	}
	fsRepo, err := newFSRepository(dataDir, legacyOwnerID)
	if err != nil {
		return nil, fmt.Errorf("init workflow module: %w", err)
	}

	var repo Repository = fsRepo
	var modelStore userModelStore = newFileUserModelStore(fsRepo.Root(), legacyOwnerID)
	var videoModelStore userVideoModelStore = newFileUserVideoModelStore(fsRepo.Root())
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
		fileTpls, err := newFileTemplateStore(fsRepo.Root(), legacyOwnerID)
		if err != nil {
			return nil, fmt.Errorf("init workflow module: %w", err)
		}
		templates = fileTpls
	}

	registry, err := newModelRegistry(modelStore, platforms)
	if err != nil {
		return nil, fmt.Errorf("init workflow module: %w", err)
	}
	textRegistry := &textProviderRegistry{
		catalog:      ai.NewModelCatalog(nil),
		managedStore: &textProviderStore{Path: filepath.Join(fsRepo.Root(), "platform-text-providers.json"), Pool: pool},
		models:       registry,
	}
	textRegistry.managed, err = textRegistry.managedStore.Load(context.Background())
	if err != nil {
		return nil, fmt.Errorf("load text providers: %w", err)
	}
	textRegistry.syncModelsLocked()
	videoRegistry, err := newVideoModelRegistry(videoModelStore, videoPlatforms, videoResolver)
	if err != nil {
		return nil, fmt.Errorf("init workflow module: %w", err)
	}
	videoRegistry.managedStore = &videoProviderStore{Path: filepath.Join(fsRepo.Root(), "platform-video-providers.json"), Pool: pool}
	videoRegistry.managed, err = videoRegistry.managedStore.Load(context.Background())
	if err != nil {
		return nil, fmt.Errorf("load video providers: %w", err)
	}
	svc := newService(repo, registry, videoRegistry, templates, nil, assets, assetSink, chars, logger)
	svc.taskDefaults = repository.NewTaskDefaultsStore(filepath.Join(fsRepo.Root(), "task-defaults"), pool)
	svc.browserVideos = repository.NewBrowserVideoStore(filepath.Join(fsRepo.Root(), "browser-video"), pool)
	svc.canvasVideos = repository.NewCanvasVideoStore(filepath.Join(fsRepo.Root(), "canvas-video"), pool)
	svc.imageDownloadCacheRoot = filepath.Join(fsRepo.Root(), "image-download-cache")
	svc.imageDeliveries, err = repository.NewImageDeliveryStore(context.Background(), filepath.Join(fsRepo.Root(), "image-deliveries"), pool)
	if err != nil {
		return nil, fmt.Errorf("init image deliveries: %w", err)
	}
	pending, err := svc.imageDeliveries.List(context.Background())
	if err != nil {
		return nil, fmt.Errorf("load image deliveries: %w", err)
	}
	resumableUsage := []string{}
	svc.resumableImageCharges = map[string]int64{}
	for _, r := range pending {
		resumableUsage = append(resumableUsage, r.UsageID)
		svc.resumableImageCharges[r.ID] = r.OwnerID
	}
	svc.imageSubmissions, err = repository.NewImageSubmissionStore(context.Background(), filepath.Join(fsRepo.Root(), "image-submissions"), pool)
	if err != nil {
		return nil, fmt.Errorf("init image submissions: %w", err)
	}
	submissions, err := svc.imageSubmissions.List(context.Background())
	if err != nil {
		return nil, fmt.Errorf("load image submissions: %w", err)
	}
	for _, r := range submissions {
		resumableUsage = append(resumableUsage, r.Delivery.UsageID)
		svc.resumableImageCharges[r.Delivery.ID] = r.Delivery.OwnerID
	}
	browserStates, err := svc.browserVideos.List(context.Background())
	if err != nil {
		return nil, fmt.Errorf("load browser jobs: %w", err)
	}
	for owner, state := range browserStates {
		for _, job := range state.Jobs {
			if browserPending(job) {
				resumableUsage = append(resumableUsage, browserUsageID(browserJobOwner(owner, job), job.ID))
				if job.Pool && job.Billing != nil {
					svc.resumableImageCharges[job.ID] = job.OwnerID
				}
			}
		}
	}
	canvasStates, err := svc.canvasVideos.List(context.Background())
	if err != nil {
		return nil, fmt.Errorf("load canvas protocol jobs: %w", err)
	}
	for owner, state := range canvasStates {
		for _, job := range state.Jobs {
			if canvasPending(job) {
				resumableUsage = append(resumableUsage, "ur_canvas_"+browserHash(fmt.Sprintf("%d:%s", owner, job.ID))[:32])
			}
		}
	}
	svc.usage, err = repository.NewUsageStore(context.Background(), filepath.Join(fsRepo.Root(), "usage-records"), pool, resumableUsage...)
	if err != nil {
		return nil, fmt.Errorf("init usage records: %w", err)
	}
	if err := svc.reconcileBrowserUsage(context.Background()); err != nil {
		return nil, fmt.Errorf("recover browser usage records: %w", err)
	}

	svc.textProviders = textRegistry
	svc.imageModels = &imageModelRegistry{managedStore: &imageProviderStore{Path: filepath.Join(fsRepo.Root(), "platform-image-providers.json"), Pool: pool}}
	svc.imageModels.managed, err = svc.imageModels.managedStore.Load(context.Background())
	if err != nil {
		return nil, fmt.Errorf("load image providers: %w", err)
	}
	svc.routes = &routeRegistry{Path: filepath.Join(fsRepo.Root(), "model-routes.json"), Pool: pool}
	if err = svc.routes.Load(context.Background()); err != nil {
		return nil, fmt.Errorf("load model routes: %w", err)
	}
	svc.videoModels.routes = svc.routes
	svc.slots = newExecutionSlots(limits)
	svc.slots.EnableResourceLimits(execution.HostResources)
	if logger != nil {
		logger.Info("workflow resource queue enabled", "initialServerLimit", svc.slots.ServerLimit())
	}
	initialLimits, _ := svc.slots.Snapshot()
	svc.concurrencyDefaults = ConcurrencySettingsDTO{PerUser: initialLimits.PerUser, PerProvider: initialLimits.PerProvider}
	svc.concurrencyStore = &repository.ConcurrencyStore{Path: filepath.Join(fsRepo.Root(), "concurrency-settings.json"), Pool: pool}
	if _, err = svc.loadConcurrency(context.Background()); err != nil {
		return nil, fmt.Errorf("init workflow concurrency: %w", err)
	}
	svc.userConcurrencyStore = &repository.UserConcurrencyStore{Path: filepath.Join(fsRepo.Root(), "user-concurrency.json"), Pool: pool}
	if err = svc.loadUserConcurrency(context.Background()); err != nil {
		return nil, fmt.Errorf("init user concurrency: %w", err)
	}
	if err = svc.importUsageHistory(context.Background(), fsRepo, pool); err != nil {
		return nil, fmt.Errorf("import usage history: %w", err)
	}
	svc.videoLinks = newVideoAssetLinks(assets)
	if pool != nil {
		svc.withTx = database.NewTxManager(pool).WithTx
	}
	owners := make([]int64, 0, len(canvasStates))
	for owner := range canvasStates {
		owners = append(owners, owner)
	}
	sort.Slice(owners, func(a, b int) bool { return owners[a] < owners[b] })
	for _, owner := range owners {
		svc.enqueueCanvasUsage(owner, canvasStates[owner])
	}
	return &Module{svc: svc, h: workflowhttp.NewHandler(svc), example: &repository.ExampleStore{Path: filepath.Join(fsRepo.Root(), "example-canvas.json"), Pool: pool}}, nil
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
		fileTpls, err := newFileTemplateStore(fsRepo.Root(), ownerID)
		if err != nil {
			return fmt.Errorf("import legacy templates: %w", err)
		}
		items, _ := fileTpls.List(ownerID)
		pgTpls := newPGTemplateStore(pool, ownerID)
		for _, t := range items {
			if err := pgTpls.Insert(ownerID, t); err != nil {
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
		users, err := newFileUserModelStore(fsRepo.Root(), ownerID).Load()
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
		users, err := newFileUserVideoModelStore(fsRepo.Root()).Load()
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
	m.h.RegisterRoutes(mux)
	m.h.RegisterBrowserRoutes(mux)
	m.h.RegisterCanvasVideoRoutes(mux)
	m.registerExampleRoutes(mux)
}

func (m *Module) RegisterBrowserWorkerRoutes(mux *http.ServeMux) {
	m.h.RegisterBrowserWorkerRoutes(mux)
	m.h.RegisterCanvasVideoWorkerRoutes(mux)
}

// SetTextMaxOutputTokens configures the OpenAI-compatible request budget before serving.
func (m *Module) SetTextMaxOutputTokens(limit int) { m.svc.textMaxOutputTokens = limit }

// SetBilling injects the wallet-facing billing sink at composition time.
func (m *Module) SetBilling(b Billing) {
	m.svc.billing = b
	deliveryPriority := m.svc.resumeImageDeliveries()
	m.svc.resumeImageSubmissions(deliveryPriority)
	// 持久下载与上游提交已重新登记；此后才把“无 worker 且无持久记录”视为中断证据。
	m.svc.imageRecoveryReady.Store(true)
	m.svc.resumeBrowserPool()
	m.svc.resumeVideoBatches()
}

// ResumableImageCharge is consulted once during wallet startup reconciliation.
// A durable upstream task or local delivery protects its charge from restart refunds.
func (m *Module) ResumableImageCharge(userID int64, id string) bool {
	return m.svc.resumableImageCharges[id] == userID && userID > 0
}

func (m *Module) CloseImageDeliveries(ctx context.Context) error {
	m.svc.imageDeliveryLifecycle.Lock()
	m.svc.imageDeliveryClosing = true
	m.svc.imageDeliveryCancel()
	m.svc.imageDeliveryLifecycle.Unlock()
	done := make(chan struct{})
	go func() { m.svc.imageDeliveryWG.Wait(); close(done) }()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
