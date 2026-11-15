package app

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"image/png"
	"strings"
	"sync"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
)

func nodeSubmissionRequest(t *testing.T, s *service, ctx context.Context, wf, nodeID, id string) domain.NodeVideoSubmissionRequest {
	t.Helper()
	input, err := s.repo.(nodeSubmissionRepository).LoadNodeContext(ctx, wf, nodeID)
	if err != nil {
		t.Fatal(err)
	}
	node := input.Node
	node.ResultHistory, node.ImageHistory, node.ImageGeneration, node.TaskRevision = nil, nil, nil, ""
	return domain.NodeVideoSubmissionRequest{SubmissionID: id, Node: node, BaseRevision: input.Node.TaskRevision, Edges: []EdgeDTO{}}
}

func TestNodeSubmissionConcurrentReplayPersistsOneOriginalJob(t *testing.T) {
	for _, runtime := range []string{"electron", "chrome"} {
		t.Run(runtime, func(t *testing.T) {
			s, ctx, _, device := canvasFixture(t, runtime)
			wf, _ := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 1)
			req := nodeSubmissionRequest(t, s, ctx, wf, "82", "request_same_1234567890")
			var wait sync.WaitGroup
			responses := make(chan domain.NodeVideoSubmissionDTO, 12)
			errorsCh := make(chan error, 12)
			for range 12 {
				wait.Go(func() { value, err := s.SubmitNodeVideo(ctx, wf, "82", req); responses <- value; errorsCh <- err })
			}
			wait.Wait()
			close(responses)
			close(errorsCh)
			for err := range errorsCh {
				if err != nil {
					t.Fatal(err)
				}
			}
			job := ""
			for value := range responses {
				if value.Status == "accepted" {
					if job != "" && job != value.RunID {
						t.Fatal("同一编号创建多个任务")
					}
					job = value.RunID
				}
			}
			if job == "" {
				t.Fatal("没有持久受理回执")
			}
			state, err := s.canvasVideos.Load(ctx, 1)
			if err != nil || len(state.Jobs) != 1 || state.Jobs[0].ID != job {
				t.Fatal(len(state.Jobs), err)
			}
			// 丢失响应后，只按原编号核对；新service实例也能读出同一原任务。
			restarted := newTestService(t)
			restarted.repo, restarted.canvasVideos = s.repo, s.canvasVideos
			value, err := restarted.NodeVideoSubmission(ctx, wf, "82", req.SubmissionID)
			if err != nil || value.Status != "accepted" || value.RunID != job {
				t.Fatal(value, err)
			}
			req.Node.Input = "其他内容"
			if _, err := s.SubmitNodeVideo(ctx, wf, "82", req); !errors.Is(err, domain.ErrNodeSubmissionReuse) {
				t.Fatal(err)
			}
		})
	}
}

func TestNodeSubmissionOwnScopeAndProtectedFields(t *testing.T) {
	s, ctx, _, device := canvasFixture(t, "electron")
	wf, _ := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 2)
	req := nodeSubmissionRequest(t, s, ctx, wf, "82", "request_scope_1234567890")
	req.Node.ResultHistory = []NodeResultDTO{{ID: "forged", State: NodeRunDTO{Status: "done", OutputAssetID: "foreign"}}}
	req.Node.ImageGeneration = &ImageGenerationDTO{ID: "forged"}
	response, err := s.SubmitNodeVideo(ctx, wf, "82", req)
	if err != nil || response.Status != "accepted" {
		t.Fatal(response, err)
	}
	node, _ := s.repo.(nodeSubmissionRepository).LoadNodeContext(ctx, wf, "82")
	if len(node.Node.ResultHistory) != 0 || node.Node.ImageGeneration != nil {
		t.Fatal("接受了客户端生成状态")
	}
	other := nodeSubmissionRequest(t, s, ctx, wf, "83", "request_unrelated_1234567890")
	other.Inputs = []domain.NodeVideoInputDraft{{Node: req.Node, BaseRevision: node.Node.TaskRevision}}
	if _, err := s.SubmitNodeVideo(ctx, wf, "83", other); !errors.Is(err, domain.ErrInvalidNodeSubmission) {
		t.Fatal("允许修改不相干块", err)
	}
	foreign := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 99})
	if _, err := s.NodeVideoSubmission(foreign, wf, "82", req.SubmissionID); !errors.Is(err, domain.ErrNotFound) {
		t.Fatal("跨用户提交记录可读", err)
	}
	if _, err := s.NodeVideoSubmission(ctx, wf, "83", req.SubmissionID); !errors.Is(err, domain.ErrNodeSubmissionNotFound) {
		t.Fatal("跨节点记录可读", err)
	}
	if _, err := s.SubmitNodeVideo(ctxutil.WithReadOnly(ctx, true), wf, "83", other); !errors.Is(err, ErrUnauthorized) {
		t.Fatal("只读代看可提交", err)
	}
}

func TestNodeSubmissionInterruptedPreparationIsReadOnlyAndCanBeReplaced(t *testing.T) {
	s, ctx, _, device := canvasFixture(t, "chrome")
	wf, _ := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 1)
	repo := s.repo.(nodeSubmissionRepository)
	original := domain.NodeSubmissionRecord{SubmissionID: "request_interrupted_1234567890", NodeID: "82", PayloadHash: "hash", RunID: "cv_not_dispatched", Phase: "pending"}
	if err := repo.StoreNodeSubmission(ctx, wf, original); err != nil {
		t.Fatal(err)
	}
	value, err := s.NodeVideoSubmission(ctx, wf, "82", original.SubmissionID)
	if err != nil || value.Status != "failed" {
		t.Fatal(value, err)
	}
	stored, _ := repo.LoadNodeSubmission(ctx, wf, original.SubmissionID)
	if stored.Phase != "pending" {
		t.Fatal("只读核对改写了历史")
	}
	req := nodeSubmissionRequest(t, s, ctx, wf, "82", "request_after_interrupt_1234567890")
	value, err = s.SubmitNodeVideo(ctx, wf, "82", req)
	if err != nil || value.Status != "accepted" {
		t.Fatal(value, err)
	}
	state, _ := s.canvasVideos.Load(ctx, 1)
	if len(state.Jobs) != 1 {
		t.Fatal("重复派发", len(state.Jobs))
	}
}

func TestNodeSubmissionValidationFailureRetainsSavedRevision(t *testing.T) {
	s, ctx, _, device := canvasFixture(t, "electron")
	wf, _ := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 1)
	req := nodeSubmissionRequest(t, s, ctx, wf, "82", "request_invalid_1234567890")
	req.Node.Video = &VideoParamsDTO{Mode: "text", DurationSec: 99}
	value, err := s.SubmitNodeVideo(ctx, wf, "82", req)
	if err != nil || value.Status != "failed" || value.Revisions["82"] == "" || value.Message == "" {
		t.Fatal(value, err)
	}
	state, _ := s.canvasVideos.Load(ctx, 1)
	if len(state.Jobs) != 0 {
		t.Fatal("参数检查失败仍创建任务")
	}
	bad := req
	bad.SubmissionID = "request_stale_1234567890"
	bad.Node.Input = "旧页面更改"
	if _, err := s.SubmitNodeVideo(ctx, wf, "82", bad); !errors.Is(err, domain.ErrNodeConflict) {
		t.Fatal(fmt.Sprint(value), err)
	}
}

func TestNodeSubmissionDeletionAndUndoCannotReviveInFlightAdmission(t *testing.T) {
	s, ctx, _, device := canvasFixture(t, "electron")
	wf, nodes := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 1)
	nodes[0].Video = &VideoParamsDTO{Mode: "omni", DurationSec: 5, AspectRatio: "16:9"}
	nodes[0].Attachments = []AttachmentDTO{{AssetID: "image", Name: "同名.png", Kind: "img"}}
	if err := s.Save(ctx, wf, SaveReq{Name: "输入", Nodes: nodes}); err != nil {
		t.Fatal(err)
	}
	var encoded bytes.Buffer
	if err := png.Encode(&encoded, image.NewRGBA(image.Rect(0, 0, 4, 4))); err != nil {
		t.Fatal(err)
	}
	blocked := nodeVideoBlockingAssets{entered: make(chan struct{}), resume: make(chan struct{}), data: encoded.Bytes()}
	s.assets = blocked
	req := nodeSubmissionRequest(t, s, ctx, wf, "82", "request_delete_1234567890")
	req.Node.Input = "即将删除的提交"
	type reply struct {
		value domain.NodeVideoSubmissionDTO
		err   error
	}
	finished := make(chan reply, 1)
	go func() { value, err := s.SubmitNodeVideo(ctx, wf, "82", req); finished <- reply{value, err} }()
	select {
	case <-blocked.entered:
	case <-time.After(3 * time.Second):
		t.Fatal("未进入锁外准备")
	}
	repo := s.repo.(nodeSubmissionRepository)
	current, err := repo.LoadNodeContext(ctx, wf, "82")
	if err != nil {
		t.Fatal(err)
	}
	if err = s.Save(ctx, wf, SaveReq{Name: "输入", Nodes: []NodeDTO{}, DeletedNodeIDs: []string{"82"}, NodeVersions: map[string]string{"82": current.Node.TaskRevision}}); err != nil {
		t.Fatal(err)
	}
	// 恢复同一ID和同一内容，内容hash相同也不能使删除前的提交继续。
	if err = s.Save(ctx, wf, SaveReq{Name: "输入", Nodes: []NodeDTO{current.Node}}); err != nil {
		t.Fatal(err)
	}
	close(blocked.resume)
	select {
	case got := <-finished:
		if got.err != nil || got.value.Status != "failed" {
			t.Fatal(got.value, got.err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("旧准备未结束")
	}
	state, _ := s.canvasVideos.Load(ctx, 1)
	if len(state.Jobs) != 0 {
		t.Fatal("删除前的提交被恢复并派发")
	}
}

func TestNodeSubmissionCanvasRestoresOriginalAPIStatusAndSavedResultAfterRestart(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	release := make(chan struct{})
	gate := independentVideoGate{entered: make(chan string, 1), release: map[string]chan struct{}{"prompt 82": release}}
	s.resolveVideo = func(string) videoGenerator { return gate }
	s.assetSink = &independentVideoSink{}
	wf, _ := independentVideoCanvas(t, s, ctx, "test-video", 1)
	req := nodeSubmissionRequest(t, s, ctx, wf, "82", "request_restart_canvas_1234567890")
	response, err := s.SubmitNodeVideo(ctx, wf, "82", req)
	if err != nil || response.Status != "accepted" {
		t.Fatal(response, err)
	}
	t.Cleanup(func() { _ = s.StopRun(ctx, wf, response.RunID) })
	select {
	case <-gate.entered:
	case <-time.After(3 * time.Second):
		t.Fatal("原API未开始")
	}
	restarted := newTestService(t)
	restarted.repo = s.repo
	view, err := restarted.GetCanvas(ctxutil.WithReadOnly(ctx, true), wf)
	if err != nil || len(view.VideoRuns) != 1 || view.VideoRuns[0].ID != response.RunID || view.VideoRuns[0].Status != "running" || view.VideoRuns[0].States["82"].VideoProgress.Phase != "submission_unknown" {
		t.Fatal("首次画布读取丢失了原API未决状态", view.VideoRuns, err)
	}
	close(release)
	done := waitRunEnd(t, s, wf, response.RunID)
	if done.Status != "done" {
		t.Fatal(done)
	}
	// 模拟资产/原运行已经保存、节点历史尚未发布的中断窗口。
	f, err := s.loadDefinition(ctx, wf)
	if err != nil {
		t.Fatal(err)
	}
	f.Workflow.Nodes[0].ResultHistory = nil
	if err = s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	view, err = restarted.GetCanvas(ctxutil.WithReadOnly(ctx, true), wf)
	if err != nil || len(view.VideoRuns) != 1 || view.VideoRuns[0].Status != "done" || len(view.Workflow.Nodes[0].ResultHistory) != 1 || view.Workflow.Nodes[0].ResultHistory[0].RunID != response.RunID || view.Workflow.Nodes[0].ResultHistory[0].State.OutputAssetID != done.States["82"].OutputAssetID {
		t.Fatal("画布未按原资产恢复结果显示", view, err)
	}
	after, err := s.loadDefinition(ctx, wf)
	if err != nil || len(after.Workflow.Nodes[0].ResultHistory) != 0 {
		t.Fatal("读取修改了原历史", err)
	}
	view.Workflow.Nodes[0].ResultCurrentID = done.States["82"].GenerationID
	if err = restarted.Save(ctx, wf, SaveReq{Name: view.Workflow.Name, Nodes: view.Workflow.Nodes, Edges: view.Workflow.Edges, NodeVersions: map[string]string{"82": view.Workflow.Nodes[0].TaskRevision}}); err != nil {
		t.Fatal("不能正常采用已保存的原结果", err)
	}
	after, err = s.loadDefinition(ctx, wf)
	if err != nil || len(after.Workflow.Nodes[0].ResultHistory) != 1 || after.Workflow.Nodes[0].ResultHistory[0].RunID != response.RunID || after.Workflow.Nodes[0].ResultCurrentID != done.States["82"].GenerationID {
		t.Fatal("显式保存未恢复权威历史", after, err)
	}
}

type canvasRevisionOverviewGuard struct {
	Repository
	definitionRepository
	nodeSubmissionRepository
	overviewReads int
}

func (r *canvasRevisionOverviewGuard) LoadTaskOverview(context.Context, string) (domain.NodeTaskOverview, error) {
	r.overviewReads++
	return domain.NodeTaskOverview{}, errors.New("canvas revisions must not read a second workflow snapshot")
}

func TestNodeSubmissionCanvasRevisionMatchesItsDraftSnapshot(t *testing.T) {
	s, ctx, _, device := canvasFixture(t, "electron")
	wf, _ := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 1)
	baseRepo := s.repo
	guard := &canvasRevisionOverviewGuard{Repository: baseRepo, definitionRepository: baseRepo.(definitionRepository), nodeSubmissionRepository: baseRepo.(nodeSubmissionRepository)}
	s.repo = guard
	for _, read := range []func(context.Context, string) (WorkflowDetail, error){s.Get, s.GetPreview} {
		legacy, err := read(ctx, wf)
		if err != nil || len(legacy.Workflow.Nodes) != 1 || legacy.Workflow.Nodes[0].TaskRevision != "" {
			t.Fatal("legacy reads unexpectedly added editable revision projection", legacy.Workflow.Nodes, err)
		}
	}
	canvas, err := s.GetCanvas(ctx, wf)
	if err != nil || guard.overviewReads != 0 || len(canvas.Workflow.Nodes) != 1 {
		t.Fatal("canvas draft/token were fetched from separate snapshots", guard.overviewReads, canvas.Workflow.Nodes, err)
	}
	node := canvas.Workflow.Nodes[0]
	stored, err := guard.LoadNodeDraft(ctx, wf, node.ID)
	if err != nil || node.TaskRevision == "" || node.TaskRevision != stored.Node.TaskRevision || node.TaskRevision != domain.NodeTaskRevision(stored.Node, stored.Edges...) {
		t.Fatal("canvas revision does not identify its authoritative draft", node.TaskRevision, stored.Node.TaskRevision, err)
	}
	// 另一客户端在首次读取后保存；旧版本必须仍对应旧输入，
	// 不能借用新令牌覆盖并发修改。
	otherClient := newTestService(t)
	otherClient.repo = baseRepo
	updated := node
	updated.Input = "其他页面保存的新正文"
	saved := make(chan error, 1)
	go func() {
		saved <- otherClient.Save(ctx, wf, SaveReq{Name: canvas.Workflow.Name, Nodes: []NodeDTO{updated}, Edges: canvas.Workflow.Edges, NodeVersions: map[string]string{node.ID: node.TaskRevision}})
	}()
	if err = <-saved; err != nil {
		t.Fatal(err)
	}
	latest, err := guard.LoadNodeDraft(ctx, wf, node.ID)
	if err != nil || latest.Node.TaskRevision == node.TaskRevision || latest.Node.Input != updated.Input {
		t.Fatal("second client did not advance the input revision", latest.Node, err)
	}
	_, err = s.SubmitNodeVideo(ctx, wf, node.ID, domain.NodeVideoSubmissionRequest{SubmissionID: "request_canvas_old_token_123456", Node: node, BaseRevision: node.TaskRevision, Edges: canvas.Workflow.Edges})
	var conflict *errs.Error
	if !errors.Is(err, domain.ErrNodeConflict) || !errors.As(err, &conflict) || conflict.Code != 60050 {
		t.Fatal("stale canvas draft was accepted or returned the wrong conflict", err)
	}
	state, err := s.canvasVideos.Load(ctx, 1)
	if err != nil || len(state.Jobs) != 0 {
		t.Fatal("stale snapshot created a generation job", state.Jobs, err)
	}
}

func TestNodeSubmissionCanvasRevisionSurvivesRouteAndImageProjection(t *testing.T) {
	for _, action := range []string{"submit", "save"} {
		t.Run(action, func(t *testing.T) {
			s, ctx, wf, _ := nodeVideoImageSelectionFixture(t, true)
			routes, _ := routeFixture(t)
			s.routes, s.imageModels = routes.routes, routes.imageModels
			f, err := s.loadDefinition(ctx, wf)
			if err != nil {
				t.Fatal(err)
			}
			for i := range f.Workflow.Nodes {
				node := &f.Workflow.Nodes[i]
				if node.ID != "picture" {
					continue
				}
				node.Model = "managed-image:a:gpt-image-2"
				node.ImageHistory[1].Source = "generated"
				node.ImageHistory[1].Prompt = strings.Repeat("后一次生成的完整历史提示词", 100)
				node.ImageHistory[1].Model = "managed-image:a:gpt-image-2"
				// 继续采用较早上传的图片，不能改选较新生成的图片。
				node.ImageCurrentID = node.ImageHistory[0].ID
				node.Attachments = []AttachmentDTO{node.ImageHistory[0].Attachment}
			}
			f.Workflow.Edges = []EdgeDTO{{From: "picture", To: "82"}}
			if err = s.storeDefinition(ctx, f); err != nil {
				t.Fatal(err)
			}
			canvas, err := s.GetCanvas(ctx, wf)
			if err != nil {
				t.Fatal(err)
			}
			byID := map[string]NodeDTO{}
			versions := map[string]string{}
			for _, node := range canvas.Workflow.Nodes {
				byID[node.ID], versions[node.ID] = node, node.TaskRevision
			}
			picture, video := byID["picture"], byID["82"]
			stored, err := s.repo.(nodeSubmissionRepository).LoadNodeDraft(ctx, wf, "picture")
			if err != nil || picture.Model != "route-image:gpt-image-2" || stored.Node.Model != "managed-image:a:gpt-image-2" || picture.TaskRevision != stored.Node.TaskRevision {
				t.Fatal("route projection replaced the authoritative image revision", picture, stored.Node, err)
			}
			if picture.TaskRevision == domain.NodeTaskRevision(picture) || picture.ImageCurrentID != "versionA" || picture.Attachments[0].AssetID != "assetA" || len(picture.ImageHistory) != 2 || !picture.ImageHistory[1].SnapshotTruncated || picture.ImageHistory[1].Prompt != "" {
				t.Fatal("fixture did not project the model/history independently of the revision", picture)
			}
			if action == "save" {
				if err = s.Save(ctx, wf, SaveReq{Name: canvas.Workflow.Name, Nodes: canvas.Workflow.Nodes, Edges: canvas.Workflow.Edges, NodeVersions: versions}); err != nil {
					t.Fatal("immediate save of projected canvas was rejected", err)
				}
			} else {
				picture.ImageHistory, picture.ResultHistory = nil, nil
				video.ImageHistory, video.ResultHistory = nil, nil
				req := domain.NodeVideoSubmissionRequest{SubmissionID: "request_projected_canvas_123456", Node: video, BaseRevision: video.TaskRevision, Edges: canvas.Workflow.Edges,
					Inputs: []domain.NodeVideoInputDraft{{Node: picture, BaseRevision: picture.TaskRevision}}}
				response, err := s.SubmitNodeVideo(ctx, wf, video.ID, req)
				if err != nil || response.Status != "accepted" {
					t.Fatal("immediate submission of projected canvas was rejected", response, err)
				}
				state, err := s.canvasVideos.Load(ctx, 1)
				if err != nil || len(state.Jobs) != 1 || len(state.Jobs[0].References) != 1 || state.Jobs[0].References[0].AssetID != "assetA" {
					t.Fatal("projection changed the adopted historical image", state.Jobs, err)
				}
			}
			after, err := s.repo.(nodeSubmissionRepository).LoadNodeDraft(ctx, wf, "picture")
			if err != nil || after.Node.ImageCurrentID != "versionA" || after.Node.Attachments[0].AssetID != "assetA" || len(after.Node.ImageHistory) != 2 || after.Node.ImageHistory[1].Prompt != stored.Node.ImageHistory[1].Prompt {
				t.Fatal("projected request altered authoritative image adoption/history", after.Node, err)
			}
		})
	}
}
