package workflow

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"backend/internal/pkg/ctxutil"
)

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

// AssetWriter 资产写入能力:视频生成等媒体产物写回资产库,返回新资产 id。
// 与 AssetReader 同为消费者定义接口,main.go 适配注入;为 nil 时媒体节点运行失败并记日志。
type AssetWriter interface {
	SaveAsset(ctx context.Context, dir, name string, data []byte) (id string, err error)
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
	Delete(ctx context.Context, id string) error
}

// Service 工作流模块对外能力。
type Service interface {
	List(ctx context.Context) ([]WorkflowListItem, error)
	Create(ctx context.Context, name string) (WorkflowDetail, error)
	Get(ctx context.Context, id string) (WorkflowDetail, error)
	Save(ctx context.Context, id string, req SaveReq) error
	Delete(ctx context.Context, id string) error
	StartRun(ctx context.Context, id, from, mode string) (string, error)
	RunStatus(ctx context.Context, id, runID string) (RunDTO, error)
	StopRun(ctx context.Context, id, runID string) error
	RunHistory(ctx context.Context, id string) ([]RunDTO, error)
	UpsertMemory(ctx context.Context, id, key, value string) ([]MemoryEntry, error)
	DeleteMemory(ctx context.Context, id, key string) ([]MemoryEntry, error)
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
	repo         Repository
	models       *modelRegistry
	videoModels  *videoModelRegistry
	templates    templateStore
	resolve      func(ref string) AIProvider     // 按节点模型引用解析执行器(可在测试中替换)
	resolveVideo func(ref string) videoGenerator // 按节点视频模型引用解析执行器(可在测试中替换)
	assets       AssetReader                     // 附件内容来源(可为 nil,此时附件运行时跳过)
	assetSink    AssetWriter                     // 媒体产物写回资产库(可为 nil,此时媒体节点运行失败)
	chars        CharacterReader                 // 角色卡来源(可为 nil,此时 {{角色:名字}} 引用保留原文)
	logger       *slog.Logger

	mu   sync.Mutex
	runs map[string]*liveRun // runID → 运行中/刚结束的运行

	// persistMu 串行化所有对工作流文件的 Load→修改→Store 序列,
	// 防止运行快照落盘与前端自动保存交错覆盖(丢历史/丢记忆)
	persistMu sync.Mutex
}

func newService(repo Repository, models *modelRegistry, videoModels *videoModelRegistry, templates templateStore, resolve func(string) AIProvider, assets AssetReader, assetSink AssetWriter, chars CharacterReader, logger *slog.Logger) *service {
	return &service{
		repo: repo, models: models, videoModels: videoModels, templates: templates, resolve: resolve,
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
	if s.resolve != nil {
		return s.resolve(ref)
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return mockProvider{}
	}
	return s.models.Resolve(ref, u.ID)
}

func (s *service) List(ctx context.Context) ([]WorkflowListItem, error) {
	if _, err := workflowUser(ctx); err != nil {
		return nil, err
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
	f := workflowFile{OwnerID: u.ID, Workflow: wf, Memory: []MemoryEntry{}}
	if err := s.repo.Store(ctx, f); err != nil {
		return WorkflowDetail{}, fmt.Errorf("create workflow: %w", err)
	}
	return WorkflowDetail{Workflow: wf, Memory: f.Memory}, nil
}

func (s *service) Get(ctx context.Context, id string) (WorkflowDetail, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return WorkflowDetail{}, err
	}
	f, err := s.repo.Load(ctx, id)
	if err != nil {
		return WorkflowDetail{}, fmt.Errorf("get workflow %s: %w", id, err)
	}
	if f.Memory == nil {
		f.Memory = []MemoryEntry{}
	}
	changed := migrateGlobalInstr(&f.Workflow)
	if migrateIONodes(&f.Workflow) {
		changed = true
	}
	if changed {
		if err := s.repo.Store(ctx, f); err != nil {
			s.logger.Error("persist migrated workflow", slog.String("workflowID", id), slog.Any("err", err))
		}
	}
	detail := WorkflowDetail{Workflow: f.Workflow, Memory: f.Memory, LastRun: f.LastRun}
	// 有进行中的运行时返回其实时快照(落盘要等运行结束):
	// 运行中刷新页面后,前端据此恢复轮询与进度展示
	s.mu.Lock()
	for _, r := range s.runs {
		if r.wfID != id || r.ownerID != u.ID {
			continue
		}
		snap := r.snapshot()
		if snap.Status == "running" {
			detail.LastRun = &snap
		}
	}
	s.mu.Unlock()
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
// (节点已有指令的不覆盖),迁移后清空旧字段。指令改为任务级后,任务之间只共享记忆池。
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

func (s *service) Save(ctx context.Context, id string, req SaveReq) error {
	if _, err := workflowUser(ctx); err != nil {
		return err
	}
	if strings.TrimSpace(req.Name) == "" {
		return ErrEmptyName
	}
	if err := validateGraph(req.Nodes, req.Edges); err != nil {
		return err
	}
	s.persistMu.Lock()
	defer s.persistMu.Unlock()
	f, err := s.repo.Load(ctx, id)
	if err != nil {
		return fmt.Errorf("save workflow %s: %w", id, err)
	}
	f.Workflow.Name = strings.TrimSpace(req.Name)
	f.Workflow.Instructions = "" // 废弃的工作流级指令,保存时一并清空
	f.Workflow.Nodes = req.Nodes
	f.Workflow.Edges = req.Edges
	f.Workflow.UpdatedAt = nowStr()
	if err := s.repo.Store(ctx, f); err != nil {
		return fmt.Errorf("save workflow %s: %w", id, err)
	}
	return nil
}

func (s *service) Delete(ctx context.Context, id string) error {
	if _, err := workflowUser(ctx); err != nil {
		return err
	}
	if err := s.repo.Delete(ctx, id); err != nil {
		return fmt.Errorf("delete workflow %s: %w", id, err)
	}
	return nil
}

/* ---------- 图校验 ---------- */

// validateGraph 校验节点唯一、连线不悬空、无自环且整体无环(Kahn 拓扑);空图合法(允许保存空画布)。
func validateGraph(nodes []NodeDTO, edges []EdgeDTO) error {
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
	return s.models.List(u.ID), nil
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
