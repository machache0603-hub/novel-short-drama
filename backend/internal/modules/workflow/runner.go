package workflow

import (
	"context"
	"fmt"
	"log/slog"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"backend/internal/pkg/ctxutil"
)

// liveRun 一次运行的实时状态,轮询接口读取它;结束后快照落盘为 LastRun。
type liveRun struct {
	mu         sync.Mutex
	id         string
	wfID       string
	ownerID    int64
	status     string // running / done / failed / stopped
	startedAt  time.Time
	finishedAt time.Time
	states     map[string]*NodeRunDTO
	logs       []LogEntry
	memory     []MemoryEntry
	cancel     context.CancelFunc
}

func (r *liveRun) log(level, msg string) {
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

const runModeSingle = "single"

// StartRun 启动一次运行。from 非空时按 mode 重跑当前节点,
// single 仅重跑当前,downstream/空重跑当前及全部下游;其余节点复用上次已完成的输出。
func (s *service) StartRun(ctx context.Context, id, from, mode string) (string, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return "", err
	}
	f, err := s.repo.Load(ctx, id)
	if err != nil {
		return "", fmt.Errorf("start run of %s: %w", id, err)
	}
	if len(f.Workflow.Nodes) == 0 {
		return "", ErrEmptyFlow
	}
	if err := validateGraph(f.Workflow.Nodes, f.Workflow.Edges); err != nil {
		return "", err
	}
	reused, err := reusableStates(f, from, mode)
	if err != nil {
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
		if st, ok := reused[n.ID]; ok {
			copied := st
			r.states[n.ID] = &copied
		} else {
			r.states[n.ID] = &NodeRunDTO{Status: "queued"}
		}
	}
	if from != "" {
		if mode == runModeSingle {
			r.log("info", fmt.Sprintf("仅重跑「%s」:%d 个任务复用上次输出", nodeTitle(f.Workflow.Nodes, from), len(reused)))
		} else {
			r.log("info", fmt.Sprintf("从「%s」续跑:%d 个任务复用上次输出,其余重新执行", nodeTitle(f.Workflow.Nodes, from), len(reused)))
		}
	} else {
		r.log("info", fmt.Sprintf("工作流启动:%d 个任务,记忆池继承 %d 条已有条目(默认执行器:%s)", len(f.Workflow.Nodes), len(f.Memory), s.providerFor(ctx, "").Name()))
	}
	if n := countWithInstr(f.Workflow.Nodes); n > 0 {
		r.log("info", fmt.Sprintf("%d 个任务配置了任务指令,运行时各自附加在本任务提示词之前", n))
	}
	s.runs[r.id] = r
	s.mu.Unlock()

	go s.execute(runCtx, f.Workflow, r, reused)
	return r.id, nil
}

// reusableStates 计算重跑时可复用的节点状态。single 只重跑 from,
// 其他模式重跑 from 及其全部下游;其余节点必须在上次运行中完成(done)。
func reusableStates(f workflowFile, from, mode string) (map[string]NodeRunDTO, error) {
	reused := map[string]NodeRunDTO{}
	if from == "" {
		return reused, nil
	}
	found := false
	for _, n := range f.Workflow.Nodes {
		if n.ID == from {
			found = true
			break
		}
	}
	if !found {
		return nil, ErrNodeNotFound
	}
	if f.LastRun == nil {
		return nil, ErrNoReusableRun
	}
	// 默认计算 from 的下游闭包(含自身);single 仅保留自身。
	rerun := map[string]bool{from: true}
	if mode != runModeSingle {
		for changed := true; changed; {
			changed = false
			for _, e := range f.Workflow.Edges {
				if rerun[e.From] && !rerun[e.To] {
					rerun[e.To] = true
					changed = true
				}
			}
		}
	}
	for _, n := range f.Workflow.Nodes {
		if rerun[n.ID] {
			continue
		}
		st, ok := f.LastRun.States[n.ID]
		if !ok || st.Status != "done" {
			return nil, ErrNoReusableRun
		}
		reused[n.ID] = st
	}
	return reused, nil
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
const (
	nodeInstrHeader = "[任务指令](仅对本任务生效)"
	taskInstrHeader = "[本任务提示词]"
	memPoolHeader   = "[共享记忆池]"
)

// countWithInstr 统计配置了任务指令的 AI 节点数。
func countWithInstr(nodes []NodeDTO) int {
	n := 0
	for _, node := range nodes {
		if !node.IO && strings.TrimSpace(node.Instructions) != "" {
			n++
		}
	}
	return n
}

// buildInstruction 组装单个任务的最终提示词:本任务指令 → 本任务提示词 → 记忆池。
// 指令与提示词都是任务级、互相独立;任务之间只共享记忆池。
func buildInstruction(nodeInstructions, nodePrompt, memCtx string) string {
	instruction := nodePrompt
	if nodeInstructions != "" {
		instruction = nodeInstrHeader + "\n" + nodeInstructions + "\n\n" + taskInstrHeader + "\n" + nodePrompt
	}
	if memCtx != "" {
		instruction += "\n\n" + memCtx
	}
	return instruction
}

// splitInstruction 从组装结果里拆回任务指令与任务提示词(无任务指令时 instr 为空)。
func splitInstruction(instruction string) (instr, prompt string) {
	prompt = instruction
	if strings.HasPrefix(instruction, nodeInstrHeader) {
		rest := strings.TrimPrefix(instruction, nodeInstrHeader+"\n")
		if parts := strings.SplitN(rest, "\n\n"+taskInstrHeader+"\n", 2); len(parts) == 2 {
			instr, prompt = parts[0], parts[1]
		} else {
			prompt = rest
		}
	}
	if i := strings.Index(prompt, "\n\n"+memPoolHeader); i >= 0 {
		prompt = prompt[:i]
	}
	return instr, prompt
}

// execute 按依赖拓扑调度:上游全部完成的节点立即并行启动,直到全部完成或被停止。
// reused 为续跑时直接复用上次输出的节点(视作已完成,不再执行)。
func (s *service) execute(ctx context.Context, wf WorkflowDTO, r *liveRun, reused map[string]NodeRunDTO) {
	defer r.cancel()

	deps := map[string][]string{}
	for _, e := range wf.Edges {
		deps[e.To] = append(deps[e.To], e.From)
	}
	nodeByID := map[string]NodeDTO{}
	for _, n := range wf.Nodes {
		nodeByID[n.ID] = n
	}

	doneCh := make(chan string)
	launched := map[string]bool{}
	completed := map[string]bool{}
	runningCnt := 0
	anyFailed := false
	for id := range reused {
		launched[id] = true
		completed[id] = true
		r.mu.Lock()
		r.log("info", fmt.Sprintf("「%s」复用上次输出,跳过执行", nodeByID[id].Title))
		r.mu.Unlock()
	}

	for {
		// 调度所有就绪节点
		if ctx.Err() == nil {
			for _, n := range wf.Nodes {
				if launched[n.ID] {
					continue
				}
				ready := true
				failedUp := false
				for _, d := range deps[n.ID] {
					if !completed[d] {
						ready = false
					}
					r.mu.Lock()
					if st := r.states[d]; st != nil && st.Status == "failed" {
						failedUp = true
					}
					r.mu.Unlock()
				}
				if failedUp {
					launched[n.ID] = true
					r.mu.Lock()
					r.states[n.ID].Status = "failed"
					r.states[n.ID].Error = "上游任务失败,已跳过"
					r.log("error", fmt.Sprintf("「%s」因上游失败被跳过", n.Title))
					r.mu.Unlock()
					anyFailed = true
					completed[n.ID] = true
					continue
				}
				if ready {
					launched[n.ID] = true
					runningCnt++
					go s.runNode(ctx, n, deps[n.ID], nodeByID, r, doneCh)
				}
			}
		}
		if runningCnt == 0 {
			break
		}
		id := <-doneCh
		runningCnt--
		completed[id] = true
		r.mu.Lock()
		if r.states[id].Status == "failed" {
			anyFailed = true
		}
		r.mu.Unlock()
	}

	// 收尾
	r.mu.Lock()
	r.finishedAt = time.Now()
	switch {
	case ctx.Err() != nil:
		r.status = "stopped"
		for _, st := range r.states {
			if st.Status == "running" {
				st.Status = "queued"
			}
		}
		r.log("info", "已手动停止,未完成任务回到排队状态")
	case anyFailed:
		r.status = "failed"
		r.log("error", "工作流结束:存在失败任务")
	default:
		r.status = "done"
		r.log("ok", "工作流结束:全部任务完成,产物已生成")
	}
	// 先生成最终快照，再把对外状态暂时保持为 running；只有快照落盘完成后才暴露结束状态，
	// 避免前端刚看到 done 就立即续跑时读到尚未写完的历史。
	snap := r.snapshotLocked()
	finalStatus := r.status
	r.status = "running"
	r.mu.Unlock()

	// 快照落盘(记忆池 + 最近运行 + 历史,新的在前,最多保留 maxRunHistory 条);
	// persistMu 防止与前端自动保存的 Load→Store 交错覆盖
	s.persistMu.Lock()
	persistCtx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: r.ownerID})
	f, err := s.repo.Load(persistCtx, r.wfID)
	if err == nil {
		f.Memory = snap.Memory
		f.LastRun = &snap
		f.Runs = append([]RunDTO{snap}, f.Runs...)
		if len(f.Runs) > maxRunHistory {
			f.Runs = f.Runs[:maxRunHistory]
		}
		if err := s.repo.Store(persistCtx, f); err != nil {
			s.logger.Error("persist run snapshot", slog.String("workflowID", r.wfID), slog.Any("err", err))
		}
	}
	s.persistMu.Unlock()
	r.mu.Lock()
	r.status = finalStatus
	r.mu.Unlock()
}

// runNode 执行单个节点:汇聚上游输出为输入 → 调 AI(或 IO 直通)→ 写记忆池。
// 最终提示词组成:本任务指令 → 本任务提示词 → 记忆池上下文(记忆池是任务间唯一共享的部分)。
func (s *service) runNode(ctx context.Context, n NodeDTO, upIDs []string, nodeByID map[string]NodeDTO, r *liveRun, doneCh chan<- string) {
	provider := s.providerFor(ctx, n.Model)
	// 附件内容读取有 IO,放在锁外;结果与日志进锁后统一落地
	attTexts, attImages, attAudios, attLogs := s.loadAttachments(ctx, n)
	// 解析指令/提示词/输入里的 {{附件:名称}} 引用:文本附件内联到引用处(不再追加),
	// 图片附件替换为【图片附件·名称】标记(图片本体随请求带文件名标签下发)
	textByName := make(map[string]string, len(attTexts))
	for _, t := range attTexts {
		textByName[t.name] = t.content
	}
	imgNames := make(map[string]bool, len(attImages))
	for _, im := range attImages {
		imgNames[im.name] = true
	}
	inlined := map[string]bool{}
	instructions := resolveAttachmentRefs(n.Instructions, textByName, imgNames, inlined)
	prompt := resolveAttachmentRefs(n.Instr, textByName, imgNames, inlined)
	inputText := resolveAttachmentRefs(n.Input, textByName, imgNames, inlined)
	// 解析 {{图片:节点ID:名称}} 引用:读取被引用节点(通常是上游图片块)的图片并入本次请求
	refImages, refLogs := s.resolveNodeImageRefs(ctx, n.Title, []*string{&instructions, &prompt, &inputText}, nodeByID, len(attImages))
	attImages = append(attImages, refImages...)
	attLogs = append(attLogs, refLogs...)
	// 解析 {{角色:名字}} 引用:注入角色卡摘要文本 + 主形象图
	charBriefs, charImages, charLogs := s.resolveCharacterRefs(ctx, n.Title, []*string{&instructions, &prompt, &inputText}, len(attImages))
	attImages = append(attImages, charImages...)
	attLogs = append(attLogs, charLogs...)
	// 视频节点:按节点的视频模型引用解析执行器(多厂商 driver,见 video.go / video_models.go)
	var videoGen videoGenerator
	if n.Role == roleVideo {
		videoGen = s.videoProviderFor(ctx, n.Model)
	}
	r.mu.Lock()
	r.states[n.ID].Status = "running"
	switch {
	case n.Role == roleImage:
		r.log("info", fmt.Sprintf("「%s」开始执行(图片块,直通)", n.Title))
	case n.Role == roleVideo:
		msg := fmt.Sprintf("「%s」开始执行(视频生成,接入 %s)", n.Title, videoGen.Name())
		if n.Video != nil {
			if pt := videoParamsText(videoParams(*n.Video)); pt != "" {
				msg += "(" + pt + ")"
			}
		}
		r.log("info", msg)
	case n.IO:
		r.log("info", fmt.Sprintf("「%s」开始执行(IO 节点,直通)", n.Title))
	default:
		r.log("info", fmt.Sprintf("「%s」开始执行(接入 %s)", n.Title, provider.Name()))
	}
	for _, l := range attLogs {
		r.log(l.level, l.msg)
	}
	for _, t := range attTexts {
		if inlined[t.name] {
			r.log("info", fmt.Sprintf("「%s」文本附件「%s」已按 {{附件:名称}} 引用内联", n.Title, t.name))
		} else {
			r.log("info", fmt.Sprintf("「%s」已注入文本附件「%s」", n.Title, t.name))
		}
	}
	if len(attImages) > 0 && n.Role != roleVideo {
		if _, ok := provider.(visionCapable); !ok {
			r.log("info", fmt.Sprintf("「%s」当前模型不支持图片输入,已忽略 %d 张图片附件", n.Title, len(attImages)))
			attImages = nil
		}
	}
	// 组装输入:override 模式下 Input 就是用户编辑后的完整当前输入,不再叠加上游;
	// auto/旧数据则继续按「本任务输入 + 附件 + 全部上游输出」自动汇聚。
	var parts []string
	if strings.TrimSpace(inputText) != "" {
		parts = append(parts, inputText)
	}
	for _, t := range attTexts {
		if !inlined[t.name] {
			parts = append(parts, fmt.Sprintf("【附件·%s】\n%s", t.name, t.content))
		}
	}
	parts = append(parts, charBriefs...)
	if n.InputMode != "override" {
		for _, up := range upIDs {
			if st := r.states[up]; st != nil && st.Output != "" {
				parts = append(parts, fmt.Sprintf("【来自 %s】\n%s", nodeByID[up].Title, st.Output))
			}
		}
	}
	memCtx := memoryContext(r.memory)
	r.mu.Unlock()

	input := strings.Join(parts, "\n\n----\n\n")
	start := time.Now()
	var output string
	var outputAssetID, outputMime string
	var tokens int
	var err error

	switch {
	case n.Role == roleImage:
		// 图片块直通:输出图片清单文本,图片本体由下游经 {{图片:节点ID:名称}} 引用
		output = imageBlockOutput(n)
	case n.Role == roleVideo:
		// 视频生成:提示词 + 参考图 + 参考音频 → 产物写回资产库
		// 视频块的生成提示词 = 本任务指令/提示词 + 输入(上游输出)正文;
		// 输入即提示词:节点自己没写提示词时,上游输出直接作为完整提示词
		videoPrompt := strings.TrimSpace(buildInstruction(instructions, prompt, memCtx))
		if input != "" {
			if videoPrompt == "" {
				videoPrompt = input
			} else {
				videoPrompt += "\n\n" + input
			}
		}
		vreq := videoRequest{Prompt: videoPrompt, Images: attImages, Audios: attAudios}
		if n.Video != nil {
			vreq.Params = videoParams(*n.Video)
		}
		var media mediaOutput
		media, tokens, err = videoGen.GenerateVideo(ctx, vreq)
		if err == nil {
			if s.assetSink == nil {
				err = fmt.Errorf("资产模块未接入,无法保存视频产物")
			} else {
				name := fmt.Sprintf("%s-%s%s", n.Title, r.id, mediaFileExt(media.Mime))
				outputAssetID, err = s.assetSink.SaveAsset(ctx, mediaOutputDir, name, media.Data)
				if err == nil {
					outputMime = media.Mime
					output = fmt.Sprintf("【视频产物】已生成并存入资产库「%s/%s」(参考图 %d 张,参考音频 %d 段)",
						mediaOutputDir, name, len(attImages), len(attAudios))
				}
			}
		}
	case n.IO:
		// IO 节点直通:优先输入文本/上游汇聚结果,起点节点无输入时回落到提示词文本
		if input != "" {
			output = input
		} else {
			output = prompt
		}
	case len(attImages) > 0:
		// 走到这里必然实现了 visionCapable(上面已把不支持的清空)
		v := provider.(visionCapable)
		output, tokens, err = v.GenerateWithImages(ctx, buildInstruction(instructions, prompt, memCtx), input, attImages)
	default:
		output, tokens, err = provider.Generate(ctx, buildInstruction(instructions, prompt, memCtx), input)
	}

	r.mu.Lock()
	st := r.states[n.ID]
	st.DurationMs = time.Since(start).Milliseconds()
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
		st.Output = output
		st.OutputAssetID = outputAssetID
		st.OutputMime = outputMime
		st.Tokens = tokens
		// 声明的记忆池写入
		for _, key := range n.Writes {
			upsertMemory(r, key, clip(output, 120), n.Title, readersOf(key, nodeByID))
		}
		extra := ""
		if len(n.Writes) > 0 {
			extra = " · 写入记忆池:" + strings.Join(n.Writes, "、")
		}
		r.log("ok", fmt.Sprintf("「%s」完成(%.1fs)%s", n.Title, float64(st.DurationMs)/1000, extra))
	}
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
	s.persistMu.Lock()
	defer s.persistMu.Unlock()
	f, err := s.repo.Load(ctx, id)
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
	if err := s.repo.Store(ctx, f); err != nil {
		return nil, fmt.Errorf("upsert memory of %s: %w", id, err)
	}
	return f.Memory, nil
}

func (s *service) DeleteMemory(ctx context.Context, id, key string) ([]MemoryEntry, error) {
	if _, err := workflowUser(ctx); err != nil {
		return nil, err
	}
	s.persistMu.Lock()
	defer s.persistMu.Unlock()
	f, err := s.repo.Load(ctx, id)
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
	if err := s.repo.Store(ctx, f); err != nil {
		return nil, fmt.Errorf("delete memory of %s: %w", id, err)
	}
	return f.Memory, nil
}

/* ---------- 附件 ---------- */

const (
	maxAttachmentText   = 16000    // 单个文本附件注入上限(字符)
	maxAttachmentImages = 4        // 单节点图片附件上限(张)
	maxAttachmentImgLen = 5 << 20  // 单张图片附件上限(字节)
	maxAttachmentAudios = 2        // 视频生成节点参考音频上限(段)
	maxAttachmentAudLen = 10 << 20 // 单段参考音频上限(字节)
	maxRunHistory       = 10       // 保留的运行历史条数
	mediaOutputDir      = "工作流产物"  // 媒体产物写回资产库的目录
)

type attLog struct{ level, msg string }

// attText 一个已读取的文本附件。
type attText struct{ name, content string }

// attRefRe 匹配提示词/指令/输入中的附件引用写法 {{附件:名称}}(冒号中英文皆可)。
var attRefRe = regexp.MustCompile(`\{\{附件[::]\s*([^{}]+?)\s*\}\}`)

// imgNodeRefRe 匹配对其它节点(通常是上游图片块)图片的引用写法 {{图片:节点ID:名称}}。
var imgNodeRefRe = regexp.MustCompile(`\{\{图片[::]\s*([^:：{}]+?)\s*[::]\s*([^{}]+?)\s*\}\}`)

// resolveNodeImageRefs 把文本中的 {{图片:节点ID:名称}} 解析为图片输入:
// 按节点 ID 找到该节点的同名图片附件,读取内容加入 images,文本处替换为【图片·名称】标记;
// 同一图片被多处引用只读取一次;超出上限或读取失败的引用记日志。texts 就地改写。
func (s *service) resolveNodeImageRefs(ctx context.Context, title string, texts []*string, nodeByID map[string]NodeDTO, have int) (images []imageInput, logs []attLog) {
	seen := map[string]bool{}
	for _, t := range texts {
		if !strings.Contains(*t, "{{图片") {
			continue
		}
		*t = imgNodeRefRe.ReplaceAllStringFunc(*t, func(m string) string {
			sub := imgNodeRefRe.FindStringSubmatch(m)
			nodeID, name := strings.TrimSpace(sub[1]), strings.TrimSpace(sub[2])
			src, ok := nodeByID[nodeID]
			if !ok {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」图片引用指向的节点不存在,保留原文:%s", title, m)})
				return m
			}
			var ref *AttachmentDTO
			for i := range src.Attachments {
				if src.Attachments[i].Name == name {
					ref = &src.Attachments[i]
					break
				}
			}
			if ref == nil {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」在「%s」上找不到图片「%s」,保留原文", title, src.Title, name)})
				return m
			}
			marker := "【图片·" + name + "】"
			if seen[ref.AssetID] {
				return marker
			}
			if s.assets == nil {
				logs = append(logs, attLog{"error", fmt.Sprintf("「%s」图片引用「%s」无法读取:资产模块未接入", title, name)})
				return m
			}
			if have+len(images) >= maxAttachmentImages {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」图片总数超过 %d 张,引用「%s」已跳过", title, maxAttachmentImages, name)})
				return marker
			}
			file, err := s.assets.ReadAsset(ctx, ref.AssetID)
			if err != nil {
				logs = append(logs, attLog{"error", fmt.Sprintf("「%s」图片引用「%s」读取失败:%v", title, name, err)})
				return m
			}
			if len(file.Data) > maxAttachmentImgLen {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」图片引用「%s」超过 5MB,已跳过", title, name)})
				return marker
			}
			seen[ref.AssetID] = true
			images = append(images, imageInput{name: name, mime: file.Mime, data: file.Data})
			logs = append(logs, attLog{"info", fmt.Sprintf("「%s」已引用「%s」的图片「%s」", title, src.Title, name)})
			return marker
		})
	}
	return images, logs
}

// charRefRe 匹配角色卡引用写法 {{角色:名字}}(名字也可是别名,冒号中英文皆可)。
var charRefRe = regexp.MustCompile(`\{\{角色[::]\s*([^{}]+?)\s*\}\}`)

// characterBrief 展开一张角色卡为注入文本。
func characterBrief(c CharacterCard) string {
	var b strings.Builder
	fmt.Fprintf(&b, "【角色卡·%s】", c.Name)
	if len(c.Aliases) > 0 {
		fmt.Fprintf(&b, "(别名:%s)", strings.Join(c.Aliases, "、"))
	}
	if c.Description != "" {
		b.WriteString("\n" + c.Description)
	}
	if len(c.Relations) > 0 {
		b.WriteString("\n人物关系:" + strings.Join(c.Relations, ";"))
	}
	return b.String()
}

// resolveCharacterRefs 把文本中的 {{角色:名字}} 替换为【角色·名字】标记,
// 并收集:角色卡摘要文本(拼入任务输入)与主形象图(随请求下发,计入图片上限)。
// 同一角色多处引用只展开一次;找不到的引用保留原文并记日志。texts 就地改写。
func (s *service) resolveCharacterRefs(ctx context.Context, title string, texts []*string, have int) (briefs []string, images []imageInput, logs []attLog) {
	seen := map[string]bool{}
	for _, t := range texts {
		if !strings.Contains(*t, "{{角色") {
			continue
		}
		*t = charRefRe.ReplaceAllStringFunc(*t, func(m string) string {
			name := strings.TrimSpace(charRefRe.FindStringSubmatch(m)[1])
			if s.chars == nil {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」角色引用「%s」不可用:角色卡模块未接入,保留原文", title, name)})
				return m
			}
			card, err := s.chars.CharacterCard(ctx, name)
			if err != nil {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」找不到角色「%s」,保留原文", title, name)})
				return m
			}
			marker := "【角色·" + card.Name + "】"
			if seen[card.Name] {
				return marker
			}
			seen[card.Name] = true
			briefs = append(briefs, characterBrief(card))
			logs = append(logs, attLog{"info", fmt.Sprintf("「%s」已引用角色卡「%s」", title, card.Name)})
			if card.PrimaryAssetID == "" || s.assets == nil {
				return marker
			}
			if have+len(images) >= maxAttachmentImages {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」图片总数超过 %d 张,角色「%s」主形象已跳过", title, maxAttachmentImages, card.Name)})
				return marker
			}
			file, err := s.assets.ReadAsset(ctx, card.PrimaryAssetID)
			if err != nil {
				logs = append(logs, attLog{"error", fmt.Sprintf("「%s」角色「%s」主形象读取失败:%v", title, card.Name, err)})
				return marker
			}
			if len(file.Data) > maxAttachmentImgLen {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」角色「%s」主形象超过 5MB,已跳过", title, card.Name)})
				return marker
			}
			images = append(images, imageInput{name: card.Name + "·主形象", mime: file.Mime, data: file.Data})
			return marker
		})
	}
	return briefs, images, logs
}

// imageBlockOutput 图片块的直通输出:图片附件清单文本。
func imageBlockOutput(n NodeDTO) string {
	names := []string{}
	for _, a := range n.Attachments {
		if a.Kind == "img" {
			names = append(names, a.Name)
		}
	}
	if len(names) == 0 {
		return "【图片块】尚未挂载图片"
	}
	return fmt.Sprintf("【图片块】共 %d 张图片:%s(下游任务在指令/提示词/输入里输入 @ 可引用)", len(names), strings.Join(names, "、"))
}

// resolveAttachmentRefs 把文本中的 {{附件:名称}} 替换为对应文本附件的内容,
// 图片附件替换为【图片附件·名称】标记;名称对不上的引用保留原样。
// 被内联过的文本附件名记入 used,调用方据此不再重复注入。
func resolveAttachmentRefs(s string, texts map[string]string, images map[string]bool, used map[string]bool) string {
	if !strings.Contains(s, "{{") {
		return s
	}
	return attRefRe.ReplaceAllStringFunc(s, func(m string) string {
		name := strings.TrimSpace(attRefRe.FindStringSubmatch(m)[1])
		if content, ok := texts[name]; ok {
			used[name] = true
			return content
		}
		if images[name] {
			return "【图片附件·" + name + "】"
		}
		return m
	})
}

// loadAttachments 读取节点附件:文本类内容注入任务输入,图片类交给支持视觉的模型,
// 音频类仅视频生成节点作为参考音频消费,其余类型跳过。
// 图片块(roleImage)的附件供下游 @ 引用,本节点不消费。
// 单个附件读取失败不阻断运行,只记日志。调用方不得持有 r.mu。
func (s *service) loadAttachments(ctx context.Context, n NodeDTO) (texts []attText, images []imageInput, audios []audioInput, logs []attLog) {
	if n.Role == roleImage {
		return
	}
	for _, att := range n.Attachments {
		name := att.Name
		if s.assets == nil {
			logs = append(logs, attLog{"error", fmt.Sprintf("「%s」附件「%s」无法读取:资产模块未接入", n.Title, name)})
			continue
		}
		file, err := s.assets.ReadAsset(ctx, att.AssetID)
		if err != nil {
			logs = append(logs, attLog{"error", fmt.Sprintf("「%s」附件「%s」读取失败:%v", n.Title, name, err)})
			continue
		}
		if file.Name != "" {
			name = file.Name
		}
		switch {
		case strings.HasPrefix(file.Mime, "image/"):
			if n.IO {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」是 IO 节点,图片附件「%s」已跳过", n.Title, name)})
				continue
			}
			if len(images) >= maxAttachmentImages {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」图片附件超过 %d 张,「%s」已跳过", n.Title, maxAttachmentImages, name)})
				continue
			}
			if len(file.Data) > maxAttachmentImgLen {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」图片附件「%s」超过 5MB,已跳过", n.Title, name)})
				continue
			}
			images = append(images, imageInput{name: name, mime: file.Mime, data: file.Data})
			logs = append(logs, attLog{"info", fmt.Sprintf("「%s」已附上图片「%s」", n.Title, name)})
		case strings.HasPrefix(file.Mime, "audio/"):
			if n.Role != roleVideo {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」音频附件「%s」仅视频生成任务可用,已跳过", n.Title, name)})
				continue
			}
			if len(audios) >= maxAttachmentAudios {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」参考音频超过 %d 段,「%s」已跳过", n.Title, maxAttachmentAudios, name)})
				continue
			}
			if len(file.Data) > maxAttachmentAudLen {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」参考音频「%s」超过 10MB,已跳过", n.Title, name)})
				continue
			}
			audios = append(audios, audioInput{name: name, mime: file.Mime, data: file.Data})
			logs = append(logs, attLog{"info", fmt.Sprintf("「%s」已附上参考音频「%s」", n.Title, name)})
		case utf8.Valid(file.Data):
			text := string(file.Data)
			if utf8.RuneCountInString(text) > maxAttachmentText {
				rs := []rune(text)
				text = string(rs[:maxAttachmentText]) + "\n……(附件过长,已截断)"
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」文本附件「%s」超过 %d 字,已截断", n.Title, name, maxAttachmentText)})
			}
			texts = append(texts, attText{name: name, content: text})
		default:
			logs = append(logs, attLog{"info", fmt.Sprintf("「%s」附件「%s」类型(%s)暂不支持注入,已跳过", n.Title, name, file.Mime)})
		}
	}
	return texts, images, audios, logs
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
