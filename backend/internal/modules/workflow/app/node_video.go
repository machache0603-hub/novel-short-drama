package app

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
)

// nodeVideoContext 是本次真正消费的输入，不是供旧 runner 使用的裁剪工作流。
type nodeVideoContext struct {
	WorkflowID     string
	ContentVersion string
	Node           NodeDTO
	Nodes          map[string]NodeDTO
	Edges          []EdgeDTO
	States         map[string]NodeRunDTO
}

// 只规范化 prepareVideoReferences 实际使用的素材；仅提供已选文本历史的
// 所属节点不属于素材。图片采用版本按权威选择投影，
// 不修改调用方持有的持久快照。
func normalizeNodeVideoContext(input nodeVideoContext) (nodeVideoContext, error) {
	input.Nodes = maps.Clone(input.Nodes)
	normalized := map[string]bool{}
	normalize := func(id string) error {
		node, found := input.Nodes[id]
		if !found || normalized[id] {
			return nil
		}
		normalized[id] = true
		if node.Role != roleImage && !node.MediaDisplayOnly {
			return nil
		}
		single := []NodeDTO{node}
		if err := normalizeImageNodes(single); err != nil {
			return err
		}
		input.Nodes[id] = single[0]
		return nil
	}
	upstream := input.upstream()
	for _, id := range upstream {
		if err := normalize(id); err != nil {
			return nodeVideoContext{}, err
		}
	}
	fields := []string{input.Node.Instructions, input.Node.Instr}
	body := input.Node.Input
	if input.Node.VideoInputOverride != nil {
		body = *input.Node.VideoInputOverride
	} else if textIDs := textUpstreamIDs(upstream, input.Nodes); len(textIDs) > 0 {
		// 旧文本可能仍须按原编号读取档案；完成后，
		// nodeVideoInput 与准备阶段会再次处理同一输入视图。
		body = ""
		if states, err := resolveNodeVideoStates(input); err == nil {
			values := make(map[string]*NodeRunDTO, len(textIDs))
			for _, id := range textIDs {
				state := states[id]
				values[id] = &state
			}
			body = connectedInput(textIDs, values)
		}
	}
	fields = append(fields, body)
	for _, field := range fields {
		for _, match := range imgNodeRefRe.FindAllStringSubmatch(field, -1) {
			if err := normalize(strings.TrimSpace(match[1])); err != nil {
				return nodeVideoContext{}, err
			}
		}
	}
	return input, nil
}

type nodeVideoLegacyRequestKey struct{}

type nodeVideoReferenceSnapshotKey struct{}

type preparedNodeVideo struct {
	personalPrice     *rating.Version
	billing           *meter.Usage
	frozenExecution   json.RawMessage
	input             nodeVideoContext
	runID             string
	node              NodeDTO
	req               contract.RequestDTO
	run               *liveRun
	params            VideoParamsDTO
	prompt            string
	canvasReferences  []domain.CanvasVideoReference
	browserReferences []domain.BrowserVideoReference
	admission         *routeAdmission
	mediaPublicBase   string
	mediaLifetime     time.Duration
}

func (p *preparedNodeVideo) release() {
	if p != nil && p.admission != nil {
		p.admission.release()
	}
}
func (c nodeVideoContext) upstream() []string { return nodeVideoUpstream(c.Node.ID, c.Edges) }
func nodeVideoUpstream(nodeID string, edges []EdgeDTO) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, e := range edges {
		if e.To == nodeID && e.Kind != "version" && !seen[e.From] {
			seen[e.From] = true
			out = append(out, e.From)
		}
	}
	return out
}
func (c nodeVideoContext) liveRun(runID string) *liveRun {
	states := map[string]*NodeRunDTO{}
	for id, state := range c.States {
		copy := state
		states[id] = &copy
	}
	states[c.Node.ID] = &NodeRunDTO{Status: "queued", VideoProgress: contract.VideoStage("queued")}
	return &liveRun{id: runID, videoNodeID: c.Node.ID, wfID: c.WorkflowID, states: states, startedAt: time.Now(), status: "running"}
}
func legacyNodeVideoContext(f workflowFile, node NodeDTO, retained map[string]NodeRunDTO) nodeVideoContext {
	nodes := make(map[string]NodeDTO, len(f.Workflow.Nodes))
	for _, n := range f.Workflow.Nodes {
		nodes[n.ID] = n
	}
	return nodeVideoContext{WorkflowID: f.Workflow.ID, Node: node, Nodes: nodes, Edges: f.Workflow.Edges, States: retained}
}

// resolveNodeVideoStates 采用已保存上游结果；透传块只汇聚，不执行任何上游。
func resolveNodeVideoStates(input nodeVideoContext) (map[string]NodeRunDTO, error) {
	states := maps.Clone(input.States)
	if states == nil {
		states = map[string]NodeRunDTO{}
	}
	nodes := make([]NodeDTO, 0, len(input.Nodes))
	for _, n := range input.Nodes {
		nodes = append(nodes, n)
	}
	visiting, done := map[string]bool{}, map[string]bool{}
	var visit func(string, int) (NodeRunDTO, error)
	visit = func(id string, depth int) (NodeRunDTO, error) {
		if depth > 1024 || visiting[id] {
			return NodeRunDTO{}, ErrInvalidGraph
		}
		n, ok := input.Nodes[id]
		if !ok {
			return NodeRunDTO{}, ErrNodeNotFound
		}
		if done[id] {
			return states[id], nil
		}
		visiting[id] = true
		defer delete(visiting, id)
		state := states[id]
		if selected, ok := selectedNodeResult(n, nodes); ok {
			if !selected.OutputTruncated || state.Status != "done" || state.GenerationID != selected.GenerationID {
				state = selected
			}
		} else if n.ResultCurrentID != "" {
			return NodeRunDTO{}, ErrNoReusableRun
		} else if len(n.ResultHistory) > 0 {
			latest := n.ResultHistory[len(n.ResultHistory)-1].State
			if !latest.OutputTruncated || state.Status != "done" || state.GenerationID != latest.GenerationID {
				state = latest
			}
		}
		switch {
		case n.Role == roleImage && len(n.Attachments) == 1 && n.Attachments[0].Kind == "img":
			state = NodeRunDTO{Status: "done", Output: "【图片】" + n.Attachments[0].Name}
		case n.MediaDisplayOnly && len(n.Attachments) == 1:
			state = NodeRunDTO{Status: "done", Output: "【素材】" + n.Attachments[0].Name}
		case n.AutoOutputFor != "" && n.ResultCurrentID == "":
			var err error
			state, err = visit(n.AutoOutputFor, depth+1)
			if err != nil {
				return NodeRunDTO{}, err
			}
		case n.IO && n.Role != roleVideo && n.ResultCurrentID == "":
			up := textUpstreamIDs(nodeVideoUpstream(id, input.Edges), input.Nodes)
			if len(up) == 0 {
				state = NodeRunDTO{Status: "done", Output: standaloneInput(n)}
			} else {
				values := map[string]*NodeRunDTO{}
				for _, source := range up {
					v, err := visit(source, depth+1)
					if err != nil {
						return NodeRunDTO{}, err
					}
					values[source] = &v
				}
				state = NodeRunDTO{Status: "done", Output: connectedInput(up, values)}
			}
		}
		if state.Status != "done" || state.OutputTruncated {
			return NodeRunDTO{}, fmt.Errorf("任务「%s」的上游输入尚无可用结果: %w", input.Node.Title, ErrNoReusableRun)
		}
		states[id] = state
		done[id] = true
		return state, nil
	}
	for _, id := range input.upstream() {
		if input.Node.VideoInputOverride != nil && input.Nodes[id].Role != roleImage && !input.Nodes[id].MediaDisplayOnly {
			continue
		}
		if _, err := visit(id, 0); err != nil {
			return nil, err
		}
	}
	return states, nil
}

// prepareIndependentVideo 不写生成任务；在锁外一次固定素材、模型配置和实际输入。
func (s *service) prepareIndependentVideo(ctx context.Context, input nodeVideoContext, runID string) (prepared *preparedNodeVideo, resultErr error) {
	if _, err := workflowUser(ctx); err != nil {
		return nil, err
	}
	if ctxutil.IsReadOnly(ctx) {
		return nil, ErrUnauthorized
	}
	s.mu.Lock()
	if s.nodeVideoPrepareSlots == nil {
		s.nodeVideoPrepareSlots = make(chan struct{}, 2)
	}
	slots := s.nodeVideoPrepareSlots
	s.mu.Unlock()
	select {
	case slots <- struct{}{}:
		defer func() { <-slots }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	input, err := normalizeNodeVideoContext(input)
	if err != nil {
		return nil, err
	}
	n := input.Node
	if n.ID == "" || n.Role != roleVideo || n.MediaDisplayOnly || runID == "" {
		return nil, ErrInvalidRunScope
	}
	if strings.TrimSpace(n.Model) == "" {
		return nil, ErrVideoModelRequired
	}
	states, err := resolveNodeVideoStates(input)
	if err != nil {
		return nil, err
	}
	input.States = states
	p := &preparedNodeVideo{input: input, runID: runID, node: n}
	defer func() {
		if resultErr != nil {
			p.release()
		}
	}()
	switch {
	case strings.HasPrefix(n.Model, "canvas-protocol:"):
		if !strings.HasPrefix(runID, "cv_") {
			return nil, ErrInvalidRunScope
		}
		p.params, err = canvasNodeVideoParams(n)
	case strings.HasPrefix(n.Model, "browser:"):
		if !strings.HasPrefix(runID, "br_") {
			return nil, ErrInvalidRunScope
		}
		p.params, err = browserNodeVideoParams(n)
	default:
		if !strings.HasPrefix(runID, "rn_") {
			return nil, ErrInvalidRunScope
		}
		p.admission, err = s.admitRouteRef(ctx, "video", n.Model)
		if err == nil {
			ctx = withAdmission(ctx, p.admission)
			if e := videoConfigError(ctx, s.videoProviderFor(ctx, n.Model)); e != nil {
				err = invalidVideoConfiguration(e)
			}
			if checker, ok := s.videoProviderFor(ctx, n.Model).(interface {
				ValidateParams(context.Context, contract.VideoParamsDTO) error
			}); err == nil && ok {
				if e := checker.ValidateParams(ctx, taskRequest(n, runID).Video); e != nil {
					err = invalidVideoConfiguration(e)
				}
			}
		}
	}
	if err != nil {
		return nil, err
	}
	if strings.HasPrefix(n.Model, "canvas-protocol:") || strings.HasPrefix(n.Model, "browser:") {
		n.Video = &p.params
		p.node = n
		input.Node = n
	}
	if strings.HasPrefix(runID, "rn_") {
		ctx = context.WithValue(ctx, nodeVideoReferenceSnapshotKey{}, true)
		p.mediaLifetime = time.Hour
		if s.videoModels != nil {
			p.mediaPublicBase = s.videoModels.mediaPublicBase(s.routedRef(n.Model, "video"))
			if s.videoModels.isMiaowu(s.routedRef(n.Model, "video")) {
				p.mediaLifetime = 2 * time.Hour
			}
		}
		if p.admission != nil && len(p.admission.targets) > 0 {
			p.mediaPublicBase = p.admission.targets[0].PublicBase
			if p.admission.targets[0].Protocol == miaowu.Protocol {
				p.mediaLifetime = 2 * time.Hour
			}
		}
	}
	p.run = input.liveRun(runID)
	p.req, err = s.prepareNodeRequest(ctx, n, input.upstream(), input.Nodes, p.run, taskRequest(n, runID), contract.MetadataDTO{StartMessage: "准备视频任务"})
	if err != nil {
		return nil, err
	}
	switch {
	case strings.HasPrefix(runID, "cv_"):
		p.canvasReferences, p.prompt, err = preparedCanvasVideoContent(p.params, p.req)
		if err == nil {
			setPreparedVideoSnapshot(p.run, n, p.params, p.prompt, canvasReferenceNames(p.canvasReferences), canvasProgress("queued", ""))
		}
	case strings.HasPrefix(runID, "br_"):
		var names []string
		p.browserReferences, names, p.prompt, err = preparedBrowserVideoContent(p.req)
		if err == nil {
			setPreparedVideoSnapshot(p.run, n, p.params, p.prompt, names, browserVideoProgress("queued", nil))
		}
	default:
		p.run.mu.Lock()
		p.run.states[n.ID] = &NodeRunDTO{Status: "queued", VideoProgress: contract.VideoStage("queued")}
		p.run.mu.Unlock()
	}
	if err != nil {
		return nil, err
	}
	if p.admission != nil && len(p.admission.targets) > 0 && p.admission.targets[0].Price != nil {
		target := p.admission.targets[0]
		params := videoPricingParams(routeVideoGenerator(target, p.admission.group.Model, s.videoModels.resolver), p.req.Video)
		quote, e := quoteUsage(rating.WithOperation(ctx, runID), runID+":"+n.ID, target.Price, videoSpecification(params), -1, -1, int64(params.DurationSec)*1000)
		if e != nil {
			return nil, e
		}
		if e = s.authorizeLegacyQuote(ctx, &quote, p.admission, -1, -1, int64(params.DurationSec)*1000); e != nil {
			return nil, e
		}
		p.billing = &quote
		p.frozenExecution, e = json.Marshal(p.admission.targets)
		if e != nil {
			return nil, e
		}
		p.run.states[n.ID].Usage = &quote
	} else if strings.HasPrefix(n.Model, "user:") {
		p.personalPrice, _ = s.personalReference(ctx, n.Model)
		if p.personalPrice != nil {
			params := videoPricingParams(s.videoProviderFor(ctx, n.Model), p.req.Video)
			if quote, e := quoteUsage(rating.WithOperation(ctx, runID), runID+":"+n.ID, &modelPrice{Plan: p.personalPrice}, videoSpecification(params), -1, -1, int64(params.DurationSec)*1000); e == nil {
				quote.EstimatedCost, quote.ActualCost, quote.Settled = "", "0", true
				p.billing = &quote
				p.run.states[n.ID].Usage = &quote
			}
		}
	}
	return p, nil
}
func setPreparedVideoSnapshot(run *liveRun, node NodeDTO, params VideoParamsDTO, prompt string, names []string, progress *contract.VideoProgressDTO) {
	run.mu.Lock()
	defer run.mu.Unlock()
	run.states[node.ID] = &NodeRunDTO{Status: "queued", VideoProgress: progress, InputSnapshot: &InputSnapshotDTO{Prompt: prompt, Model: node.Model}, VideoSnapshot: &VideoSnapshotDTO{Prompt: prompt, Model: node.Model, Params: params, References: names}}
}

// startIndependentVideo 由调用方持短提交锁并复核相关版本后调用，素材重活已完成。
func (s *service) startIndependentVideo(ctx context.Context, p *preparedNodeVideo) (string, error) {
	if p == nil {
		return "", ErrInvalidRunScope
	}
	if ctxutil.IsReadOnly(ctx) {
		return "", ErrUnauthorized
	}
	switch {
	case strings.HasPrefix(p.runID, "cv_"):
		return s.commitCanvasNodeVideo(ctx, p.input.WorkflowID, p.node, p.params, p.canvasReferences, p.prompt, scopedVideoRun(p.run.snapshot(), p.node.ID))
	case strings.HasPrefix(p.runID, "br_"):
		return s.commitBrowserNodeVideo(ctx, p.input.WorkflowID, p.node, p.params, p.browserReferences, p.prompt, p.req, scopedVideoRun(p.run.snapshot(), p.node.ID), "")
	default:
		return s.startIndependentAPIVideo(ctx, p)
	}
}

type independentRunRepository interface {
	StoreIndependentRun(context.Context, string, RunDTO) error
	LoadIndependentRun(context.Context, string, string) (RunDTO, error)
	ListIndependentRuns(context.Context, string) ([]RunDTO, error)
}

func (s *service) startIndependentAPIVideo(ctx context.Context, p *preparedNodeVideo) (string, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return "", err
	}
	repo, ok := s.repo.(independentRunRepository)
	if !ok {
		return "", errors.New("独立任务存储暂不可用")
	}
	s.mu.Lock()
	existing := s.runs[p.runID]
	s.mu.Unlock()
	if existing != nil {
		if existing.ownerID != u.ID || existing.wfID != p.input.WorkflowID || existing.videoNodeID != p.node.ID {
			return "", ErrAlreadyRun
		}
		p.release()
		return existing.id, nil
	}
	if old, e := repo.LoadIndependentRun(ctx, p.input.WorkflowID, p.runID); e == nil {
		if old.VideoNodeID != p.node.ID {
			return "", ErrAlreadyRun
		}
		p.release()
		return old.ID, nil
	} else if !errors.Is(e, ErrRunNotFound) && !errors.Is(e, ErrNotFound) {
		return "", e
	}
	if err = s.otherVideoRunConflict(ctx, p.input.WorkflowID, p.node.ID, "api"); err != nil {
		return "", err
	}
	run := p.run
	run.ownerID = u.ID
	run.wfID = p.input.WorkflowID
	run.states = map[string]*NodeRunDTO{p.node.ID: run.states[p.node.ID]}
	run.admissions = map[string]*routeAdmission{}
	if p.admission != nil {
		run.admissions[p.node.ID] = p.admission
	}
	trace, err := s.beginUsage(ctx, "video", p.node.Title, p.node.Model, p.input.WorkflowID, p.node.ID, p.runID)
	if err != nil {
		return "", err
	}
	run.usage = map[string]*usageTrace{p.node.ID: trace}
	base := ctxutil.WithCurrentUser(context.Background(), u)
	base = ctxutil.WithRequestID(base, ctxutil.RequestID(ctx))
	runCtx, cancel := context.WithCancel(base)
	run.cancel = cancel
	if err = repo.StoreIndependentRun(ctx, run.wfID, run.snapshot()); err != nil {
		cancel()
		trace.finish("rejected", err, nil, false)
		return "", err
	}
	s.mu.Lock()
	s.runs[run.id] = run
	s.mu.Unlock()
	go s.executeIndependentVideo(runCtx, p, repo)
	return run.id, nil
}
func (s *service) executeIndependentVideo(ctx context.Context, p *preparedNodeVideo, repo independentRunRepository) {
	run := p.run
	defer run.cancel()
	defer p.release()
	ctx = withRunQueue(ctx, run, p.node.ID)
	key := ""
	if p.admission == nil {
		if k, ok := s.providerKeys(ctx, run.ownerID)["video:"+p.node.Model]; ok {
			key = k
		}
	}
	release, err := s.slots.Acquire(ctx, run.ownerID, key)
	if err == nil {
		ctx = withAdmission(ctx, p.admission)
		ctx = withUsage(ctx, run.usage[p.node.ID])
		if p.billing != nil {
			ctx = withBillingQuote(ctx, *p.billing)
		}
		if p.personalPrice != nil {
			ctx = rating.WithSnapshot(ctx, *p.personalPrice)
		}
		ctx = videoProgressContext(ctx, run, p.node.ID)
		run.mu.Lock()
		run.states[p.node.ID].Status = "running"
		run.touch(p.node.ID)
		run.mu.Unlock()
		run.usage[p.node.ID].running()
		contract.ReportVideoStage(ctx, "preparing")
		done := make(chan string, 1)
		req, materializeErr := s.materializeNodeVideoReferences(ctx, p)
		s.executeNodeRequest(ctx, p.node, run, req, materializeErr, done)
		release()
	} else {
		run.mu.Lock()
		run.states[p.node.ID].Error = "任务已停止"
		run.mu.Unlock()
	}
	run.mu.Lock()
	final := "done"
	if ctx.Err() != nil {
		final = "stopped"
	} else if err != nil || run.states[p.node.ID].Status == "failed" {
		final = "failed"
	}
	run.status = final
	run.finishedAt = time.Now()
	snapshot := run.snapshotLocked()
	run.status = "running"
	run.mu.Unlock()
	persistCtx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: run.ownerID})
	if e := repo.StoreIndependentRun(persistCtx, run.wfID, snapshot); e != nil {
		s.logger.Error("保存独立视频任务失败", "workflowID", run.wfID, "runID", run.id, "err", e)
		return
	}
	if final == "done" {
		if e := s.publishIndependentNodeResult(persistCtx, run.wfID, snapshot, p.input.Node.ResultCurrentID); e != nil {
			run.mu.Lock()
			run.states[p.node.ID].VideoProgress = contract.VideoStage("saving")
			run.touch(p.node.ID)
			run.mu.Unlock()
			s.logger.Error("保存独立视频结果历史失败", "workflowID", run.wfID, "runID", run.id, "err", e)
			return
		}
	}
	run.mu.Lock()
	run.status = final
	run.version++
	run.mu.Unlock()
	// 原档案和结果都可读取后再回收终态注册；未决/保存失败仍保留原现场。
	s.mu.Lock()
	if s.runs[run.id] == run {
		delete(s.runs, run.id)
	}
	s.mu.Unlock()
}

// orphanedIndependentRun 只读呈现原未决任务，绝不重新请求上游。
func orphanedIndependentRun(run RunDTO) RunDTO {
	if run.Status != "running" {
		return run
	}
	state := run.States[run.VideoNodeID]
	state.Status = "running"
	state.VideoProgress = &contract.VideoProgressDTO{Phase: "submission_unknown", Kind: "indeterminate", Label: "原任务状态待核对，请先核对原生成结果"}
	run.States = map[string]NodeRunDTO{run.VideoNodeID: state}
	return run
}

// materializeNodeVideoReferences 只恢复原快照字节，不重新选择参考图、拼正文或改变顺序。
func (s *service) materializeNodeVideoReferences(ctx context.Context, p *preparedNodeVideo) (contract.RequestDTO, error) {
	req := p.req
	req.Images = slices.Clone(req.Images)
	req.Audios = slices.Clone(req.Audios)
	req.Videos = slices.Clone(req.Videos)
	for _, items := range [][]contract.MediaInputDTO{req.Images, req.Audios, req.Videos} {
		for i := range items {
			item := &items[i]
			if s.assets == nil || item.AssetID == "" || item.SHA256 == "" {
				return req, fmt.Errorf("参考素材身份不完整，请核对原任务")
			}
			file, err := s.assets.ReadAsset(ctx, item.AssetID)
			if err != nil {
				return req, fmt.Errorf("参考素材已不可读取，请核对原素材")
			}
			if int64(len(file.Data)) != item.Size || fmt.Sprintf("%x", sha256.Sum256(file.Data)) != item.SHA256 {
				return req, fmt.Errorf("参考素材内容已变更，请核对原素材")
			}
			if item.URL != "" {
				if s.videoLinks == nil {
					return req, fmt.Errorf("参考素材服务暂不可用")
				}
				item.URL, err = s.videoLinks.linkFor(ctx, p.mediaPublicBase, item.AssetID, p.mediaLifetime)
				if err != nil {
					return req, err
				}
			} else {
				item.Data = file.Data
			}
		}
	}
	return req, nil
}

// nodeVideoInput 优先使用已有节点结果，只有实际输入缺正文时才按原运行编号补齐。
func (s *service) nodeVideoInput(ctx context.Context, snapshot domain.NodeTaskContext) (nodeVideoContext, error) {
	input, err := normalizeNodeVideoContext(nodeVideoContext{WorkflowID: snapshot.WorkflowID, ContentVersion: snapshot.ContentVersion, Node: snapshot.Node, Nodes: snapshot.Nodes, Edges: snapshot.Edges, States: map[string]NodeRunDTO{}})
	if err != nil {
		return nodeVideoContext{}, err
	}
	if _, err := resolveNodeVideoStates(input); err == nil {
		return input, nil
	} else if !errors.Is(err, ErrNoReusableRun) {
		return nodeVideoContext{}, err
	}
	repo, ok := s.repo.(definitionRepository)
	if !ok {
		return input, nil
	}
	needed := map[string]NodeDTO{}
	for id, n := range input.Nodes {
		if id != input.Node.ID && n.Role != roleImage && !n.MediaDisplayOnly {
			needed[id] = n
		}
	}
	candidates := []string{}
	seen := map[string]bool{}
	add := func(id string) {
		if id != "" && !seen[id] {
			seen[id] = true
			candidates = append(candidates, id)
		}
	}
	for _, n := range needed {
		for i := len(n.ResultHistory) - 1; i >= 0; i-- {
			result := n.ResultHistory[i]
			if n.ResultCurrentID == "" || result.ID == n.ResultCurrentID {
				add(result.RunID)
				break
			}
		}
	}
	add(snapshot.LastRunID)
	for _, id := range snapshot.RunIDs {
		add(id)
	}
	for _, runID := range candidates {
		run, err := repo.LoadRun(ctx, input.WorkflowID, runID)
		if err != nil {
			if independent, ok := s.repo.(independentRunRepository); ok {
				run, err = independent.LoadIndependentRun(ctx, input.WorkflowID, runID)
			}
			if err != nil {
				if errors.Is(err, ErrRunNotFound) || errors.Is(err, ErrNotFound) {
					continue
				}
				return nodeVideoContext{}, err
			}
		}
		for id, n := range needed {
			sourceID := id
			if n.ResultCurrentID != "" && strings.HasPrefix(n.ResultCurrentID, runID+":") {
				sourceID = strings.TrimPrefix(n.ResultCurrentID, runID+":")
			}
			state, exists := run.States[sourceID]
			if !exists || state.Status != "done" || state.OutputTruncated {
				continue
			}
			if n.ResultCurrentID != "" && state.GenerationID != "" && state.GenerationID != n.ResultCurrentID {
				continue
			}
			if old, ok := input.States[id]; !ok || old.Status != "done" {
				input.States[id] = state
			}
		}
		if _, err := resolveNodeVideoStates(input); err == nil {
			return normalizeNodeVideoContext(input)
		} else if !errors.Is(err, ErrNoReusableRun) {
			return nodeVideoContext{}, err
		}
	}
	return input, nil
}
