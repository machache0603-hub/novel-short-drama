package app

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"image/png"
	"strings"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

func TestNodeVideoResolvesOnlyConsumedInput(t *testing.T) {
	selected := NodeRunDTO{Status: "done", Output: "采用的上游结果"}
	source := NodeDTO{ID: "source", Role: "work", ResultCurrentID: "selected", ResultHistory: []NodeResultDTO{{ID: "selected", State: selected}}}
	pass := NodeDTO{ID: "pass", IO: true, Role: "input", Input: "过期正文"}
	node := NodeDTO{ID: "video", Title: "当前任务", Role: roleVideo, Model: "test", Input: "本地正文"}
	input := nodeVideoContext{WorkflowID: "wf", Node: node, Nodes: map[string]NodeDTO{"video": node, "source": source, "pass": pass}, Edges: []EdgeDTO{{From: "source", To: "pass"}, {From: "pass", To: "video"}, {From: "pass", To: "video"}, {From: "unrelated", To: "missing"}}}
	states, err := resolveNodeVideoStates(input)
	if err != nil || states["pass"].Output != selected.Output || len(states) != 2 {
		t.Fatal(states, err)
	}
	input.Nodes["source"] = NodeDTO{ID: "source", Role: "work"}
	if _, err = resolveNodeVideoStates(input); !errors.Is(err, ErrNoReusableRun) {
		t.Fatal("缺少实际上游结果未被拒绝", err)
	}
	override := "独立正文"
	input.Node.VideoInputOverride = &override
	if _, err = resolveNodeVideoStates(input); err != nil {
		t.Fatal("主动覆盖正文仍被无关上游阻止", err)
	}
	input.Node.VideoInputOverride = nil
	input.Nodes["source"] = NodeDTO{ID: "source", IO: true, Role: "input"}
	input.Edges = append(input.Edges, EdgeDTO{From: "pass", To: "source"})
	if _, err = resolveNodeVideoStates(input); !errors.Is(err, ErrInvalidGraph) {
		t.Fatal("相关透传环没有被拒绝", err)
	}
}

type nodeVideoBlockingAssets struct {
	entered chan struct{}
	resume  chan struct{}
	data    []byte
}

func (a nodeVideoBlockingAssets) ReadAsset(ctx context.Context, id string) (AssetFile, error) {
	close(a.entered)
	select {
	case <-a.resume:
	case <-ctx.Done():
		return AssetFile{}, ctx.Err()
	}
	return AssetFile{Name: "参考图.png", Mime: "image/png", Data: a.data}, nil
}

func TestNodeVideoAssetPreparationDoesNotHoldConnectorLocks(t *testing.T) {
	for _, channel := range []string{"DB1", "DB2", "DB3", "DB4"} {
		t.Run(channel, func(t *testing.T) {
			s := newTestService(t)
			var data bytes.Buffer
			if err := png.Encode(&data, image.NewRGBA(image.Rect(0, 0, 4, 4))); err != nil {
				t.Fatal(err)
			}
			assets := nodeVideoBlockingAssets{entered: make(chan struct{}), resume: make(chan struct{}), data: data.Bytes()}
			s.assets = assets
			model, id := "canvas-protocol:device:seedance-2.0-fast", "cv_isolated"
			params := &VideoParamsDTO{Mode: "omni", DurationSec: 5, AspectRatio: "16:9"}
			if channel == "DB1" || channel == "DB2" {
				model, id = "browser:device:seedance-2.0-fast", "br_isolated"
				if channel == "DB1" {
					model = "browser:pool:seedance-2.0-fast"
				}
				params.Resolution = "720p"
			}
			node := NodeDTO{ID: "video", Role: roleVideo, Model: model, Input: "测试", Video: params, Attachments: []AttachmentDTO{{AssetID: "asset", Name: "参考图.png", Kind: "img"}}}
			result := make(chan error, 1)
			go func() {
				prepared, err := s.prepareIndependentVideo(testWorkflowContext(), nodeVideoContext{WorkflowID: "wf", Node: node, Nodes: map[string]NodeDTO{"video": node}}, id)
				if prepared != nil {
					prepared.release()
				}
				result <- err
			}()
			select {
			case <-assets.entered:
			case <-time.After(3 * time.Second):
				t.Fatal("未进入素材准备")
			}
			if !s.canvasAccount(1).mu.TryLock() {
				t.Fatal("素材读取期间持有画布协议全局锁")
			}
			s.canvasAccount(1).mu.Unlock()
			if !s.browserMu.TryLock() {
				t.Fatal("素材读取期间持有原生全局锁")
			}
			s.browserMu.Unlock()
			close(assets.resume)
			if err := <-result; err != nil {
				t.Fatal(err)
			}
		})
	}
}

type failedIndependentRunRepository struct {
	Repository
	independentRunRepository
	failure error
}

func (r failedIndependentRunRepository) StoreIndependentRun(context.Context, string, RunDTO) error {
	return r.failure
}

func TestNodeVideoAPINeverExecutesBeforeDurableRun(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	gate := independentVideoGate{entered: make(chan string, 1), release: map[string]chan struct{}{"固定输入": make(chan struct{})}}
	s.resolveVideo = func(string) videoGenerator { return gate }
	wf, _ := independentVideoCanvas(t, s, ctx, "test-video", 1)
	node := NodeDTO{ID: "82", Role: roleVideo, Model: "test-video", Input: "固定输入"}
	prepared, err := s.prepareIndependentVideo(ctx, nodeVideoContext{WorkflowID: wf, Node: node, Nodes: map[string]NodeDTO{"82": node}}, "rn_durable")
	if err != nil {
		t.Fatal(err)
	}
	defer prepared.release()
	failure := errors.New("隔离持久化失败")
	s.repo = failedIndependentRunRepository{Repository: s.repo, independentRunRepository: s.repo.(independentRunRepository), failure: failure}
	if _, err = s.startIndependentVideo(ctx, prepared); !errors.Is(err, failure) {
		t.Fatal("受理未返回持久化错误", err)
	}
	select {
	case <-gate.entered:
		t.Fatal("可靠落盘前请求了生成")
	default:
	}
}

func TestNodeVideoRestartUnknownRemainsOriginalAndBlocksReexecution(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	wf, _ := independentVideoCanvas(t, s, ctx, "test-video", 1)
	repo := s.repo.(independentRunRepository)
	original := RunDTO{ID: "rn_original_unknown", VideoNodeID: "82", Status: "running", StartedAt: time.Now().Format(time.RFC3339Nano), States: map[string]NodeRunDTO{"82": {Status: "queued"}}}
	if err := repo.StoreIndependentRun(ctx, wf, original); err != nil {
		t.Fatal(err)
	}
	run, err := s.RunStatus(ctx, wf, original.ID)
	if err != nil || run.ID != original.ID || run.Status != "running" || !strings.Contains(run.States["82"].VideoProgress.Label, "待核对") {
		t.Fatal(run, err)
	}
	if err = s.StopRun(ctx, wf, original.ID); err == nil {
		t.Fatal("将未知上游提交误认成可停止终态")
	}
	if err = s.otherVideoRunConflict(ctx, wf, "82", "canvas"); !errors.Is(err, ErrAlreadyRun) {
		t.Fatal("重启后未知原 API 任务被换通道重提", err)
	}
	got, err := repo.LoadIndependentRun(ctx, wf, original.ID)
	if err != nil || got.Status != original.Status || got.States["82"].Status != "queued" {
		t.Fatal("只读核对改写原记录", got, err)
	}
}

func TestNodeVideoAPIQueuePinsBytesWithoutRetainingBuffers(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	u, _ := ctxutil.CurrentUser(ctx)
	reader := &referenceAssetReader{owner: u.ID}
	s.assets = reader
	s.resolveVideo = func(string) videoGenerator { return independentVideoGate{} }
	node := NodeDTO{ID: "video", Role: roleVideo, Model: "test-video", Input: "原始正文", Attachments: []AttachmentDTO{{AssetID: "first", Name: "同名.png", Kind: "img"}, {AssetID: "second", Name: "同名.png", Kind: "img"}}}
	prepared, err := s.prepareIndependentVideo(ctx, nodeVideoContext{WorkflowID: "wf", Node: node, Nodes: map[string]NodeDTO{"video": node}}, "rn_memory")
	if err != nil {
		t.Fatal(err)
	}
	defer prepared.release()
	if len(prepared.req.Images) != 2 {
		t.Fatal(prepared.req.Images)
	}
	for _, image := range prepared.req.Images {
		if len(image.Data) != 0 || image.SHA256 == "" || image.Size != 8 {
			t.Fatal("排队中保留原图或未固定字节身份", image)
		}
	}
	req, err := s.materializeNodeVideoReferences(ctx, prepared)
	if err != nil || req.Input != "原始正文" || len(req.Images[0].Data) != 8 || req.Images[0].AssetID != "first" || req.Images[1].AssetID != "second" {
		t.Fatal(req, err)
	}
	if len(prepared.req.Images[0].Data) != 0 {
		t.Fatal("恢复字节污染排队快照")
	}
	reader.deny = "first"
	if _, err = s.materializeNodeVideoReferences(ctx, prepared); err == nil {
		t.Fatal("执行前未重新鉴权素材")
	}
}

type noWholeWorkflowVideoReads struct {
	Repository
	definitionRepository
	nodeVideoOverviewRepository
	independentRunRepository
	storedVideoRunRepository
	fullReads int
}

func (r *noWholeWorkflowVideoReads) Load(context.Context, string) (workflowFile, error) {
	r.fullReads++
	return workflowFile{}, errors.New("禁止整图读取")
}

func (r *noWholeWorkflowVideoReads) LoadDefinition(context.Context, string) (workflowFile, error) {
	r.fullReads++
	return workflowFile{}, errors.New("禁止整图定义读取")
}

func TestNodeVideoSubmissionAndStatusIgnoreUnrelatedInvalidGraph(t *testing.T) {
	s, ctx, _, device := canvasFixture(t, "electron")
	wf, _ := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 1)
	definitions := s.repo.(definitionRepository)
	file, err := definitions.LoadDefinition(ctx, wf)
	if err != nil {
		t.Fatal(err)
	}
	// 模拟既有损坏的无关分支。当前任务不能再经过整图校验。
	file.Workflow.Nodes = append(file.Workflow.Nodes, NodeDTO{ID: "unrelated", Role: roleImage})
	file.Workflow.Edges = append(file.Workflow.Edges, EdgeDTO{From: "missing", To: "unrelated"})
	if err = definitions.StoreDefinition(ctx, file); err != nil {
		t.Fatal(err)
	}
	input, err := s.repo.(nodeSubmissionRepository).LoadNodeContext(ctx, wf, "82")
	if err != nil {
		t.Fatal(err)
	}
	value, err := s.SubmitNodeVideo(ctx, wf, "82", domain.NodeVideoSubmissionRequest{SubmissionID: "isolated_current_video", Node: input.Node, BaseRevision: input.Node.TaskRevision, Edges: []EdgeDTO{}})
	id := value.RunID
	if err != nil || id == "" || value.Status != "accepted" {
		t.Fatal("独立任务仍被无关图结构阻止", value, err)
	}
	guard := &noWholeWorkflowVideoReads{Repository: s.repo, definitionRepository: definitions, nodeVideoOverviewRepository: s.repo.(nodeVideoOverviewRepository), independentRunRepository: s.repo.(independentRunRepository), storedVideoRunRepository: s.repo.(storedVideoRunRepository)}
	s.repo = guard
	runs, err := s.VideoRuns(ctx, wf)
	if err != nil || len(runs) != 1 || runs[0].ID != id || guard.fullReads != 0 {
		t.Fatal("轻量进度调用了整图读取", runs, guard.fullReads, err)
	}
	if _, err = s.VideoRuns(ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 999}), wf); !errors.Is(err, domain.ErrNotFound) {
		t.Fatal("轻量读取未隔离用户", err)
	}
}

func TestNodeVideoAPIIndependentCompletionKeepsOtherJobAndNewDraft(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	gate := independentVideoGate{entered: make(chan string, 4), release: map[string]chan struct{}{"prompt 82": make(chan struct{}), "prompt 83": make(chan struct{})}}
	s.resolveVideo = func(string) videoGenerator { return gate }
	s.assetSink = &independentVideoSink{}
	if err := s.slots.SetLimits(RunLimitsDTO{PerUser: 2, PerProvider: 2}); err != nil {
		t.Fatal(err)
	}
	wf, _ := independentVideoCanvas(t, s, ctx, "test-video", 2)
	repo := s.repo.(nodeSubmissionRepository)
	ids := map[string]string{}
	for _, nodeID := range []string{"82", "83"} {
		input, err := repo.LoadNodeContext(ctx, wf, nodeID)
		if err != nil {
			t.Fatal(err)
		}
		value, err := s.SubmitNodeVideo(ctx, wf, nodeID, domain.NodeVideoSubmissionRequest{SubmissionID: "independent_api_" + nodeID, Node: input.Node, BaseRevision: input.Node.TaskRevision, Edges: []EdgeDTO{}})
		if err != nil || value.Status != "accepted" {
			t.Fatal(value, err)
		}
		ids[nodeID] = value.RunID
	}
	for range 2 {
		select {
		case <-gate.entered:
		case <-time.After(3 * time.Second):
			t.Fatal("不同任务未独立进入执行")
		}
	}
	input, err := repo.LoadNodeContext(ctx, wf, "83")
	if err != nil {
		t.Fatal(err)
	}
	input.Node.Input = "仅用于下次生成的新草稿"
	if _, err = repo.CommitNodeDrafts(ctx, wf, []domain.NodeDraftPatch{{Node: input.Node, BaseRevision: input.Node.TaskRevision}}, nil, "83"); err != nil {
		t.Fatal(err)
	}
	close(gate.release["prompt 83"])
	finished := waitRunEnd(t, s, wf, ids["83"])
	if finished.Status != "done" || len(finished.States) != 1 || finished.States["83"].VideoSnapshot.Prompt != "prompt 83" {
		t.Fatal("执行输入变化或携带无关节点", finished)
	}
	if other, err := s.RunStatus(ctx, wf, ids["82"]); err != nil || other.Status != "running" {
		t.Fatal("先完成一个任务影响另一任务", other, err)
	}
	result, err := s.NodeVideoResult(ctx, wf, "83", ids["83"])
	if err != nil || result.Input != input.Node.Input || len(result.ResultHistory) != 1 {
		t.Fatal("完成结果覆盖了新草稿或丢失历史", result, err)
	}
	close(gate.release["prompt 82"])
	if finished = waitRunEnd(t, s, wf, ids["82"]); finished.Status != "done" {
		t.Fatal(finished)
	}
	// 重启后按原编号仍可取回完整历史输入，不回退到整图读取。
	restarted := newTestService(t)
	restarted.repo = s.repo
	output, err := restarted.RunOutputs(ctx, wf, ids["83"], []string{"83"})
	if err != nil || output["83"].VideoSnapshot.Prompt != "prompt 83" {
		t.Fatal("重启后原视频历史不可读取", output, err)
	}
}

func TestNodeVideoCompletedRegistryIsReleasedAndOriginalHistoryReadable(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	s.resolveVideo = func(string) videoGenerator { return &fakeVideoGen{} }
	s.assetSink = &versionAssetSink{}
	wf, _ := independentVideoCanvas(t, s, ctx, "test-video", 1)
	repo := s.repo.(nodeSubmissionRepository)
	first := ""
	for i := range 12 {
		input, err := repo.LoadNodeContext(ctx, wf, "82")
		if err != nil {
			t.Fatal(err)
		}
		value, err := s.SubmitNodeVideo(ctx, wf, "82", domain.NodeVideoSubmissionRequest{SubmissionID: fmt.Sprintf("registry_release_%02d", i), Node: input.Node, BaseRevision: input.Node.TaskRevision, Edges: []EdgeDTO{}})
		if err != nil || value.Status != "accepted" {
			t.Fatal(value, err)
		}
		if i == 0 {
			first = value.RunID
		}
		if run := waitRunEnd(t, s, wf, value.RunID); run.Status != "done" {
			t.Fatal(run)
		}
		for deadline := time.Now().Add(time.Second); ; {
			s.mu.Lock()
			remaining := len(s.runs)
			s.mu.Unlock()
			if remaining == 0 {
				break
			}
			if time.Now().After(deadline) {
				t.Fatal("完成任务持续驻留内存注册表", remaining)
			}
			time.Sleep(time.Millisecond)
		}
	}
	result, err := s.RunOutputs(ctx, wf, first, []string{"82"})
	if err != nil || result["82"].OutputAssetID == "" || result["82"].VideoSnapshot == nil {
		t.Fatal("回收注册表后原历史丢失", result, err)
	}
	if _, err = s.RunUpdates(ctx, wf, first, 0); err != nil {
		t.Fatal("原任务增量状态不可读取", err)
	}
}
