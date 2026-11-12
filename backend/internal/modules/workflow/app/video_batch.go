package app

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
)

var batchIDPattern = regexp.MustCompile(`^[a-zA-Z0-9_-]{16,80}$`)

func batchError(message string) error { return errs.InvalidParam(60044, message) }

type batchRunKey struct{}
type batchRunIntent struct {
	SubmitAll, RetryEach bool
	BatchID, RunID       string
	PrepareAll           bool
	Order                int
	Layout               bool
	Cell                 batchCell
	Shape                string
	Refs                 bool
	RetryTarget          int
}

func nextBatchRunID(ctx context.Context, prefix string) string {
	if intent, ok := ctx.Value(batchRunKey{}).(batchRunIntent); ok && strings.HasPrefix(intent.RunID, prefix) {
		return intent.RunID
	}
	if prefix == "rn_" {
		return prefix + randHex(6)
	}
	return prefix + randHex(16)
}
func batchBusy(record *repository.VideoBatchRecord) bool {
	if record == nil {
		return false
	}
	if record.Batch.Status == "running" || record.Batch.Status == "paused" {
		return true
	}
	return slices.ContainsFunc(record.Batch.Items, func(item domain.VideoBatchItem) bool {
		return item.Status == "running" || item.Status == "dispatching" || item.Status == "submitting" || (record.Batch.Mode == browserBatchMode || record.Batch.Mode == canvasBatchMode) && item.Status == "review"
	})
}

// batchExecuting 批次仍在派发、准备或执行。已结束（取消/完成）批次中只剩“提交结果待核对”项时
// 不阻止画布上其他任务单独运行；待核对节点由 batchNodeAwaitingReview 单独保护，
// 新批次仍按 batchBusy 等待这些项处理完毕。
func batchExecuting(record *repository.VideoBatchRecord) bool {
	if record == nil {
		return false
	}
	if record.Batch.Status == "running" || record.Batch.Status == "paused" {
		return true
	}
	return slices.ContainsFunc(record.Batch.Items, func(item domain.VideoBatchItem) bool {
		return item.Status == "running" || item.Status == "dispatching" || item.Status == "submitting"
	})
}

func batchNodeAwaitingReview(f workflowFile, id string) bool {
	check := func(batch domain.VideoBatchDTO) bool {
		return slices.ContainsFunc(batch.Items, func(item domain.VideoBatchItem) bool { return item.NodeID == id && item.Status == "review" })
	}
	if f.VideoBatch != nil && check(f.VideoBatch.Batch) {
		return true
	}
	return slices.ContainsFunc(f.VideoBatchHistory, check)
}
func copyBatch(record *repository.VideoBatchRecord) *domain.VideoBatchDTO {
	if record == nil {
		return nil
	}
	batch := record.Batch
	batch.Items = append([]domain.VideoBatchItem(nil), batch.Items...)
	return &batch
}

// 固定草稿及影响生成的上游身份；布局、改名和目标旧结果不改变已确认请求。
func videoBatchFingerprint(wf WorkflowDTO, id string, price *domain.ModelPriceDTO) string {
	needed := map[string]bool{id: true}
	for changed := true; changed; {
		changed = false
		for _, e := range wf.Edges {
			if e.Kind != "version" && needed[e.To] && !needed[e.From] {
				needed[e.From] = true
				changed = true
			}
		}
	}
	nodes := []NodeDTO{}
	edges := []EdgeDTO{}
	outputs := map[string]struct{ Generation, Asset, Text string }{}
	for _, n := range wf.Nodes {
		if !needed[n.ID] {
			continue
		}
		if n.ID != id && len(n.ResultHistory) > 0 {
			result := n.ResultHistory[len(n.ResultHistory)-1]
			for _, candidate := range n.ResultHistory {
				if candidate.ID == n.ResultCurrentID {
					result = candidate
					break
				}
			}
			outputs[n.ID] = struct{ Generation, Asset, Text string }{result.ID, result.State.OutputAssetID, result.State.Output}
		}
		n.X, n.Y, n.Title, n.Icon = 0, 0, "", ""
		n.ImageGeneration, n.ImageHistory, n.ResultHistory = nil, nil, nil
		if n.ID == id {
			n.ResultCurrentID = ""
		}
		nodes = append(nodes, n)
	}
	for _, e := range wf.Edges {
		if e.Kind != "version" && needed[e.To] {
			e.FromSide, e.ToSide = "", ""
			edges = append(edges, e)
		}
	}
	slices.SortFunc(nodes, func(a, b NodeDTO) int { return strings.Compare(a.ID, b.ID) })
	data, _ := json.Marshal(struct {
		Nodes   []NodeDTO
		Edges   []EdgeDTO
		Price   *domain.ModelPriceDTO
		Outputs any
	}{nodes, edges, price, outputs})
	h := sha256.Sum256(data)
	return hex.EncodeToString(h[:])
}

func (s *service) videoBatchModels(ctx context.Context) (map[string]VideoModelDTO, error) {
	resp, err := s.VideoModels(ctx)
	if err != nil {
		return nil, err
	}
	out := map[string]VideoModelDTO{}
	for _, m := range resp.List {
		out[m.Ref] = m
	}
	return out, nil
}
func (s *service) validateBatchNode(ctx context.Context, f workflowFile, id string, models map[string]VideoModelDTO) (NodeDTO, string, error) {
	if batchNodeAwaitingReview(f, id) {
		return NodeDTO{}, "", batchError("此任务的原生成结果尚待核对，不能再次提交；可先处理其他任务")
	}
	i := slices.IndexFunc(f.Workflow.Nodes, func(n NodeDTO) bool { return n.ID == id })
	if i < 0 {
		return NodeDTO{}, "", batchError("批次中的任务已被删除，请刷新画布")
	}
	n := f.Workflow.Nodes[i]
	if n.Role != "video" || n.MediaDisplayOnly {
		return n, "", batchError("批量生成仅支持视频生成任务块")
	}
	m, ok := models[n.Model]
	if !ok || !m.Ready {
		return n, "", batchError("批次中有任务未选择可用的视频模型，请检查后重试")
	}
	if n.VideoInputOverride != nil && strings.TrimSpace(*n.VideoInputOverride) == "" || n.VideoInputOverride == nil && strings.TrimSpace(n.Input+n.Instr+n.Instructions) == "" {
		return n, "", batchError("批次中有任务未填写提示词，请检查后重试")
	}
	if !strings.HasPrefix(n.Model, "browser:") && !strings.HasPrefix(n.Model, "canvas-protocol:") {
		if err := s.validateVideoRun(ctx, []NodeDTO{n}, nil); err != nil {
			return n, "", err
		}
	}
	return n, videoBatchFingerprint(f.Workflow, id, m.Price), nil
}

func (s *service) VideoBatch(ctx context.Context, id string) (*domain.VideoBatchDTO, error) {
	if _, err := workflowUser(ctx); err != nil {
		return nil, err
	}
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	f, err := s.loadDefinition(ctx, id)
	if err != nil {
		return nil, err
	}
	return copyBatch(f.VideoBatch), nil
}

func (s *service) SubmitVideoBatch(ctx context.Context, id string, req domain.VideoBatchRequest) (*domain.VideoBatchDTO, error) {
	if req.Mode != "" && req.Mode != browserBatchMode && req.Mode != canvasBatchMode || req.SubmitAll && req.Mode != browserBatchMode {
		return nil, batchError("批次执行方式无效")
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return nil, err
	}
	if ctxutil.IsReadOnly(ctx) {
		return nil, ErrUnauthorized
	}
	if !batchIDPattern.MatchString(req.ID) || len(req.NodeIDs) == 0 || len(req.NodeIDs) > 100 {
		return nil, batchError("每批请选择 1～100 个视频任务")
	}
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	f, err := s.loadDefinition(ctx, id)
	if err != nil {
		return nil, err
	}
	if f.Workflow.PreviewKind != "" {
		return nil, ErrWorkflowPreview
	}
	if f.VideoBatch != nil && f.VideoBatch.Batch.ID == req.ID {
		return copyBatch(f.VideoBatch), nil
	}
	for _, previous := range f.VideoBatchHistory {
		if previous.ID == req.ID {
			copy := previous
			return &copy, nil
		}
	}
	// 即使回执已离开有界历史，也通过前驱阻止迟到 POST 重建旧批次。
	previousID := ""
	if f.VideoBatch != nil {
		previousID = f.VideoBatch.Batch.ID
	}
	if previousID != req.PreviousID {
		return nil, batchError("批次状态已变化，请刷新批次后重新检查")
	}
	if batchBusy(f.VideoBatch) {
		return nil, batchError("当前画布已有未结束批次，请先暂停或取消剩余任务并核对当前任务")
	}
	if req.Mode == canvasBatchMode {
		if active, err := s.videoConnectorActive(ctx, id); err != nil {
			return nil, err
		} else if active {
			return nil, ErrAlreadyRun
		}
		s.mu.Lock()
		busy := false
		for _, run := range s.runs {
			run.mu.Lock()
			busy = busy || run.ownerID == u.ID && run.wfID == id && run.status == "running"
			run.mu.Unlock()
		}
		s.mu.Unlock()
		if busy {
			return nil, ErrAlreadyRun
		}
	}
	models, err := s.videoBatchModels(ctx)
	if err != nil {
		return nil, err
	}
	record := &repository.VideoBatchRecord{Batch: domain.VideoBatchDTO{ID: req.ID, Mode: req.Mode, Status: "running", Version: 1, CreatedAt: nowStr()}, Fingerprints: map[string]string{}}
	if req.Mode == browserBatchMode {
		record.Batch.SubmitAll = req.SubmitAll
		record.Batch.RetryEach = req.SubmitAll
		record.Batch.Phase = "preparing"
		record.BrowserOwner = u.ID
		record.Batch.RetryTarget = 1
		if req.RetryTarget != nil {
			if *req.RetryTarget < 0 || *req.RetryTarget > 100 {
				return nil, batchError("目标成功数请填写 0～100，0 表示不自动重试")
			}
			record.Batch.RetryTarget = *req.RetryTarget
		}
	} else if req.RetryTarget != nil && *req.RetryTarget != 0 {
		return nil, batchError("自动重试仅支持豆包整批任务")
	}
	batchSource := ""
	poolDemand := map[string]int{}
	for _, nodeID := range req.NodeIDs {
		if _, exists := record.Fingerprints[nodeID]; exists {
			return nil, batchError("批次中存在重复任务")
		}
		n, hash, err := s.validateBatchNode(ctx, f, nodeID, models)
		if err != nil {
			return nil, err
		}
		_, canvas := canvasModel(n.Model)
		if (req.Mode == canvasBatchMode) != canvas {
			return nil, batchError("画布协议批次只能包含 DB3/DB4 任务，请与其他通道分组发送")
		}
		if canvas && s.canvasVideos != nil {
			device, _ := canvasModel(n.Model)
			if batchSource != "" && batchSource != device {
				return nil, batchError("画布协议批次请使用同一个执行连接")
			}
			batchSource = device
			if err := s.checkCanvasBatchDevice(ctx, n.Model); err != nil {
				return nil, err
			}
		}
		if req.Mode == browserBatchMode {
			device, _, ok := browserModel(n.Model)
			if !ok || batchSource != "" && batchSource != device {
				return nil, batchError("整批准备需要使用同一个个人豆包连接，或统一使用网站豆包账号池")
			}
			batchSource = device
			if device == browserPoolDevice {
				record.BrowserOwner = 0
				_, model, _ := browserModel(n.Model)
				poolDemand[model]++
			}
		}
		if !req.Regenerate && (n.ResultCurrentID != "" || slices.ContainsFunc(n.ResultHistory, func(r domain.NodeResultDTO) bool { return r.State.Status == "done" && r.State.OutputAssetID != "" })) {
			return nil, batchError("所选任务已有生成结果，请取消勾选或明确选择重新生成")
		}
		record.Fingerprints[nodeID] = hash
		record.Batch.Items = append(record.Batch.Items, domain.VideoBatchItem{NodeID: nodeID, Title: n.Title, Status: "queued"})
	}
	if len(poolDemand) > 0 {
		s.browserMu.Lock()
		state, e := s.browserVideos.Load(ctx, 0)
		s.browserMu.Unlock()
		if e != nil {
			return nil, e
		}
		if !preparedPoolHasCapacity(state, poolDemand, time.Now()) {
			return nil, batchError("本批型号暂没有可用的网站账号，请等待账号恢复或联系管理员处理")
		}
	}
	if f.VideoBatch != nil {
		f.VideoBatchHistory = append(f.VideoBatchHistory, f.VideoBatch.Batch)
		// 待核对回执不淘汰；达到上限先要求处理，不能丢失后重新提交。
		for len(f.VideoBatchHistory) > 20 {
			index := slices.IndexFunc(f.VideoBatchHistory, func(b domain.VideoBatchDTO) bool {
				return !slices.ContainsFunc(b.Items, func(i domain.VideoBatchItem) bool { return i.Status == "review" })
			})
			if index < 0 {
				return nil, batchError("待核对批次较多，请联系管理员先处理原任务")
			}
			f.VideoBatchHistory = slices.Delete(f.VideoBatchHistory, index, index+1)
		}
	}
	f.VideoBatch = record
	if err := s.storeDefinition(ctx, f); err != nil {
		return nil, err
	}
	s.watchVideoBatch(u, id)
	return copyBatch(record), nil
}

func (s *service) ControlVideoBatch(ctx context.Context, id string, req domain.VideoBatchAction) (*domain.VideoBatchDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return nil, err
	}
	if ctxutil.IsReadOnly(ctx) {
		return nil, ErrUnauthorized
	}
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	f, err := s.loadDefinition(ctx, id)
	if err != nil {
		return nil, err
	}
	r := f.VideoBatch
	if r == nil || r.Batch.ID != req.ID {
		return nil, batchError("批次已变化，请刷新后重试")
	}
	if r.Batch.Mode == browserBatchMode {
		return s.controlPreparedVideoBatch(ctx, f, req, u)
	}
	if r.Batch.Mode == canvasBatchMode {
		return s.controlCanvasVideoBatch(ctx, f, req, u)
	}
	switch req.Action {
	case "pause":
		if r.Batch.Status == "running" {
			r.Batch.Status = "paused"
			r.Batch.Message = "已暂停后续派发，当前任务继续跟踪"
		}
	case "cancel":
		for i := range r.Batch.Items {
			if r.Batch.Items[i].Status == "queued" {
				r.Batch.Items[i].Status = "cancelled"
			}
		}
		r.Batch.Status = "cancelled"
		r.Batch.Message = "已取消尚未提交的任务，已提交任务继续跟踪"
	case "resume":
		if r.Batch.Status != "paused" {
			return copyBatch(r), nil
		}
		for _, item := range r.Batch.Items {
			if item.Status == "review" {
				return nil, batchError("当前任务结果待核对，不能自动重发；请先核对原任务")
			}
		}
		models, err := s.videoBatchModels(ctx)
		if err != nil {
			return nil, err
		}
		for _, item := range r.Batch.Items {
			if item.Status == "queued" {
				_, hash, err := s.validateBatchNode(ctx, f, item.NodeID, models)
				if err != nil {
					return nil, err
				}
				if hash != r.Fingerprints[item.NodeID] {
					return nil, batchError("排队任务的提示词、素材、参数或价格已修改，请取消剩余任务后重新检查提交")
				}
			}
		}
		r.Batch.Status = "running"
		r.Batch.Message = ""
	default:
		return nil, batchError("批次操作无效")
	}
	r.Batch.Version++
	if err := s.storeDefinition(ctx, f); err != nil {
		return nil, err
	}
	s.watchVideoBatch(u, id)
	return copyBatch(r), nil
}

func (m *Module) SetBatchUserValidator(validate func(context.Context, int64) (ctxutil.User, error)) {
	m.svc.batchUser = validate
}

func (s *service) resumeVideoBatches() {
	repo, ok := s.repo.(interface {
		BatchWorkflows(context.Context) ([]repository.BatchWorkflow, error)
	})
	if !ok {
		return
	}
	refs, err := repo.BatchWorkflows(s.imageDeliveryCtx)
	if err != nil {
		if s.logger != nil {
			s.logger.Error("load video batches failed", "error", err)
		}
	}
	for _, ref := range refs {
		s.watchVideoBatch(ctxutil.User{ID: ref.OwnerID}, ref.WorkflowID)
	}
}

func (s *service) watchVideoBatch(user ctxutil.User, id string) {
	key := fmt.Sprintf("%d/%s", user.ID, id)
	s.imageDeliveryLifecycle.Lock()
	defer s.imageDeliveryLifecycle.Unlock()
	if s.imageDeliveryClosing {
		return
	}
	token := new(int)
	if _, loaded := s.batchWorkers.LoadOrStore(key, token); loaded {
		return
	}
	s.imageDeliveryWG.Add(1)
	go s.videoBatchLoop(user, id, key, token)
}
