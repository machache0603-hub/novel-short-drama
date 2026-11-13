package app

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"sync"
	"testing"
	"time"

	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
)

func independentVideoCanvas(t *testing.T, s *service, ctx context.Context, model string, count int) (string, []NodeDTO) {
	t.Helper()
	detail, err := s.Create(ctx, "独立视频")
	if err != nil {
		t.Fatal(err)
	}
	nodes := []NodeDTO{}
	for i := range count {
		id := fmt.Sprint(82 + i)
		nodes = append(nodes, NodeDTO{ID: id, Title: id, Role: roleVideo, Model: model, Input: "prompt " + id, Video: &VideoParamsDTO{Mode: "text", DurationSec: 5, AspectRatio: "16:9"}})
		if len(model) >= 8 && model[:8] == "browser:" {
			nodes[len(nodes)-1].Video.Mode = "omni"
			nodes[len(nodes)-1].Video.Resolution = "720p"
		}
	}
	if err = s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "独立视频", Nodes: nodes}); err != nil {
		t.Fatal(err)
	}
	return detail.Workflow.ID, nodes
}

func TestIndependentVideoFourChannelsQueueRestoreAndStopIsolation(t *testing.T) {
	for _, channel := range []string{"DB1", "DB2", "DB3", "DB4"} {
		t.Run(channel, func(t *testing.T) {
			var s *service
			var token, model string
			ctx := testWorkflowContext()
			switch channel {
			case "DB1":
				var devices []map[string]string
				s, _, devices, _ = poolFixture(t, 1, 100)
				token, model = devices[0]["token"], "browser:pool:seedance-2.0-fast"
			case "DB2":
				var device string
				s, _, token, device = browserFixture(t)
				model = "browser:" + device + ":seedance-2.0-fast"
			default:
				runtime := "electron"
				if channel == "DB4" {
					runtime = "chrome"
				}
				var device string
				s, _, token, device = canvasFixture(t, runtime)
				model = "canvas-protocol:" + device + ":seedance-2.0-fast"
			}
			wf, _ := independentVideoCanvas(t, s, ctx, model, 3)
			first, err := s.StartRun(ctx, wf, "82", "single")
			if err != nil {
				t.Fatal(err)
			}
			claim := func(service *service) string {
				t.Helper()
				if channel == "DB3" || channel == "DB4" {
					job, e := service.ClaimCanvasVideo(context.Background(), token)
					if e != nil || job == nil {
						t.Fatal(job, e)
					}
					return job.ID
				}
				job, e := service.ClaimBrowserVideo(context.Background(), token)
				if e != nil || job == nil {
					t.Fatal(job, e)
				}
				return job.ID
			}
			if got := claim(s); got != first {
				t.Fatal("wrong original claim", got)
			}
			second, err := s.StartRun(ctx, wf, "83", "single")
			if err != nil {
				t.Fatal("82 blocked 83 admission", err)
			}
			third, err := s.StartRun(ctx, wf, "84", "single")
			if err != nil {
				t.Fatal("82 blocked 84 admission", err)
			}
			if _, err = s.StartRun(ctx, wf, "82", "single"); !errors.Is(err, ErrAlreadyRun) {
				t.Fatal("same node not reserved", err)
			}
			if _, err = s.StartRun(ctx, wf, "83", "downstream"); !errors.Is(err, ErrAlreadyRun) {
				t.Fatal("exclusive branch admitted", err)
			}
			for _, id := range []string{second, third} {
				r, e := s.RunStatus(ctx, wf, id)
				if e != nil || r.Status != "running" || r.States[r.VideoNodeID].Status != "queued" {
					t.Fatal("no independent resource queue", r, e)
				}
			}
			restarted := newTestService(t)
			restarted.repo, restarted.browserVideos, restarted.canvasVideos, restarted.billing = s.repo, s.browserVideos, s.canvasVideos, s.billing
			var before any
			owner, _ := workflowUser(ctx)
			if s.canvasVideos != nil {
				before, _ = s.canvasVideos.Load(ctx, owner.ID)
			} else {
				storeOwner := owner.ID
				if channel == "DB1" {
					storeOwner = 0
				}
				before, _ = s.browserVideos.Load(ctx, storeOwner)
			}
			runs, err := restarted.VideoRuns(ctx, wf)
			if err != nil || len(runs) != 3 {
				t.Fatal("refresh lost running IDs", runs, err)
			}
			for i, r := range runs {
				if r.VideoNodeID != fmt.Sprint(82+i) || len(r.States) != 1 || r.Status != "running" {
					t.Fatal("foreign retained state exposed", r)
				}
			}
			var after any
			if s.canvasVideos != nil {
				after, _ = s.canvasVideos.Load(ctx, owner.ID)
			} else {
				storeOwner := owner.ID
				if channel == "DB1" {
					storeOwner = 0
				}
				after, _ = s.browserVideos.Load(ctx, storeOwner)
			}
			if !reflect.DeepEqual(before, after) {
				t.Fatal("read-only refresh changed original jobs")
			}
			other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 987})
			if _, err = restarted.VideoRuns(other, wf); err == nil {
				t.Fatal("cross-owner read")
			}
			if err = restarted.StopRun(ctx, wf, second); err != nil {
				t.Fatal(err)
			}
			a, _ := restarted.RunStatus(ctx, wf, first)
			c, _ := restarted.RunStatus(ctx, wf, third)
			if a.Status != "running" || c.Status != "running" {
				t.Fatal("stopping 83 changed 82/84")
			}
			if err = restarted.StopRun(ctx, wf, first); err != nil {
				t.Fatal(err)
			}
			if got := claim(restarted); got != third {
				t.Fatal("queue did not preserve original 84", got)
			}
		})
	}
}

func TestIndependentVideoThirtyManualAdmissionsUseExistingScheduler(t *testing.T) {
	for _, runtime := range []string{"electron", "chrome"} {
		t.Run(runtime, func(t *testing.T) {
			s, ctx, token, device := canvasFixture(t, runtime)
			req := canvasClaimRequest()
			if j, e := s.ClaimCanvasVideoNext(canvasSchedulerContext(req), token, req); e != nil || j != nil {
				t.Fatal(j, e)
			}
			wf, nodes := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 30)
			ids := map[string]bool{}
			for _, node := range nodes {
				id, e := s.StartRun(ctx, wf, node.ID, "single")
				if e != nil || ids[id] {
					t.Fatal(node.ID, id, e)
				}
				ids[id] = true
			}
			first := canvasNext(t, s, token, &req)
			if first == nil {
				t.Fatal("first missing")
			}
			second := canvasNext(t, s, token, &req, first.ID)
			if second == nil || second.ID == first.ID {
				t.Fatal("second concurrent claim missing")
			}
			if next := canvasNext(t, s, token, &req, first.ID, second.ID); next != nil {
				t.Fatal("resource capacity bypassed")
			}
			runs, e := s.VideoRuns(ctx, wf)
			if e != nil || len(runs) != 30 {
				t.Fatal(len(runs), e)
			}
			for _, r := range runs {
				if !ids[r.ID] {
					t.Fatal("refresh invented a run", r.ID)
				}
			}
		})
	}
}

func TestIndependentVideoSameNodeConcurrentAdmissionIsAtomic(t *testing.T) {
	s, ctx, _, device := canvasFixture(t, "electron")
	wf, _ := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 1)
	var wg sync.WaitGroup
	errorsCh := make(chan error, 20)
	for range 20 {
		wg.Add(1)
		go func() { defer wg.Done(); _, e := s.StartRun(ctx, wf, "82", "single"); errorsCh <- e }()
	}
	wg.Wait()
	close(errorsCh)
	success := 0
	for e := range errorsCh {
		if e == nil {
			success++
		} else if !errors.Is(e, ErrAlreadyRun) {
			t.Fatal(e)
		}
	}
	if success != 1 {
		t.Fatal("duplicate submission admitted", success)
	}
}

type independentVideoGate struct {
	entered chan string
	release map[string]chan struct{}
}

func (g independentVideoGate) Name() string { return "isolated-video" }
func (g independentVideoGate) GenerateVideo(ctx context.Context, req videoRequest) (mediaOutput, int, error) {
	g.entered <- req.Prompt
	select {
	case <-g.release[req.Prompt]:
	case <-ctx.Done():
		return mediaOutput{}, 0, ctx.Err()
	}
	return mediaOutput{Name: "result.mp4", Mime: "video/mp4", Data: []byte(req.Prompt)}, 0, nil
}

type independentVideoSink struct {
	mu    sync.Mutex
	names []string
}

func (s *independentVideoSink) SaveAsset(_ context.Context, _, name string, _ []byte) (string, string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.names = append(s.names, name)
	return fmt.Sprint("asset", len(s.names)), name, nil
}

func TestIndependentVideoAPIOutOfOrderResultsPreserveOtherJobAndDrafts(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	gate := independentVideoGate{entered: make(chan string, 4), release: map[string]chan struct{}{"prompt 82": make(chan struct{}), "prompt 83": make(chan struct{})}}
	s.resolveVideo = func(string) videoGenerator { return gate }
	s.assetSink = &independentVideoSink{}
	if e := s.slots.SetLimits(RunLimitsDTO{PerUser: 2, PerProvider: 2}); e != nil {
		t.Fatal(e)
	}
	wf, nodes := independentVideoCanvas(t, s, ctx, "test-video", 2)
	a, e := s.StartRun(ctx, wf, "82", "single")
	if e != nil {
		t.Fatal(e)
	}
	b, e := s.StartRun(ctx, wf, "83", "single")
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { _ = s.StopRun(ctx, wf, a); _ = s.StopRun(ctx, wf, b) })
	for range 2 {
		select {
		case <-gate.entered:
		case <-time.After(3 * time.Second):
			t.Fatal("second API never executed")
		}
	}
	if s.workflowNodeRunActive(1, wf, "missing", "") {
		t.Fatal("retained state reserved foreign node")
	}
	if _, e = s.StartRun(ctx, wf, "82", "single"); !errors.Is(e, ErrAlreadyRun) {
		t.Fatal(e)
	}
	nodes[0].Input = "new unsent draft"
	nodes[0].X = 982
	if e = s.Save(ctx, wf, SaveReq{Name: "edited", Nodes: nodes}); e != nil {
		t.Fatal(e)
	}
	close(gate.release["prompt 83"])
	if got := waitRunEnd(t, s, wf, b); got.Status != "done" {
		t.Fatal(got)
	}
	still, _ := s.RunStatus(ctx, wf, a)
	if still.Status != "running" {
		t.Fatal("83 completion ended 82")
	}
	detail, e := s.Get(ctx, wf)
	if e != nil || len(detail.VideoRuns) != 2 || detail.Workflow.Nodes[0].Input != "new unsent draft" || detail.Workflow.Nodes[0].X != 982 || len(detail.Workflow.Nodes[1].ResultHistory) != 1 {
		t.Fatal(detail, e)
	}
	// A stale autosave cannot erase B's server result while A is still running.
	if e = s.Save(ctx, wf, SaveReq{Name: "edited", Nodes: nodes}); e != nil {
		t.Fatal(e)
	}
	close(gate.release["prompt 82"])
	if got := waitRunEnd(t, s, wf, a); got.Status != "done" {
		t.Fatal(got)
	}
	detail, e = s.Get(ctx, wf)
	if e != nil {
		t.Fatal(e)
	}
	for _, node := range detail.Workflow.Nodes {
		if len(node.ResultHistory) != 1 || node.ResultHistory[0].State.VideoSnapshot.Prompt != "prompt "+node.ID {
			t.Fatal("immutable own result lost", node)
		}
	}
	for _, run := range detail.VideoRuns {
		if len(run.States) != 1 || run.States[run.VideoNodeID].Status != "done" {
			t.Fatal(run)
		}
	}
}

func TestIndependentVideoAPIQueuesAndStopOnlySelectedRun(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	gate := independentVideoGate{entered: make(chan string, 4), release: map[string]chan struct{}{"prompt 82": make(chan struct{}), "prompt 83": make(chan struct{})}}
	s.resolveVideo = func(string) videoGenerator { return gate }
	s.assetSink = &independentVideoSink{}
	if e := s.slots.SetLimits(RunLimitsDTO{PerUser: 1, PerProvider: 1}); e != nil {
		t.Fatal(e)
	}
	wf, _ := independentVideoCanvas(t, s, ctx, "test-video", 2)
	a, e := s.StartRun(ctx, wf, "82", "single")
	if e != nil {
		t.Fatal(e)
	}
	select {
	case <-gate.entered:
	case <-time.After(3 * time.Second):
		t.Fatal("first not executing")
	}
	b, e := s.StartRun(ctx, wf, "83", "single")
	if e != nil {
		t.Fatal("capacity should queue admission", e)
	}
	t.Cleanup(func() { _ = s.StopRun(ctx, wf, a); _ = s.StopRun(ctx, wf, b) })
	for deadline := time.Now().Add(3 * time.Second); ; {
		r, _ := s.RunStatus(ctx, wf, b)
		if r.States["83"].Queue != nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("second not in capacity queue", r)
		}
		time.Sleep(time.Millisecond)
	}
	select {
	case <-gate.entered:
		t.Fatal("capacity bypassed")
	default:
	}
	if e = s.StopRun(ctx, wf, a); e != nil {
		t.Fatal(e)
	}
	select {
	case <-gate.entered:
	case <-time.After(3 * time.Second):
		t.Fatal("stop did not release capacity to original 83")
	}
	r, _ := s.RunStatus(ctx, wf, b)
	if r.Status != "running" {
		t.Fatal("stop cancelled another run", r)
	}
	close(gate.release["prompt 83"])
	if waitRunEnd(t, s, wf, b).Status != "done" {
		t.Fatal("83 did not complete")
	}
}

func TestIndependentVideoManualOutsideBatchAndCrossChannelSameNodeFence(t *testing.T) {
	s, ctx, _, _, wf, _ := canvasBatchFixture(t, 2)
	detail, e := s.Get(ctx, wf)
	if e != nil {
		t.Fatal(e)
	}
	node := detail.Workflow.Nodes[0]
	node.ID = "manual"
	node.Title = "manual"
	if e = s.Save(ctx, wf, SaveReq{Name: detail.Workflow.Name, Nodes: append(detail.Workflow.Nodes, node)}); e != nil {
		t.Fatal(e)
	}
	id, e := s.StartRun(ctx, wf, node.ID, "single")
	if e != nil || id == "" {
		t.Fatal("batch blocked nonmember", e)
	}
	if _, e = s.StartRun(ctx, wf, "video0", "single"); e == nil {
		t.Fatal("manual duplicate of batch member")
	}
	// Changing the selected channel cannot give an active node a second run.
	s.browserVideos = repository.NewBrowserVideoStore(t.TempDir(), nil)
	p, e := s.BrowserPairing(ctx)
	if e != nil {
		t.Fatal(e)
	}
	paired, e := s.BrowserPair(context.Background(), p.Code, "native")
	if e != nil {
		t.Fatal(e)
	}
	node.Model = "browser:" + paired["deviceId"] + ":seedance-2.0-fast"
	f, e := s.loadLatest(ctx, wf)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = s.startBrowserVideo(ctx, f, node, nil); !errors.Is(e, ErrAlreadyRun) {
		t.Fatal("canvas->native same node bypassed", e)
	}
}

func TestIndependentVideoOldCanvasProjectionDoesNotRewriteCheckpoint(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "electron")
	wf, id := canvasWorkflow(t, s, ctx, device)
	canvasAccepted(t, s, ctx, token, id)
	u, _ := workflowUser(ctx)
	state, e := s.canvasVideos.Load(ctx, u.ID)
	if e != nil {
		t.Fatal(e)
	}
	state.Jobs[0].Run.VideoNodeID = ""
	state.Jobs[0].Run.States["foreign"] = NodeRunDTO{Status: "running"}
	if e = s.canvasVideos.Save(ctx, u.ID, state); e != nil {
		t.Fatal(e)
	}
	before, _ := s.canvasVideos.Load(ctx, u.ID)
	runs, e := s.VideoRuns(ctx, wf)
	after, _ := s.canvasVideos.Load(ctx, u.ID)
	if e != nil || len(runs) != 1 || runs[0].VideoNodeID != "video" || len(runs[0].States) != 1 || !reflect.DeepEqual(before, after) {
		t.Fatal("legacy metadata/checkpoint changed", runs, e)
	}
}

func TestIndependentVideoForeignRetainedStatesCannotStopOrReserveAnotherNode(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	s.runs["a"] = &liveRun{id: "a", wfID: "wf", ownerID: 1, videoNodeID: "82", status: "running", states: map[string]*NodeRunDTO{"82": {Status: "running"}, "83": {Status: "running"}}}
	s.runs["b"] = &liveRun{id: "b", wfID: "wf", ownerID: 1, videoNodeID: "83", status: "running", states: map[string]*NodeRunDTO{"82": {Status: "running"}, "83": {Status: "running"}}}
	if s.workflowNodeRunActive(1, "wf", "83", "b") {
		t.Fatal("A retained snapshot reserved B")
	}
	targets := s.deletedRunTargets(ctx, "wf", []string{"82"}, []NodeDTO{{ID: "83", Role: roleVideo}})
	if !reflect.DeepEqual(targets, []string{"a"}) {
		t.Fatal("deleting A would stop another run", targets)
	}
}

func TestIndependentVideoProjectionSelectsLatestOwnedRunRegardlessOfStoreOrder(t *testing.T) {
	detail := WorkflowDetail{Workflow: WorkflowDTO{Nodes: []NodeDTO{{ID: "82", Role: roleVideo}, {ID: "83", Role: roleVideo}}}}
	old := RunDTO{ID: "old", VideoNodeID: "82", Status: "failed", StartedAt: "2026-11-13T10:00:00.1001Z", States: map[string]NodeRunDTO{"82": {Status: "failed"}}}
	newer := RunDTO{ID: "new", VideoNodeID: "82", Status: "stopped", StartedAt: "2026-11-13T10:00:00.1002Z", States: map[string]NodeRunDTO{"82": {Status: "idle"}}}
	active := RunDTO{ID: "other", VideoNodeID: "83", Status: "running", StartedAt: "2026-11-13T10:00:00Z", States: map[string]NodeRunDTO{"83": {Status: "running"}}}
	for _, run := range []RunDTO{newer, active, old} {
		projectVideoRun(&detail, workflowFile{}, run, run.VideoNodeID)
	}
	if len(detail.VideoRuns) != 2 || detail.VideoRuns[0].ID != "new" || detail.VideoRuns[1].ID != "other" {
		t.Fatal(detail.VideoRuns)
	}
}
