package app

import (
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
)

// liveRun 一次运行的实时状态,轮询接口读取它;结束后快照落盘为 LastRun。
type liveRun struct {
	videoNodeID   string
	admissions    map[string]*routeAdmission
	usage         map[string]*usageTrace
	mu            sync.Mutex
	id            string
	wfID          string
	ownerID       int64
	status        string // running / done / failed / stopped
	startedAt     time.Time
	finishedAt    time.Time
	states        map[string]*NodeRunDTO
	logs          []LogEntry
	cancel        context.CancelFunc
	version       uint64
	stateVersions map[string]uint64
}

func (r *liveRun) log(level, msg string) {
	r.version++
	r.logs = append(r.logs, LogEntry{Time: time.Now().Format("15:04:05"), Level: level, Message: msg})
}

func (r *liveRun) snapshot() RunDTO {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.snapshotLocked()
}

// snapshotLocked 复制运行状态；调用方必须持有 r.mu。
func (r *liveRun) snapshotLocked() RunDTO {
	dto := RunDTO{
		VideoNodeID: r.videoNodeID,
		ID:          r.id, Status: r.status,
		StartedAt: r.startedAt.Format(time.RFC3339),
		States:    map[string]NodeRunDTO{},
		Logs:      append([]LogEntry{}, r.logs...),
	}
	if r.videoNodeID != "" {
		dto.StartedAt = r.startedAt.Format(time.RFC3339Nano)
	}
	if !r.finishedAt.IsZero() {
		dto.FinishedAt = r.finishedAt.Format(time.RFC3339)
	}
	for id, st := range r.states {
		dto.States[id] = *st
	}
	for nodeID, a := range r.admissions {
		if a == nil {
			continue
		}
		if dto.AcceptedBilling == nil {
			dto.AcceptedBilling = map[string]map[string]rating.Version{}
			dto.FrozenExecution = map[string]json.RawMessage{}
		}
		prices := map[string]rating.Version{}
		for _, target := range a.targets {
			if target.Price != nil && target.Price.Plan != nil {
				prices[target.ID] = *target.Price.Plan
			}
		}
		dto.AcceptedBilling[nodeID] = prices
		if frozen, err := json.Marshal(a.targets); err == nil {
			dto.FrozenExecution[nodeID] = frozen
		}
	}
	return dto
}

/* ---------- 启动 / 查询 / 停止 ---------- */

const (
	runModeSingle = "single"
	maxRunHistory = 10 // 保留的运行历史条数
)

// startRun 从明确的起始任务按 mode 启动运行，禁止整张画布运行。
// single 仅重跑当前,downstream/空重跑当前及全部下游；其余节点保留历史状态，不参与执行。
func (s *service) startRun(ctx context.Context, id, from, mode string) (string, error) {
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	return s.startRunLocked(ctx, id, from, mode)
}

func (s *service) startRunLocked(ctx context.Context, id, from, mode string) (string, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(from) == "" || (mode != "" && mode != "single" && mode != "downstream") {
		return "", ErrInvalidRunScope
	}
	f, err := s.loadLatest(ctx, id)
	if err != nil {
		return "", fmt.Errorf("start run of %s: %w", id, err)
	}
	if f.Workflow.PreviewKind != "" {
		return "", ErrWorkflowPreview
	}
	videoNodeID := singleVideoNode(f.Workflow, from, mode)
	if batchNodeAwaitingReview(f, from) {
		return "", batchError("此任务的原生成结果尚待核对，不能再次提交；可先处理其他任务")
	}
	if batchExecuting(f.VideoBatch) {
		intent, _ := ctx.Value(batchRunKey{}).(batchRunIntent)
		if intent.BatchID != f.VideoBatch.Batch.ID && (videoNodeID == "" || videoBatchOwnsNode(f, videoNodeID)) {
			return "", batchError("当前画布正在处理批次，请先取消剩余任务并等待当前任务结束")
		}
	}
	if len(f.Workflow.Nodes) == 0 {
		return "", ErrEmptyFlow
	}
	if err := normalizeImageNodes(f.Workflow.Nodes); err != nil {
		return "", err
	}
	if err := validateGraph(f.Workflow.Nodes, f.Workflow.Edges); err != nil {
		return "", err
	}
	retained, err := retainedRunStates(f, from, mode)
	if err != nil {
		return "", err
	}
	if s.imageJobsConflictWithRun(u.ID, id, f.Workflow.Nodes, retained) {
		return "", ErrAlreadyRun
	}
	scope := []string{}
	if videoNodeID != "" {
		scope = append(scope, videoNodeID)
	}
	if s.liveRunConflict(u.ID, id, videoNodeID) {
		return "", ErrAlreadyRun
	}
	if active, err := s.canvasActive(ctx, id, scope...); err != nil {
		return "", err
	} else if active {
		return "", ErrAlreadyRun
	}
	if active, err := s.browserActive(ctx, id, scope...); err != nil {
		return "", err
	} else if active {
		// 仅剩已结束批次的待核对残留时说明原因，避免前端只能提示“任务状态已更新”。
		if n, e := s.finishedBatchLeftoverCount(ctx, f); e == nil && n > 0 {
			return "", batchError(fmt.Sprintf("上一批有 %d 项提交结果待核对，请在批次「设置」窗口底部点「结束等待」后再发送", n))
		}
		return "", ErrAlreadyRun
	}
	for _, node := range f.Workflow.Nodes {
		if _, kept := retained[node.ID]; !kept && strings.HasPrefix(node.Model, "canvas-protocol:") {
			if mode != runModeSingle || node.ID != from || node.Role != roleVideo {
				return "", canvasError("画布协议视频请在该任务块单独发送")
			}
			return s.startCanvasVideo(ctx, f, node, retained)
		}
		if _, kept := retained[node.ID]; !kept && strings.HasPrefix(node.Model, "browser:") {
			if mode != runModeSingle || node.ID != from || node.Role != roleVideo {
				return "", browserError("个人账号视频请在该任务块单独发送，完成后可继续运行下游")
			}
			return s.startBrowserVideo(ctx, f, node, retained)
		}
	}
	admissions, err := s.admitRunRoutes(ctx, f.Workflow, retained)
	if err != nil {
		return "", err
	}
	accepted := false
	defer func() {
		if !accepted {
			releaseAdmissions(admissions)
		}
	}()
	ctx = context.WithValue(ctx, runRouteAdmissionsKey{}, admissions)
	if err := s.validateImageRun(ctx, f.Workflow, retained); err != nil {
		return "", err
	}
	if err := s.validateVideoRun(ctx, f.Workflow.Nodes, retained); err != nil {
		return "", err
	}

	s.mu.Lock()
	for runID, r := range s.runs {
		if r.wfID == id && r.ownerID == u.ID {
			r.mu.Lock()
			running := r.status == "running"
			r.mu.Unlock()
			if running && (videoNodeID == "" || r.videoNodeID == "" || r.videoNodeID == videoNodeID) {
				s.mu.Unlock()
				return "", ErrAlreadyRun
			}
			// 同一工作流已结束的旧运行从注册表清除(快照已落盘,前端轮询早已停止),
			// 防止注册表随运行次数无限增长
			if !running && (videoNodeID == "" || r.videoNodeID == "" || r.videoNodeID == videoNodeID || !slices.ContainsFunc(f.Workflow.Nodes, func(n NodeDTO) bool { return n.ID == r.videoNodeID })) {
				delete(s.runs, runID)
			}
		}
	}
	baseCtx := ctxutil.WithCurrentUser(context.Background(), u)
	baseCtx = ctxutil.WithRequestID(baseCtx, ctxutil.RequestID(ctx))
	runCtx, cancel := context.WithCancel(baseCtx)
	r := &liveRun{
		videoNodeID: videoNodeID,
		admissions:  admissions,
		id:          nextBatchRunID(ctx, "rn_"), wfID: id, ownerID: u.ID, status: "running",
		startedAt: time.Now(), states: map[string]*NodeRunDTO{}, cancel: cancel,
	}
	if err := s.prepareRunUsage(ctx, f.Workflow, r, retained); err != nil {
		cancel()
		s.mu.Unlock()
		return "", err
	}
	for _, n := range f.Workflow.Nodes {
		if st, ok := retained[n.ID]; ok {
			copied := st
			r.states[n.ID] = &copied
		} else {
			r.states[n.ID] = &NodeRunDTO{Status: "queued"}
			if n.Role == roleVideo && !n.MediaDisplayOnly {
				r.states[n.ID].VideoProgress = contract.VideoStage("queued")
			}
		}
		r.touch(n.ID)
	}
	if mode == runModeSingle {
		r.log("info", fmt.Sprintf("仅重跑「%s」:%d 个任务不参与本次执行，已有结果保留", nodeTitle(f.Workflow.Nodes, from), len(retained)))
	} else {
		r.log("info", fmt.Sprintf("从「%s」续跑:%d 个任务不参与本次执行，当前及下游重新执行", nodeTitle(f.Workflow.Nodes, from), len(retained)))
	}
	initial := r.snapshot()
	if f.AcceptedRuns == nil {
		f.AcceptedRuns = map[string]RunDTO{}
	}
	f.AcceptedRuns[r.id] = initial
	f.LastRun, f.Runs = nil, nil
	if err := s.withTx(ctx, func(write context.Context) error { return s.storeDefinition(write, f) }); err != nil {
		cancel()
		s.mu.Unlock()
		return "", fmt.Errorf("保存已受理运行价格快照: %w", err)
	}
	s.runs[r.id] = r
	s.mu.Unlock()

	accepted = true
	go s.execute(runCtx, f.Workflow, r, retained)
	return r.id, nil
}

func nodeTitle(nodes []NodeDTO, id string) string {
	for _, n := range nodes {
		if n.ID == id {
			return n.Title
		}
	}
	return id
}

func (s *service) RunStatus(ctx context.Context, id, runID string) (RunDTO, error) {
	if strings.HasPrefix(runID, "cv_") {
		return s.canvasVideoRun(ctx, id, runID)
	}
	if strings.HasPrefix(runID, "br_") {
		return s.browserRun(ctx, id, runID)
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return RunDTO{}, err
	}
	s.mu.Lock()
	r, ok := s.runs[runID]
	s.mu.Unlock()
	if !ok || r.wfID != id || r.ownerID != u.ID {
		if ok {
			return RunDTO{}, ErrRunNotFound
		}
		if repo, has := s.repo.(independentRunRepository); has {
			run, err := repo.LoadIndependentRun(ctx, id, runID)
			if err == nil {
				return orphanedIndependentRun(run), nil
			}
			if !errors.Is(err, ErrRunNotFound) && !errors.Is(err, ErrNotFound) {
				return RunDTO{}, err
			}
		}
		if saved, err := s.loadDefinition(ctx, id); err == nil {
			if admitted, found := saved.AcceptedRuns[runID]; found {
				admitted.Status = "interrupted"
				for nodeID, state := range admitted.States {
					if state.Status == "queued" || state.Status == "running" {
						state.Status = "failed"
						state.Error = "服务重启中断本站等待，请核对原任务；不会自动重发"
						admitted.States[nodeID] = state
					}
				}
				return admitted, nil
			}
		}
		return RunDTO{}, ErrRunNotFound
	}
	return r.snapshot(), nil
}

func (s *service) StopRun(ctx context.Context, id, runID string) error {
	if strings.HasPrefix(runID, "cv_") {
		return s.stopCanvasVideo(ctx, id, runID)
	}
	if strings.HasPrefix(runID, "br_") {
		return s.stopBrowserVideo(ctx, id, runID)
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	s.mu.Lock()
	r, ok := s.runs[runID]
	s.mu.Unlock()
	if !ok || r.wfID != id || r.ownerID != u.ID {
		if repo, has := s.repo.(independentRunRepository); has {
			run, err := repo.LoadIndependentRun(ctx, id, runID)
			if err != nil {
				return err
			}
			if run.Status != "running" {
				return nil
			}
			return errs.Conflict(60065, "原任务提交结果待核对，暂时不能确认已停止，请先核对原生成结果")
		}
		return ErrRunNotFound
	}
	r.cancel()
	return nil
}

/* ---------- 执行引擎 ---------- */

// 提示词组装使用的标记(内置模拟执行器也依赖它拆解展示)。

// execute 按依赖拓扑调度:上游全部完成的节点立即并行启动,直到全部完成或被停止。
// retained 为本次不执行的节点：已有结果保留，尚未运行的仍为 idle，不伪装为完成。
func (s *service) execute(ctx context.Context, wf WorkflowDTO, r *liveRun, retained map[string]NodeRunDTO) {
	defer r.cancel()
	defer releaseAdmissions(r.admissions)

	anyFailed := s.schedule(ctx, wf, r, retained)
	// 收尾
	r.mu.Lock()
	r.finishedAt = time.Now()
	switch {
	case ctx.Err() != nil:
		r.status = "stopped"
		for id, st := range r.states {
			if st.Status == "running" {
				st.Status = "queued"
				r.touch(id)
			}
		}
		r.log("info", "已手动停止,未完成任务回到排队状态")
	case anyFailed:
		r.status = "failed"
		r.log("error", "工作流结束:存在失败任务")
	default:
		r.status = "done"
		r.log("ok", fmt.Sprintf("本次运行完成:%d 个任务执行成功，%d 个任务未参与本次执行", len(wf.Nodes)-len(retained), len(retained)))
	}
	// 先生成最终快照，再把对外状态暂时保持为 running；只有快照落盘完成后才暴露结束状态，
	// 避免前端刚看到 done 就立即续跑时读到尚未写完的历史。
	snap := r.snapshotLocked()
	for nodeID, trace := range r.usage {
		if trace == nil {
			continue
		}
		state := snap.States[nodeID]
		if ctx.Err() != nil {
			trace.finish("cancelled", ctx.Err(), state.Usage, false)
		} else if state.Status == "failed" {
			trace.finish("skipped", fmt.Errorf("%s", state.Error), state.Usage, false)
		}
	}
	finalStatus := r.status
	r.status = "running"
	r.mu.Unlock()

	// 快照落盘(最近运行 + 历史,新的在前,最多保留 maxRunHistory 条);
	// 按工作流加锁，防止与自动保存交错覆盖。
	persistCtx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: r.ownerID})
	unlock := s.lockWorkflow(persistCtx, r.wfID)
	f, err := s.repo.Load(persistCtx, r.wfID)
	if err == nil {
		archiveNodeResults(&f.Workflow, append([]RunDTO{snap}, f.Runs...))
		for i := range f.Workflow.Nodes {
			node := &f.Workflow.Nodes[i]
			if state, ok := snap.States[node.ID]; ok && state.Status == "done" && state.GenerationID == snap.ID+":"+node.ID {
				node.ResultCurrentID = ""
			}
		}
		f.LastRun = &snap
		delete(f.AcceptedRuns, r.id)
		f.Runs = append([]RunDTO{snap}, f.Runs...)
		if len(f.Runs) > maxRunHistory {
			f.Runs = f.Runs[:maxRunHistory]
		}
		if err := s.withTx(persistCtx, func(ctx context.Context) error { return s.repo.Store(ctx, f) }); err != nil {
			s.logger.Error("persist run snapshot", slog.String("workflowID", r.wfID), slog.Any("err", err))
		}
	}
	unlock()
	r.mu.Lock()
	r.status = finalStatus
	r.version++
	r.mu.Unlock()
}

// runNode 执行公共流程:汇聚上游 → 调用独立任务实现 → 写状态与产物。
// 每个任务只有一份输入：有连线时取上游原文，无连线时读取起始内容。
func (s *service) runNode(ctx context.Context, n NodeDTO, upIDs []string, nodeByID map[string]NodeDTO, r *liveRun, doneCh chan<- string) {
	ctx = withAdmission(ctx, r.admissions[n.ID])
	trace := r.usage[n.ID]
	ctx = withUsage(ctx, trace)
	if n.Role == roleVideo && !n.MediaDisplayOnly {
		ctx = videoProgressContext(ctx, r, n.ID)
		contract.ReportVideoStage(ctx, "preparing")
	}
	trace.running()
	task := s.taskFor(ctx, n)
	req := taskRequest(n, r.id)
	metadata := task.Metadata(ctx, req)
	trace.event("info", metadata.StartMessage)
	req, err := s.prepareNodeRequest(ctx, n, upIDs, nodeByID, r, req, metadata)
	s.executeNodeRequest(ctx, n, r, req, err, doneCh)
}

// executeNodeRequest 执行已经固定的输入；独立入口不重新读取草稿或参考素材。
func (s *service) executeNodeRequest(ctx context.Context, n NodeDTO, r *liveRun, req contract.RequestDTO, err error, doneCh chan<- string) {
	trace := r.usage[n.ID]
	task := s.taskFor(ctx, n)
	start := time.Now()
	var result contract.ResultDTO
	var usage *meter.Usage
	billingID := r.id + ":" + n.ID
	ctx = rating.WithOperation(ctx, r.id)
	ownParams := req.Video
	if n.Role == roleVideo && strings.HasPrefix(n.Model, "user:") {
		ownParams = videoPricingParams(s.videoProviderFor(ctx, n.Model), req.Video)
	}
	billed := false
	if err == nil && s.billing != nil && n.Role == roleVideo && !n.MediaDisplayOnly && !strings.HasPrefix(n.Model, "user:") {
		if admission := admissionFrom(ctx, "video"); admission != nil && len(admission.targets) > 0 && admission.targets[0].Price != nil {
			target := admission.targets[0]
			params := videoPricingParams(routeVideoGenerator(target, admission.group.Model, s.videoModels.resolver), req.Video)
			var quote meter.Usage
			quote, err = quoteUsage(ctx, billingID, target.Price, videoSpecification(params), -1, -1, int64(params.DurationSec)*1000)
			if err == nil {
				err = s.authorizeLegacyQuote(ctx, &quote, admission, -1, -1, int64(params.DurationSec)*1000)
			}
			if accepted, ok := ctx.Value(billingQuoteKey{}).(*rating.Settlement); ok && accepted != nil {
				quote = meter.Usage{Status: "pending", Billing: accepted}
				if accepted.Quote != nil && accepted.Quote.EstimateKnown {
					quote.EstimatedCost = rating.Yuan(accepted.Quote.EstimatedMicros)
				}
			}
			if err == nil {
				ctx = withBillingQuote(ctx, quote)
				usage = &quote
				err = s.beginImageBilling(ctx, r.ownerID, billingID, n.Title, quote)
			}
		} else {
			err = s.billing.Begin(ctx, r.ownerID, billingID, n.Title)
		}
		billed = err == nil
	}
	if err == nil {
		ctx = meter.WithObserver(ctx, func(u meter.Usage) error {
			u = billingUsage(ctx, u)
			if n.Role == roleVideo && strings.HasPrefix(n.Model, "user:") {
				if ownParams.DurationSec > 0 {
					duration := int64(ownParams.DurationSec) * 1000
					u.DurationMS = &duration
					u.DurationSec = ownParams.DurationSec
				}
				if u.Resolution == "" {
					u.Resolution = ownParams.Resolution
				}
				u = s.ownedVideoUsage(ctx, n.Model, billingID, u)
			}
			trace.receipt(u)
			if billed {
				chargeCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
				defer cancel()
				if e := s.billing.Observe(chargeCtx, r.ownerID, billingID, u); e != nil {
					return e
				}
			}
			if usage == nil {
				usage = &meter.Usage{}
			}
			if u.TaskID != "" {
				usage.TaskID = u.TaskID
			}
			usage.Status = u.Status
			if u.EstimatedCost != "" {
				usage.EstimatedCost = u.EstimatedCost
			}
			usage.CopyPricing(u)
			if u.Tokens != nil {
				usage.Tokens = u.Tokens
			}
			if u.Settled {
				usage.ActualCost = u.ActualCost
				usage.Settled = true
			}
			r.mu.Lock()
			copyUsage := *usage
			r.states[n.ID].Usage = &copyUsage
			r.touch(n.ID)
			r.mu.Unlock()
			return nil
		})
		result, err = task.Execute(ctx, req)
		if err == nil && len(result.CanvasNodes) > 0 {
			var created []string
			created, err = s.persistCanvasNodes(ctx, r.wfID, r.id, n, result.CanvasNodes)
			if err == nil {
				var submitted int
				submitted, err = s.submitCanvasImages(ctx, r.wfID, r.id, created)
				result.Output = fmt.Sprintf("已创建 %d 个图片任务块，%d 个已自动提交生成；图片结果将在对应任务块中更新。", len(created), submitted)
				result.Logs = append(result.Logs, contract.LogDTO{Level: "info", Message: result.Output})
			}
		}
	}
	if billed {
		usage = s.finishGenerationBilling(ctx, r.ownerID, billingID, usage, err != nil)
	}
	for _, entry := range result.Logs {
		trace.event(entry.Level, entry.Message)
	}
	trace.finish(usageOutcome(err), err, usage, billed)

	r.mu.Lock()
	st := r.states[n.ID]
	st.Queue = nil
	st.Usage = usage
	st.DurationMs = time.Since(start).Milliseconds()
	for _, entry := range result.Logs {
		r.log(entry.Level, entry.Message)
	}
	if err != nil {
		if ctx.Err() != nil {
			st.Status = "queued" // 停止导致的中断,回到排队
		} else {
			st.Status = "failed"
			st.Error = err.Error()
			r.log("error", fmt.Sprintf("「%s」执行失败:%v", n.Title, err))
		}
	} else {
		st.Status = "done"
		st.GenerationID = r.id + ":" + n.ID
		st.InputSnapshot = &InputSnapshotDTO{Prompt: req.Input, Model: n.Model}
		st.Output = result.Output
		st.OutputAssetID = result.OutputAssetID
		st.OutputMime = result.OutputMime
		st.Tokens = result.Tokens
		st.VideoSnapshot = videoSnapshotDTO(n.Model, result.VideoSnapshot)
		if st.VideoProgress != nil {
			st.VideoProgress = contract.VideoStage("done")
		}
		r.log("ok", fmt.Sprintf("「%s」完成(%.1fs)", n.Title, float64(st.DurationMs)/1000))
	}
	r.touch(n.ID)
	r.mu.Unlock()
	doneCh <- n.ID
}

/* ---------- 运行历史 ---------- */

func (s *service) RunHistory(ctx context.Context, id string) ([]RunDTO, error) {
	if _, err := workflowUser(ctx); err != nil {
		return nil, err
	}
	f, err := s.repo.Load(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("run history of %s: %w", id, err)
	}
	if f.Runs == nil {
		return []RunDTO{}, nil
	}
	return f.Runs, nil
}

func clip(s string, n int) string {
	runes := []rune(s)
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string(runes[:n]) + "…"
}
