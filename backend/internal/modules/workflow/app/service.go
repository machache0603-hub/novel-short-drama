package app

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/domain/contracts"
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	doubaoweb "backend/internal/modules/workflow/internal/task/video/doubao_web"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/browserhost"
	"backend/internal/pkg/ctxutil"
)

// Billing is the workflow-facing billing contract. The implementation is
// injected by the composition root and lives outside the workflow module.
type Billing = contracts.Billing

// AssetFile 附件文件内容(消费者定义接口的返回载体,避免依赖 asset 包的类型)。
type AssetFile struct {
	Name string
	Mime string
	Data []byte
}

// AssetReader 资产读取能力:workflow 需要按 id 取资产库文件内容,但不 import asset 模块,
// 由 main.go 组装时把 asset 模块的 Service 适配后注入;为 nil 时附件在运行时跳过并记日志。
type AssetReader interface {
	ReadAsset(ctx context.Context, id string) (AssetFile, error)
}

// AssetWriter 资产写入能力:视频生成等媒体产物写回资产库,返回新资产 id 和实际保存的文件名（含重名序号）。
// 与 AssetReader 同为消费者定义接口,main.go 适配注入;为 nil 时媒体节点运行失败并记日志。
type AssetWriter interface {
	SaveAsset(ctx context.Context, dir, name string, data []byte) (id, savedName string, err error)
}

// CharacterCard 供 {{角色:名字}} 引用展开的角色卡摘要(避免依赖 preset 包的类型)。
type CharacterCard struct {
	Name           string
	Aliases        []string
	Description    string
	PrimaryAssetID string   // 主形象的资产 id;无形象为空串
	Relations      []string // 与其他角色的关系摘要(如「苏晨是林晚照的父亲,林晚照是苏晨的女儿」)
}

// CharacterReader 角色卡读取能力:按名字或别名取角色卡,workflow 不 import preset 模块,
// 由 main.go 组装时适配注入;为 nil 时角色引用保留原文并记日志。
type CharacterReader interface {
	CharacterCard(ctx context.Context, name string) (CharacterCard, error)
}

// Repository 持久化接口,接口定义在使用方,由本模块的文件系统实现满足。
type Repository interface {
	List(ctx context.Context) ([]workflowFile, error)
	Load(ctx context.Context, id string) (workflowFile, error)
	Store(ctx context.Context, f workflowFile) error
}

// Service 工作流模块对外能力。
type Service interface {
	TrashedWorkflows(context.Context) ([]domain.TrashedWorkflow, error)
	TrashWorkflow(context.Context, string) error
	RestoreWorkflow(context.Context, string) (domain.WorkflowListItem, error)
	VideoBatch(context.Context, string) (*domain.VideoBatchDTO, error)
	SubmitVideoBatch(context.Context, string, domain.VideoBatchRequest) (*domain.VideoBatchDTO, error)
	ControlVideoBatch(context.Context, string, domain.VideoBatchAction) (*domain.VideoBatchDTO, error)
	TaskDefaults(context.Context) (domain.TaskDefaultsDTO, error)
	SaveTaskDefaults(context.Context, domain.TaskDefaultsDTO) (domain.TaskDefaultsDTO, error)
	ConcurrencySettings(context.Context) (ConcurrencySettingsDTO, error)
	UpdateConcurrencySettings(context.Context, ConcurrencySettingsDTO) (ConcurrencySettingsDTO, error)
	ImageModels(ctx context.Context) (ImageModelsDTO, error)
	GenerateImage(ctx context.Context, id, nodeID string) error
	ImageGeneration(ctx context.Context, id, nodeID string) (NodeDTO, error)
	PauseImageGeneration(context.Context, string, string, string) (NodeDTO, error)
	ResumeImageGeneration(context.Context, string, string, string) (NodeDTO, error)
	List(ctx context.Context) ([]WorkflowListItem, error)
	Create(ctx context.Context, name string) (WorkflowDetail, error)
	Get(ctx context.Context, id string) (WorkflowDetail, error)
	GetPreview(ctx context.Context, id string) (WorkflowDetail, error)
	GetCanvas(context.Context, string) (WorkflowDetail, error)
	ResultDetail(context.Context, string, string, string) (NodeDTO, error)
	RunPreview(ctx context.Context, id, runID string) (RunDTO, error)
	RunOutputs(ctx context.Context, id, runID string, nodes []string) (map[string]NodeRunDTO, error)
	RunSummaries(ctx context.Context, id string) ([]RunSummaryDTO, error)
	Save(ctx context.Context, id string, req SaveReq) error
	SaveCanvas(context.Context, string, SaveReq) (domain.CanvasSaveResult, error)
	StartRun(ctx context.Context, id, from, mode string) (string, error)
	RetryBrowserVideo(context.Context, string, string) (string, error)
	RunStatus(ctx context.Context, id, runID string) (RunDTO, error)
	VideoRuns(context.Context, string) ([]RunDTO, error)
	RunUpdates(ctx context.Context, id, runID string, since uint64) (RunUpdateDTO, error)
	WatchBrowserRun(context.Context, string, string) (<-chan struct{}, func(), error)
	StopRun(ctx context.Context, id, runID string) error
	RunHistory(ctx context.Context, id string) ([]RunDTO, error)
	Assist(ctx context.Context, req AssistReq) (AssistResp, error)
	Models(ctx context.Context) ([]ModelDTO, error)
	CreateModel(ctx context.Context, req UserModelReq) (ModelDTO, error)
	UpdateModel(ctx context.Context, id string, req UserModelReq) (ModelDTO, error)
	DeleteModel(ctx context.Context, id string) error
	VideoModels(ctx context.Context) (VideoModelsResp, error)
	CreateVideoModel(ctx context.Context, req UserVideoModelReq) (VideoModelDTO, error)
	UpdateVideoModel(ctx context.Context, id string, req UserVideoModelReq) (VideoModelDTO, error)
	DeleteVideoModel(ctx context.Context, id string) error
	Templates(ctx context.Context) ([]TemplateDTO, error)
	CreateTemplate(ctx context.Context, req TemplateReq) (TemplateDTO, error)
	DeleteTemplate(ctx context.Context, id string) error
}

type service struct {
	retailPricing             RetailPriceSource
	nodeSubmissionActive      sync.Map
	nodeVideoPrepareSlots     chan struct{}
	nodeImagePrepareSlots     chan struct{}
	imageRecoveryReady        atomic.Bool // 启动恢复已登记全部持久图片任务后才可判定孤立任务
	canvasAccounts            sync.Map
	canvasTimingSequence      atomic.Uint64
	canvasUsageSync           canvasUsageSynchronizer
	canvasVideos              *repository.CanvasVideoStore
	batchWorkers              sync.Map
	batchUser                 func(context.Context, int64) (ctxutil.User, error)
	textMaxOutputTokens       int
	browserHostMu             sync.Mutex
	browserHost               *browserhost.Client
	browserMu                 sync.Mutex
	browserPrepareInitialized bool
	browserPrepareLeases      map[string]browserPrepareLease
	browserEvents             browserRunEvents
	browserVideos             *repository.BrowserVideoStore
	browserUploads            map[string]bool
	browserUploadPreparing    map[string]bool
	browserUploadBytes        int64
	browserMemoryChanged      chan struct{}
	browserUploader           *doubaoweb.Uploader
	browserImageSlots         chan struct{}
	browserUpload             func(context.Context, doubaoweb.Ticket, string, []byte) error
	taskDefaults              *repository.TaskDefaultsStore
	imageSubmissions          *repository.ImageSubmissionStore
	imageResumeTask           func(context.Context, contract.ImageTaskSubmission) (imagegen.MediaDTO, error)
	imageDeliveries           *repository.ImageDeliveryStore
	imageDeliveryCtx          context.Context
	imageDeliveryCancel       context.CancelFunc
	imageDeliveryWG           sync.WaitGroup
	imageDeliveryLifecycle    sync.Mutex
	imageDeliveryClosing      bool
	imageRecoveryLocks        sync.Map
	imageDownload             func(context.Context, domain.ImageDeliverySource) (imagegen.MediaDTO, error)
	imageDeliveryDelay        time.Duration
	imageDownloadSlots        chan struct{}
	imageDownloadCacheRoot    string
	resumableImageCharges     map[string]int64
	usage                     *repository.UsageStore
	canvasSaveUsage           canvasSaveUsageLimiter
	concurrencyMu             sync.Mutex
	concurrencyStore          concurrencyRepository
	concurrencyDefaults       ConcurrencySettingsDTO
	userConcurrencyStore      userConcurrencyRepository
	userConcurrency           map[int64]domain.UserConcurrencyOverride
	requireExistingUser       func(context.Context, int64) error
	routes                    *routeRegistry
	billing                   Billing
	imageFactory              imageGeneratorFactory
	imageModels               *imageModelRegistry
	imageJobs                 sync.Map
	imageQueue                sync.Map // generation ID -> immutable live queue counts
	imageControls             sync.Map // immutable job ID -> *imageJobControl
	videoLinks                *videoAssetLinks
	withTx                    func(context.Context, func(context.Context) error) error
	slots                     *executionSlots
	repo                      Repository
	models                    *modelRegistry
	textProviders             *textProviderRegistry
	videoModels               *videoModelRegistry
	templates                 templateStore
	resolve                   func(ref string) AIProvider     // 按节点模型引用解析执行器(可在测试中替换)
	resolveVideo              func(ref string) videoGenerator // 按节点视频模型引用解析执行器(可在测试中替换)
	assets                    AssetReader                     // 附件内容来源(可为 nil,此时附件运行时跳过)
	assetSink                 AssetWriter                     // 媒体产物写回资产库(可为 nil,此时媒体节点运行失败)
	chars                     CharacterReader                 // 角色卡来源(可为 nil,此时 {{角色:名字}} 引用保留原文)
	logger                    *slog.Logger

	mu   sync.Mutex
	runs map[string]*liveRun // runID → 运行中/刚结束的运行

	// 同一工作流的 Load→修改→Store 串行化；不同用户/工作流不互相等待。
	persistence workflowLocks
}

// imageJobKey identifies one image generation per node.  A workflow may have
// several independent image blocks generating at the same time; duplicate
// clicks on the same block are still rejected by this key.
type imageJobKey struct {
	userID     int64
	workflowID string
	nodeID     string
}

func (s *service) imageJobRunning(userID int64, workflowID, nodeID string) bool {
	_, ok := s.imageJobs.Load(imageJobKey{userID: userID, workflowID: workflowID, nodeID: nodeID})
	return ok
}

func (s *service) workflowImageJobRunning(userID int64, workflowID string) bool {
	running := false
	s.imageJobs.Range(func(key, _ any) bool {
		job, ok := key.(imageJobKey)
		if ok && job.userID == userID && job.workflowID == workflowID {
			running = true
		}
		return !running
	})
	return running
}

func newService(repo Repository, models *modelRegistry, videoModels *videoModelRegistry, templates templateStore, resolve func(string) AIProvider, assets AssetReader, assetSink AssetWriter, chars CharacterReader, logger *slog.Logger) *service {
	deliveryCtx, deliveryCancel := context.WithCancel(context.Background())
	return &service{
		imageDeliveryCtx: deliveryCtx, imageDeliveryCancel: deliveryCancel, imageDownloadSlots: make(chan struct{}, 4),
		nodeImagePrepareSlots: make(chan struct{}, 2),
		withTx:                func(ctx context.Context, fn func(context.Context) error) error { return fn(ctx) },
		slots:                 newExecutionSlots(RunLimitsDTO{}),
		repo:                  repo, models: models, videoModels: videoModels, templates: templates, resolve: resolve,
		assets: assets, assetSink: assetSink, chars: chars,
		logger: logger, runs: map[string]*liveRun{},
	}
}

func workflowUser(ctx context.Context) (ctxutil.User, error) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.ID <= 0 {
		return ctxutil.User{}, ErrUnauthorized
	}
	return u, nil
}

func (s *service) providerFor(ctx context.Context, ref string) AIProvider {
	p := s.rawProviderFor(ctx, ref)
	if strings.HasPrefix(ref, "user:") {
		return ownedText{s: s, provider: p, ref: ref}
	}
	if s.billing == nil {
		return p
	}
	switch p.(type) {
	case unavailableModelProvider, mockProvider:
		return p
	}
	return billedText{s: s, provider: p, ref: ref}
}

func (s *service) rawProviderFor(ctx context.Context, ref string) AIProvider {
	if s.resolve != nil {
		return s.resolve(ref)
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return unavailableModelProvider{}
	}
	if s.routes != nil {
		if a := admissionFrom(ctx, "text"); a != nil {
			if !s.admissionMatches(a, ref) {
				return unavailableModelProvider{}
			}
			return routedText{s: s, model: a.group.Model}
		}
		ref = s.routedRef(ref, "text")
		if ref == "" {
			for _, group := range s.routes.List() {
				if group.Kind == "text" && group.Enabled {
					if _, targets := s.routeCandidates("text", group.Model); len(targets) > 0 {
						return routedText{s: s, model: group.Model}
					}
				}
			}
			return unavailableModelProvider{}
		}
		if model, ok := routeModel(ref, "text"); ok {
			if _, targets := s.routeCandidates("text", model); len(targets) == 0 {
				return unavailableModelProvider{}
			}
			return routedText{s: s, model: model}
		}
		// Historical platform references must not bypass a removed route group
		// and silently call the paid provider directly.
		if strings.HasPrefix(ref, "platform:") || strings.HasPrefix(ref, "managed:") {
			return unavailableModelProvider{}
		}
	}
	return s.models.Resolve(ref, u.ID)
}

func (s *service) List(ctx context.Context) ([]WorkflowListItem, error) {
	if _, err := workflowUser(ctx); err != nil {
		return nil, err
	}
	if repo, ok := s.repo.(definitionRepository); ok {
		return repo.Summaries(ctx)
	}
	files, err := s.repo.List(ctx)
	if err != nil {
		return nil, fmt.Errorf("list workflows: %w", err)
	}
	items := []WorkflowListItem{}
	for _, f := range files {
		items = append(items, WorkflowListItem{
			ID: f.Workflow.ID, Name: f.Workflow.Name,
			NodeCount: len(f.Workflow.Nodes), UpdatedAt: f.Workflow.UpdatedAt,
		})
	}
	return items, nil
}

func (s *service) Create(ctx context.Context, name string) (WorkflowDetail, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return WorkflowDetail{}, err
	}
	name = strings.TrimSpace(name)
	if name == "" {
		return WorkflowDetail{}, ErrEmptyName
	}
	// 新工作流为空画布,不预置任何示例节点
	wf := WorkflowDTO{
		ID: "wf_" + randHex(6), Name: name,
		Nodes: []NodeDTO{}, Edges: []EdgeDTO{}, UpdatedAt: nowStr(),
	}
	f := workflowFile{OwnerID: u.ID, Workflow: wf}
	if err := s.repo.Store(ctx, f); err != nil {
		return WorkflowDetail{}, fmt.Errorf("create workflow: %w", err)
	}
	return WorkflowDetail{Workflow: wf}, nil
}

func (s *service) Get(ctx context.Context, id string) (WorkflowDetail, error) {
	return s.getWorkflow(ctx, id, false)
}

func (s *service) getWorkflow(ctx context.Context, id string, includeNodeRevisions bool) (WorkflowDetail, error) {
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	u, err := workflowUser(ctx)
	if err != nil {
		return WorkflowDetail{}, err
	}
	f, err := s.loadLatest(ctx, id)
	if err != nil {
		return WorkflowDetail{}, fmt.Errorf("get workflow %s: %w", id, err)
	}
	changed := repairOrphanedImageSelections(f.Workflow.Nodes)
	changed = migrateGlobalInstr(&f.Workflow) || changed
	changed = archiveNodeResults(&f.Workflow, f.Runs) || changed
	if f.LastRun != nil {
		changed = archiveNodeResults(&f.Workflow, []RunDTO{*f.LastRun}) || changed
	}
	changed = migrateImageNodes(&f.Workflow) || changed
	changed = normalizeAutoOutputNodes(&f.Workflow) || changed
	changed = pruneRedundantAutoOutputs(&f.Workflow) || changed
	if changed && !ctxutil.IsReadOnly(ctx) {
		migrated := f
		// loadLatest hydrated this run solely for display. Keep the existing history index.
		if migrated.LastRunID != "" && len(migrated.Runs) == 0 {
			migrated.LastRun = nil
		}
		if err := s.storeDefinition(ctx, migrated); err != nil {
			s.logger.Error("persist migrated workflow", slog.String("workflowID", id), slog.Any("err", err))
		}
	}
	detail := WorkflowDetail{Workflow: f.Workflow, LastRun: f.LastRun}
	if includeNodeRevisions {
		// 令牌和草稿必须来自同一权威快照；响应投影后的模型等字段不能重算令牌。
		incoming := make(map[string][]EdgeDTO, len(f.Workflow.Nodes))
		for _, edge := range f.Workflow.Edges {
			incoming[edge.To] = append(incoming[edge.To], edge)
		}
		detail.Workflow.Nodes = slices.Clone(f.Workflow.Nodes)
		for i := range detail.Workflow.Nodes {
			node := &detail.Workflow.Nodes[i]
			node.TaskRevision = domain.NodeTaskRevision(*node, incoming[node.ID]...)
		}
	}
	s.projectRouteModels(&detail.Workflow)
	// 有进行中的运行时返回其实时快照(落盘要等运行结束):
	// 运行中刷新页面后,前端据此恢复轮询与进度展示
	s.mu.Lock()
	for _, r := range s.runs {
		if r.wfID != id || r.ownerID != u.ID {
			continue
		}
		snap := r.snapshot()
		if snap.VideoNodeID != "" {
			projectVideoRun(&detail, f, snap, snap.VideoNodeID)
		}
		if snap.Status == "running" {
			detail.LastRun = &snap
		}
	}
	s.mu.Unlock()
	for i := range detail.Workflow.Nodes {
		detail.Workflow.Nodes[i] = s.projectImageNode(ctx, u.ID, id, detail.Workflow.Nodes[i])
	}
	if err := s.projectBrowserRun(ctx, id, &detail, f); err != nil {
		return WorkflowDetail{}, err
	}
	if err := s.projectCanvasRun(ctx, id, &detail, f); err != nil {
		return WorkflowDetail{}, err
	}
	projectStoredVideoRuns(&detail, f)
	return detail, nil
}

// migrateIONodes 兼容迁移:IO 节点的内容统一收敛到 input 字段。
// 历史版本曾把输入内容写在 instr(提示词)里,导致卡片预览与输入框显示不一致;
// 两个字段都有内容时保留信息量更大(更长)的一份,迁移后 IO 节点不再使用 instr。
func migrateIONodes(wf *WorkflowDTO) bool {
	changed := false
	for i := range wf.Nodes {
		n := &wf.Nodes[i]
		if !n.IO || strings.TrimSpace(n.Instr) == "" {
			continue
		}
		if len(strings.TrimSpace(n.Instr)) > len(strings.TrimSpace(n.Input)) {
			n.Input = n.Instr
		}
		n.Instr = ""
		changed = true
	}
	return changed
}

// migrateGlobalInstr 兼容迁移:旧版的工作流级全局指令下沉为各 AI 任务节点自己的指令
// (节点已有指令的不覆盖),迁移后清空旧字段。各任务指令独立生效。
func migrateGlobalInstr(wf *WorkflowDTO) bool {
	instr := strings.TrimSpace(wf.Instructions)
	if instr == "" {
		return false
	}
	for i := range wf.Nodes {
		if !wf.Nodes[i].IO && strings.TrimSpace(wf.Nodes[i].Instructions) == "" {
			wf.Nodes[i].Instructions = instr
		}
	}
	wf.Instructions = ""
	return true
}

func (s *service) Save(ctx context.Context, id string, req SaveReq) (resultErr error) {
	_, err := s.SaveCanvas(ctx, id, req)
	return err
}

func (s *service) SaveCanvas(ctx context.Context, id string, req SaveReq) (domain.CanvasSaveResult, error) {
	result := domain.CanvasSaveResult{}
	err := s.saveCanvas(ctx, id, req, &result)
	return result, err
}

func (s *service) saveCanvas(ctx context.Context, id string, req SaveReq, result *domain.CanvasSaveResult) (resultErr error) {
	if _, err := workflowUser(ctx); err != nil {
		return err
	}
	defer func() {
		s.recordCanvasSaveRejection(ctx, id, resultErr)
	}()
	if strings.TrimSpace(req.Name) == "" {
		return ErrEmptyName
	}
	req.Nodes = slices.Clone(req.Nodes)
	incomingErr := domain.ImageStateStage(normalizeImageNodes(req.Nodes), "incoming")
	if incomingErr != nil && domain.ImageInternalReason(incomingErr) != "current_missing" {
		return incomingErr
	}
	if err := validateGraph(req.Nodes, req.Edges); err != nil {
		if incomingErr != nil {
			return incomingErr
		}
		return err
	}
	if err := validateGroups(req.Groups, req.Nodes); err != nil {
		if incomingErr != nil {
			return incomingErr
		}
		return err
	}
	// 普通批次的运行停止需要重新加锁，注册在 unlock 之前，释放工作流锁后才执行。
	var stopBatchRuns []string
	defer func() {
		for _, runID := range stopBatchRuns {
			if err := s.StopRun(ctx, id, runID); err != nil && !errors.Is(err, ErrRunNotFound) {
				s.logger.WarnContext(ctx, "stop deleted batch item", slog.String("workflowID", id), slog.Any("err", err))
			}
		}
	}()
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	f, err := s.loadDefinition(ctx, id)
	if err != nil {
		if incomingErr != nil {
			return incomingErr
		}
		return fmt.Errorf("save workflow %s: %w", id, err)
	}
	if f.Workflow.PreviewKind != "" {
		return ErrWorkflowPreview
	}
	repairOrphanedImageSelections(f.Workflow.Nodes)
	previousNodes := f.Workflow.Nodes
	repaired := repairIncomingImageSelections(req.Nodes, f.Workflow.Nodes)
	if err := normalizeImageNodes(req.Nodes); err != nil {
		return domain.ImageStateStage(err, "incoming")
	}
	preserveCanvasNodes(&req, f.Workflow)
	if err := s.prepareCanvasImageMerges(ctx, id, &req, &f); err != nil {
		return err
	}
	if err := validateGraph(req.Nodes, req.Edges); err != nil {
		return err
	}
	preserveImageGeneration(req.Nodes, f.Workflow.Nodes)
	historySources := append(append([]NodeDTO(nil), f.DeletedNodeHistory...), f.Workflow.Nodes...)
	historySources, err = s.restoreIndependentResultHistory(ctx, id, req.Nodes, historySources)
	if err != nil {
		return err
	}
	if err := restoreImageSnapshots(req.Nodes, historySources); err != nil {
		return err
	}
	preserveNodeResults(req.Nodes, historySources)
	// Server-owned history merges can change an otherwise valid empty draft.
	// Validate the final aggregate before any definition/result writes.
	if err := normalizeImageNodes(req.Nodes); err != nil {
		return domain.ImageStateStage(err, "merged")
	}
	if err := s.applyResultTextEdits(ctx, id, &req); err != nil {
		return err
	}
	for _, node := range req.Nodes {
		if node.ResultCurrentID != "" {
			if _, ok := selectedNodeResult(node, req.Nodes); !ok {
				return ErrRunNotFound
			}
		}
	}
	f.DeletedNodeHistory = retainDeletedNodeHistory(f.DeletedNodeHistory, f.Workflow.Nodes, req.Nodes)
	f.Workflow.Name = strings.TrimSpace(req.Name)
	f.Workflow.Instructions = "" // 废弃的工作流级指令,保存时一并清空
	f.Workflow.Nodes = req.Nodes
	f.Workflow.Edges = req.Edges
	if req.Groups != nil {
		f.Workflow.Groups = req.Groups
	} else {
		f.Workflow.Groups = retainGroups(f.Workflow.Groups, req.Nodes)
	}
	f.Workflow.UpdatedAt = nowStr()
	f.ExpectedNodeVersions = req.NodeVersions
	batchStopped, runs := stopDeletedBatchItems(f.VideoBatch, req.DeletedNodeIDs, req.Nodes)
	if err := s.storeDefinition(ctx, f); err != nil {
		return fmt.Errorf("save workflow %s: %w", id, err)
	}
	// 删除后即使撤销恢复相同 ID，也不能让删除前的素材准备继续受理。
	if u, ok := ctxutil.CurrentUser(ctx); ok {
		present := make(map[string]bool, len(req.Nodes))
		for _, node := range req.Nodes {
			present[node.ID] = true
		}
		for _, node := range previousNodes {
			if !present[node.ID] {
				s.nodeSubmissionActive.Delete(nodeSubmissionKey(u.ID, id, node.ID))
			}
		}
	}
	if batchStopped || len(runs) > 0 {
		if u, err := workflowUser(ctx); err == nil {
			s.watchVideoBatch(u, id)
		}
	}
	// 删除仍在执行的普通运行与豆包单项任务：释放工作流锁后按原停止流程结束（前端删除前已二次确认）。
	stopBatchRuns = append(runs, s.deletedRunTargets(ctx, id, req.DeletedNodeIDs, req.Nodes)...)
	*result = imageSelectionRepairs(req.Nodes, repaired)
	if repo, ok := s.repo.(nodeSubmissionRepository); ok {
		if overview, err := repo.LoadTaskOverview(ctx, id); err == nil {
			result.Revisions = make(map[string]string, len(overview.Nodes))
			for nodeID, node := range overview.Nodes {
				result.Revisions[nodeID] = node.TaskRevision
			}
		}
	}
	return nil
}

/* ---------- 图校验 ---------- */

// validateGraph 校验节点唯一、连线不悬空、无自环且整体无环(Kahn 拓扑);空图合法(允许保存空画布)。
func validateGraph(nodes []NodeDTO, edges []EdgeDTO) error {
	if err := validatePortEdges(nodes, edges); err != nil {
		return err
	}
	ids := map[string]bool{}
	for _, n := range nodes {
		if n.ID == "" || ids[n.ID] {
			return ErrInvalidGraph
		}
		ids[n.ID] = true
	}
	indeg := map[string]int{}
	adj := map[string][]string{}
	for _, e := range edges {
		if e.From == e.To || !ids[e.From] || !ids[e.To] {
			return ErrInvalidGraph
		}
		indeg[e.To]++
		adj[e.From] = append(adj[e.From], e.To)
	}
	queue := []string{}
	for id := range ids {
		if indeg[id] == 0 {
			queue = append(queue, id)
		}
	}
	visited := 0
	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		visited++
		for _, next := range adj[cur] {
			indeg[next]--
			if indeg[next] == 0 {
				queue = append(queue, next)
			}
		}
	}
	if visited != len(nodes) {
		return ErrInvalidGraph // 有环
	}
	return nil
}

/* ---------- 模型管理 ---------- */

func (s *service) Models(ctx context.Context) ([]ModelDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return nil, err
	}
	all := s.models.List(u.ID)
	if s.routes == nil {
		for i := range all {
			if all[i].Source != "user" {
				all[i].PriceDescription = s.retailDescription(ctx, all[i].Ref, "text", nil)
			}
		}
		return all, nil
	}
	out := make([]ModelDTO, 0)
	for _, group := range s.routes.List() {
		if group.Kind != "text" || !group.Enabled {
			continue
		}
		_, targets := s.routeCandidates("text", group.Model)
		if len(targets) == 0 {
			continue
		}
		prices := make([]*modelPrice, 0, len(targets))
		for _, target := range targets {
			prices = append(prices, target.Price)
		}
		price := modelDisplayPrice(prices)
		out = append(out, ModelDTO{Ref: "route-text:" + group.Model, Name: group.Name, Source: "platform", Model: group.Model, Price: price, RequestPrice: requestPriceOnly(price), PriceDescription: s.retailDescription(ctx, "route-text:"+group.Model, "text", prices)})
	}
	// User-owned models remain private and explicit; platform models are
	// published only through an administrator-managed route group.
	for _, model := range all {
		if model.Source == "user" {
			out = append(out, model)
		}
	}
	return out, nil
}

func (s *service) CreateModel(ctx context.Context, req UserModelReq) (ModelDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return ModelDTO{}, err
	}
	return s.models.Create(req, u.ID)
}

func (s *service) UpdateModel(ctx context.Context, id string, req UserModelReq) (ModelDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return ModelDTO{}, err
	}
	return s.models.Update(id, req, u.ID)
}

func (s *service) DeleteModel(ctx context.Context, id string) error {
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	return s.models.Delete(id, u.ID)
}

/* ---------- 任务模板 ---------- */

func (s *service) Templates(ctx context.Context) ([]TemplateDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return nil, err
	}
	return s.templates.List(u.ID)
}

func (s *service) CreateTemplate(ctx context.Context, req TemplateReq) (TemplateDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return TemplateDTO{}, err
	}
	return s.templates.Create(req, u.ID)
}

func (s *service) DeleteTemplate(ctx context.Context, id string) error {
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	return s.templates.Delete(id, u.ID)
}

/* ---------- 工具 ---------- */

func nowStr() string {
	return time.Now().Format(time.RFC3339)
}

func randHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "fallback"
	}
	return hex.EncodeToString(b)
}
