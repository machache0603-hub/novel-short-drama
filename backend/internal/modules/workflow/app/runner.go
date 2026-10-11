package app

import (
	"backend/internal/pkg/meter"
	"context"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/ctxutil"
)

// liveRun 一次运行的实时状态,轮询接口读取它;结束后快照落盘为 LastRun。
type liveRun struct {
	mu            sync.Mutex
	id            string
	wfID          string
	ownerID       int64
	status        string // running / done / failed / stopped
	startedAt     time.Time
	finishedAt    time.Time
	states        map[string]*NodeRunDTO
	logs          []LogEntry
	memory        []MemoryEntry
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
		ID: r.id, Status: r.status,
		StartedAt: r.startedAt.Format(time.RFC3339),
		States:    map[string]NodeRunDTO{},
		Logs:      append([]LogEntry{}, r.logs...),
		Memory:    append([]MemoryEntry{}, r.memory...),
	}
	if !r.finishedAt.IsZero() {
		dto.FinishedAt = r.finishedAt.Format(time.RFC3339)
	}
	for id, st := range r.states {
		dto.States[id] = *st
	}
	return dto
}

/* ---------- 启动 / 查询 / 停止 ---------- */

const (
	runModeSingle = "single"
	maxRunHistory = 10 // 保留的运行历史条数
)

// StartRun 启动一次运行。from 非空时按 mode 重跑当前节点,
// single 仅重跑当前,downstream/空重跑当前及全部下游；其余节点保留历史状态，不参与执行。
func (s *service) StartRun(ctx context.Context, id, from, mode string) (string, error) {
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	u, err := workflowUser(ctx)
	if err != nil {
		return "", err
	}
	if s.workflowImageJobRunning(u.ID, id) {
		return "", ErrAlreadyRun
	}
	f, err := s.loadLatest(ctx, id)
	if err != nil {
		return "", fmt.Errorf("start run of %s: %w", id, err)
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
			if running {
				s.mu.Unlock()
				return "", ErrAlreadyRun
			}
			// 同一工作流已结束的旧运行从注册表清除(快照已落盘,前端轮询早已停止),
			// 防止注册表随运行次数无限增长
			delete(s.runs, runID)
		}
	}
	baseCtx := ctxutil.WithCurrentUser(context.Background(), u)
	runCtx, cancel := context.WithCancel(baseCtx)
	r := &liveRun{
		id: "rn_" + randHex(6), wfID: id, ownerID: u.ID, status: "running",
		startedAt: time.Now(), states: map[string]*NodeRunDTO{}, cancel: cancel,
		// 记忆池以持久化内容为初始:手动预置与上次运行的写入都可被本次读取,同键覆盖
		memory: append([]MemoryEntry{}, f.Memory...),
	}
	for _, n := range f.Workflow.Nodes {
		if st, ok := retained[n.ID]; ok {
			copied := st
			r.states[n.ID] = &copied
		} else {
			r.states[n.ID] = &NodeRunDTO{Status: "queued"}
		}
		r.touch(n.ID)
	}
	if from != "" {
		if mode == runModeSingle {
			r.log("info", fmt.Sprintf("仅重跑「%s」:%d 个任务不参与本次执行，已有结果保留", nodeTitle(f.Workflow.Nodes, from), len(retained)))
		} else {
			r.log("info", fmt.Sprintf("从「%s」续跑:%d 个任务不参与本次执行，当前及下游重新执行", nodeTitle(f.Workflow.Nodes, from), len(retained)))
		}
	} else {
		r.log("info", fmt.Sprintf("工作流启动:%d 个任务,记忆池继承 %d 条已有条目(默认执行器:%s)", len(f.Workflow.Nodes), len(f.Memory), s.providerFor(ctx, "").Name()))
	}
	s.runs[r.id] = r
	s.mu.Unlock()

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
	u, err := workflowUser(ctx)
	if err != nil {
		return RunDTO{}, err
	}
	s.mu.Lock()
	r, ok := s.runs[runID]
	s.mu.Unlock()
	if !ok || r.wfID != id || r.ownerID != u.ID {
		return RunDTO{}, ErrRunNotFound
	}
	return r.snapshot(), nil
}

func (s *service) StopRun(ctx context.Context, id, runID string) error {
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	s.mu.Lock()
	r, ok := s.runs[runID]
	s.mu.Unlock()
	if !ok || r.wfID != id || r.ownerID != u.ID {
		return ErrRunNotFound
	}
	r.cancel()
	return nil
}

/* ---------- 执行引擎 ---------- */

// 提示词组装使用的标记(内置模拟执行器也依赖它拆解展示)。
const memPoolHeader = contract.MemoryHeader

// execute 按依赖拓扑调度:上游全部完成的节点立即并行启动,直到全部完成或被停止。
// retained 为本次不执行的节点：已有结果保留，尚未运行的仍为 idle，不伪装为完成。
func (s *service) execute(ctx context.Context, wf WorkflowDTO, r *liveRun, retained map[string]NodeRunDTO) {
	defer r.cancel()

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
	finalStatus := r.status
	r.status = "running"
	r.mu.Unlock()

	// 快照落盘(记忆池 + 最近运行 + 历史,新的在前,最多保留 maxRunHistory 条);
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
		f.Memory = snap.Memory
		f.LastRun = &snap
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

// runNode 执行公共流程:汇聚上游 → 调用独立任务实现 → 写状态和记忆池。
// 每个任务只有一份输入：有连线时取上游原文，无连线时读取起始内容。
func (s *service) runNode(ctx context.Context, n NodeDTO, upIDs []string, nodeByID map[string]NodeDTO, r *liveRun, doneCh chan<- string) {
	task := s.taskFor(ctx, n)
	req := taskRequest(n, r.id)
	metadata := task.Metadata(ctx, req)
	req, err := s.prepareNodeRequest(ctx, n, upIDs, nodeByID, r, req, metadata)
	start := time.Now()
	var result contract.ResultDTO
	var usage *meter.Usage
	billingID := r.id + ":" + n.ID
	billed := false
	if err == nil && s.billing != nil && n.Role == roleVideo && !n.MediaDisplayOnly {
		err = s.billing.Begin(ctx, r.ownerID, billingID, n.Title)
		billed = err == nil
	}
	if err == nil {
		ctx = meter.WithObserver(ctx, func(u meter.Usage) error {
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
	if billed && (usage == nil || !usage.Settled) {
		if usage == nil {
			usage = &meter.Usage{}
		}
		usage.Status = "待核对"
		finishCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		if e := s.billing.Finish(finishCtx, r.ownerID, billingID); e != nil {
			s.logger.Error("记录待核对消费失败")
		}
		cancel()
	}

	r.mu.Lock()
	st := r.states[n.ID]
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
		// 声明的记忆池写入
		for _, key := range n.Writes {
			upsertMemory(r, key, clip(result.Output, 120), n.Title, readersOf(key, nodeByID))
		}
		extra := ""
		if len(n.Writes) > 0 {
			extra = " · 写入记忆池:" + strings.Join(n.Writes, "、")
		}
		r.log("ok", fmt.Sprintf("「%s」完成(%.1fs)%s", n.Title, float64(st.DurationMs)/1000, extra))
	}
	r.touch(n.ID)
	r.mu.Unlock()
	doneCh <- n.ID
}

/* ---------- 记忆池手动维护与运行历史 ---------- */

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

// UpsertMemory 手动写入/更新记忆池条目(写入者标记为「手动」),返回更新后的记忆池。
// 运行开始时以持久化记忆池为初始,手动预置的条目会被后续任务读取。
func (s *service) UpsertMemory(ctx context.Context, id, key, value string) ([]MemoryEntry, error) {
	if _, err := workflowUser(ctx); err != nil {
		return nil, err
	}
	key = strings.TrimSpace(key)
	if key == "" {
		return nil, ErrEmptyMemoryKey
	}
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	f, err := s.loadDefinition(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("upsert memory of %s: %w", id, err)
	}
	nodeByID := map[string]NodeDTO{}
	for _, n := range f.Workflow.Nodes {
		nodeByID[n.ID] = n
	}
	now := time.Now().Format(time.RFC3339)
	found := false
	for i := range f.Memory {
		if f.Memory[i].Key == key {
			f.Memory[i].Value = value
			f.Memory[i].By = "手动"
			f.Memory[i].UpdatedAt = now
			found = true
			break
		}
	}
	if !found {
		f.Memory = append(f.Memory, MemoryEntry{Key: key, Value: value, By: "手动", ReadBy: readersOf(key, nodeByID), UpdatedAt: now})
	}
	if err := s.storeDefinition(ctx, f); err != nil {
		return nil, fmt.Errorf("upsert memory of %s: %w", id, err)
	}
	return f.Memory, nil
}

func (s *service) DeleteMemory(ctx context.Context, id, key string) ([]MemoryEntry, error) {
	if _, err := workflowUser(ctx); err != nil {
		return nil, err
	}
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	f, err := s.loadDefinition(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("delete memory of %s: %w", id, err)
	}
	kept := make([]MemoryEntry, 0, len(f.Memory))
	for _, m := range f.Memory {
		if m.Key != key {
			kept = append(kept, m)
		}
	}
	f.Memory = kept
	if err := s.storeDefinition(ctx, f); err != nil {
		return nil, fmt.Errorf("delete memory of %s: %w", id, err)
	}
	return f.Memory, nil
}

/* ---------- 记忆池 ---------- */

func upsertMemory(r *liveRun, key, value, by string, readBy []string) {
	for i := range r.memory {
		if r.memory[i].Key == key {
			r.memory[i].Value = value
			r.memory[i].By = by
			r.memory[i].UpdatedAt = nowStr()
			return
		}
	}
	r.memory = append(r.memory, MemoryEntry{Key: key, Value: value, By: by, ReadBy: readBy, UpdatedAt: nowStr()})
}

func readersOf(key string, nodeByID map[string]NodeDTO) []string {
	readers := []string{}
	for _, n := range nodeByID {
		for _, rd := range n.Reads {
			if rd == key {
				readers = append(readers, n.Title)
			}
		}
	}
	return readers
}

func memoryContext(mem []MemoryEntry) string {
	if len(mem) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString(memPoolHeader + "(所有任务共用的既定设定,输出必须与之保持一致)\n")
	for _, m := range mem {
		fmt.Fprintf(&b, "- %s:%s\n", m.Key, m.Value)
	}
	return b.String()
}

func clip(s string, n int) string {
	runes := []rune(s)
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string(runes[:n]) + "…"
}
