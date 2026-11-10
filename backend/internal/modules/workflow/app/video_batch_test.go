package app

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
)

// 不连接浏览器或模型服务；浏览器任务仅写隔离的临时文件。
func batchFixture(t *testing.T, count int) (*service, context.Context, string, domain.VideoBatchRequest) {
	t.Helper()
	s, ctx, _, device := browserFixture(t)
	s.imageDeliveryClosing = true // 测试手动推进持久化状态机
	t.Cleanup(func() { s.imageDeliveryCancel() })
	detail, err := s.Create(ctx, "批量验收")
	if err != nil {
		t.Fatal(err)
	}
	nodes := make([]NodeDTO, count)
	ids := make([]string, count)
	for i := range nodes {
		ids[i] = fmt.Sprintf("video-%03d", i+1)
		nodes[i] = NodeDTO{ID: ids[i], Title: fmt.Sprint(i + 1), Role: "video", Model: "browser:" + device + ":seedance-2.0-fast", Input: fmt.Sprintf("测试镜头%d", i+1), Video: &VideoParamsDTO{Mode: "omni", DurationSec: 15, Resolution: "720p", AspectRatio: "16:9"}}
	}
	if err = s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "批量验收", Nodes: nodes}); err != nil {
		t.Fatal(err)
	}
	return s, ctx, detail.Workflow.ID, domain.VideoBatchRequest{ID: "batch-fixture-00000001", NodeIDs: ids}
}
func submitBatch(t *testing.T, s *service, ctx context.Context, wf string, req domain.VideoBatchRequest) *domain.VideoBatchDTO {
	t.Helper()
	b, e := s.SubmitVideoBatch(ctx, wf, req)
	if e != nil {
		t.Fatal(e)
	}
	return b
}
func advanceBatch(t *testing.T, s *service, ctx context.Context, wf string) {
	t.Helper()
	if _, e := s.advanceVideoBatch(ctx, wf); e != nil {
		t.Fatal(e)
	}
}
func readBatch(t *testing.T, s *service, ctx context.Context, wf string) *domain.VideoBatchDTO {
	t.Helper()
	b, e := s.VideoBatch(ctx, wf)
	if e != nil {
		t.Fatal(e)
	}
	return b
}

func TestVideoBatchOrdered100IdempotentAndScoped(t *testing.T) {
	s, ctx, wf, req := batchFixture(t, 100)
	b := submitBatch(t, s, ctx, wf, req)
	for i, item := range b.Items {
		if item.NodeID != req.NodeIDs[i] || item.Status != "queued" {
			t.Fatalf("order %d: %+v", i, item)
		}
	}
	again := submitBatch(t, s, ctx, wf, req)
	if !reflect.DeepEqual(b, again) {
		t.Fatal("duplicate changed receipt")
	}
	req.ID = "batch-fixture-00000002"
	req.PreviousID = b.ID
	if _, e := s.SubmitVideoBatch(ctx, wf, req); e == nil {
		t.Fatal("overlapping batch accepted")
	}
	if _, e := s.StartRun(ctx, wf, req.NodeIDs[0], "single"); e == nil {
		t.Fatal("manual duplicate accepted")
	}
	if _, e := s.VideoBatch(ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: 9988123}), wf); !errors.Is(e, ErrNotFound) {
		t.Fatal("cross-user batch read", e)
	}
	if _, e := s.ControlVideoBatch(ctxutil.WithReadOnly(ctx, true), wf, domain.VideoBatchAction{ID: b.ID, Action: "cancel"}); e == nil {
		t.Fatal("read-only mutation")
	}
	f, _ := s.loadDefinition(ctx, wf)
	if e := s.Save(ctx, wf, SaveReq{Name: "重命名", Nodes: f.Workflow.Nodes}); e != nil {
		t.Fatal(e)
	}
	if got := readBatch(t, s, ctx, wf); got.ID != b.ID || len(got.Items) != 100 {
		t.Fatal("save erased queue")
	}
}

func TestVideoBatchPauseCancelRecoveryNeverResubmits(t *testing.T) {
	s, ctx, wf, req := batchFixture(t, 3)
	b := submitBatch(t, s, ctx, wf, req)
	advanceBatch(t, s, ctx, wf)
	first := readBatch(t, s, ctx, wf).Items[0]
	if first.Status != "running" || !strings.HasPrefix(first.RunID, "br_") {
		t.Fatalf("dispatch %+v", first)
	}
	for range 3 {
		advanceBatch(t, s, ctx, wf)
	}
	u, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, u.ID)
	if len(state.Jobs) != 1 || state.Jobs[0].ID != first.RunID {
		t.Fatal("duplicate browser submission")
	}
	restarted := newTestService(t)
	restarted.repo = s.repo
	restarted.browserVideos = s.browserVideos
	restarted.imageDeliveryClosing = true
	t.Cleanup(func() { restarted.imageDeliveryCancel() })
	advanceBatch(t, restarted, ctx, wf)
	if readBatch(t, restarted, ctx, wf).Items[0].RunID != first.RunID {
		t.Fatal("restart changed job")
	}
	if _, e := restarted.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: b.ID, Action: "pause"}); e != nil {
		t.Fatal(e)
	}
	advanceBatch(t, restarted, ctx, wf)
	if _, e := restarted.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: b.ID, Action: "cancel"}); e != nil {
		t.Fatal(e)
	}
	if e := restarted.StopRun(ctx, wf, first.RunID); e != nil {
		t.Fatal(e)
	}
	advanceBatch(t, restarted, ctx, wf)
	got := readBatch(t, restarted, ctx, wf)
	if got.Status != "cancelled" || got.Items[1].Status != "cancelled" || got.Items[2].RunID != "" {
		t.Fatalf("cancel lost: %+v", got)
	}
	state, _ = s.browserVideos.Load(ctx, u.ID)
	if len(state.Jobs) != 1 {
		t.Fatal("cancel dispatched more")
	}
}

func TestVideoBatchChangedInputPausesButLayoutDoesNot(t *testing.T) {
	s, ctx, wf, req := batchFixture(t, 2)
	b := submitBatch(t, s, ctx, wf, req)
	f, _ := s.loadDefinition(ctx, wf)
	original := f.Workflow.Nodes[0].Input
	f.Workflow.Nodes[0].Input = "编辑后的新内容"
	if e := s.storeDefinition(ctx, f); e != nil {
		t.Fatal(e)
	}
	advanceBatch(t, s, ctx, wf)
	if got := readBatch(t, s, ctx, wf); got.Status != "paused" || got.Items[0].RunID != "" {
		t.Fatal("edited input was sent")
	}
	if _, e := s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: b.ID, Action: "resume"}); e == nil {
		t.Fatal("changed request silently approved")
	}
	f, _ = s.loadDefinition(ctx, wf)
	f.Workflow.Nodes[0].Input = original
	f.Workflow.Nodes[0].X = 12345
	f.Workflow.Nodes[0].Title = "重新命名"
	if e := s.storeDefinition(ctx, f); e != nil {
		t.Fatal(e)
	}
	if _, e := s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: b.ID, Action: "resume"}); e != nil {
		t.Fatal(e)
	}
	advanceBatch(t, s, ctx, wf)
	if readBatch(t, s, ctx, wf).Items[0].RunID == "" {
		t.Fatal("layout prevented dispatch")
	}
}

func TestVideoBatchMissingReceiptHeldAndStalePostRejected(t *testing.T) {
	s, ctx, wf, req := batchFixture(t, 2)
	b := submitBatch(t, s, ctx, wf, req)
	f, _ := s.loadDefinition(ctx, wf)
	f.VideoBatch.Batch.Items[0].Status = "dispatching"
	f.VideoBatch.Batch.Items[0].RunID = "br_missing_original"
	if e := s.storeDefinition(ctx, f); e != nil {
		t.Fatal(e)
	}
	advanceBatch(t, s, ctx, wf)
	got := readBatch(t, s, ctx, wf)
	if got.Status != "paused" || got.Items[0].Status != "review" {
		t.Fatalf("missing receipt: %+v", got)
	}
	if _, e := s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: b.ID, Action: "resume"}); e == nil {
		t.Fatal("unknown request repeated")
	}
	if _, e := s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: b.ID, Action: "cancel"}); e != nil {
		t.Fatal(e)
	}
	if _, e := s.StartRun(ctx, wf, req.NodeIDs[0], "single"); e == nil {
		t.Fatal("unresolved node repeated manually")
	}
	req.ID = "batch-fixture-00000002"
	req.NodeIDs = req.NodeIDs[1:]
	if _, e := s.SubmitVideoBatch(ctx, wf, req); e == nil {
		t.Fatal("stale predecessor accepted")
	}
	req.PreviousID = b.ID
	submitBatch(t, s, ctx, wf, req)
}

type batchWriteFailure struct {
	repository.Repository
	repository.DefinitionRepository
	failStatus string
	failed     bool
}

func (r *batchWriteFailure) StoreDefinition(ctx context.Context, f workflowFile) error {
	if !r.failed && f.VideoBatch != nil && f.VideoBatch.Batch.Items[0].Status == r.failStatus {
		r.failed = true
		return errors.New("fixture checkpoint unavailable")
	}
	return r.DefinitionRepository.StoreDefinition(ctx, f)
}
func TestVideoBatchCheckpointFailuresDoNotDuplicate(t *testing.T) {
	for _, phase := range []string{"dispatching", "running"} {
		t.Run(phase, func(t *testing.T) {
			s, ctx, wf, req := batchFixture(t, 2)
			submitBatch(t, s, ctx, wf, req)
			wrapper := &batchWriteFailure{Repository: s.repo, DefinitionRepository: s.repo.(repository.DefinitionRepository), failStatus: phase}
			s.repo = wrapper
			if _, e := s.advanceVideoBatch(ctx, wf); e == nil {
				t.Fatal("expected checkpoint error")
			}
			u, _ := workflowUser(ctx)
			state, _ := s.browserVideos.Load(ctx, u.ID)
			if phase == "dispatching" && len(state.Jobs) != 0 {
				t.Fatal("dispatched before checkpoint")
			}
			advanceBatch(t, s, ctx, wf)
			advanceBatch(t, s, ctx, wf)
			state, _ = s.browserVideos.Load(ctx, u.ID)
			if len(state.Jobs) != 1 {
				t.Fatalf("jobs=%d", len(state.Jobs))
			}
			got := readBatch(t, s, ctx, wf)
			if got.Items[0].RunID != state.Jobs[0].ID || got.Items[0].Status != "running" {
				t.Fatalf("lost original run: %+v", got)
			}
		})
	}
}

func TestVideoBatchFailureCannotReplayFailedItem(t *testing.T) {
	s, ctx, wf, req := batchFixture(t, 2)
	b := submitBatch(t, s, ctx, wf, req)
	f, _ := s.loadDefinition(ctx, wf)
	f.VideoBatch.Batch.Items[0].Status = "running"
	f.VideoBatch.Batch.Items[0].RunID = "rn_fixture"
	if e := s.storeDefinition(ctx, f); e != nil {
		t.Fatal(e)
	}
	run := RunDTO{ID: "rn_fixture", Status: "failed", States: map[string]NodeRunDTO{req.NodeIDs[0]: {Status: "failed", Error: "fixture ambiguous"}}}
	if _, e := s.observeVideoBatch(ctx, wf, b.ID, 0, run.ID, run, nil); e != nil {
		t.Fatal(e)
	}
	if readBatch(t, s, ctx, wf).Status != "paused" {
		t.Fatal("unexpected failure did not pause")
	}
	if _, e := s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: b.ID, Action: "resume"}); e != nil {
		t.Fatal(e)
	}
	advanceBatch(t, s, ctx, wf)
	got := readBatch(t, s, ctx, wf)
	if got.Items[0].RunID != run.ID || got.Items[0].Status != "failed" || got.Items[1].RunID == "" {
		t.Fatal("resume replayed failed item", got)
	}
}

func TestVideoBatchStartupWorkerWatchesOriginalBrowserJob(t *testing.T) {
	s, ctx, wf, req := batchFixture(t, 2)
	submitBatch(t, s, ctx, wf, req)
	s.imageDeliveryClosing = false
	s.resumeVideoBatches()
	s.resumeVideoBatches()
	deadline := time.Now().Add(5 * time.Second)
	var b *domain.VideoBatchDTO
	for time.Now().Before(deadline) {
		b = readBatch(t, s, ctx, wf)
		if b.Items[0].Status == "running" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if b.Items[0].Status != "running" {
		t.Fatal("startup failed to dispatch")
	}
	u, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, u.ID)
	if len(state.Jobs) != 1 {
		t.Fatal("duplicate watcher dispatch")
	}
	_, e := s.ControlVideoBatch(ctx, wf, domain.VideoBatchAction{ID: b.ID, Action: "cancel"})
	if e != nil {
		t.Fatal(e)
	}
	if e = s.StopRun(ctx, wf, b.Items[0].RunID); e != nil {
		t.Fatal(e)
	}
	deadline = time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		b = readBatch(t, s, ctx, wf)
		if b.Items[0].Status == "cancelled" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if b.Items[0].Status != "cancelled" || b.Items[1].RunID != "" {
		t.Fatal("cancel did not stop later dispatch")
	}
	s.imageDeliveryCancel()
	s.imageDeliveryWG.Wait()
}

func TestVideoBatchSerial100ResultsSurviveHistoryLimit(t *testing.T) {
	s, ctx, wf, req := batchFixture(t, 100)
	s.videoModels.platforms = []PlatformVideo{{Name: "fixture", Protocol: "autodl-minimax-h3", Base: "https://example.com", Key: "fixture-only", Models: []string{"minimax_h3_lightx2v_no_pic"}}}
	gen := sameNodeVideoGenerator{calls: make(chan videoRequest, 101)}
	s.resolveVideo = func(string) videoGenerator { return gen }
	s.assetSink = &versionAssetSink{}
	f, _ := s.loadDefinition(ctx, wf)
	for i := range f.Workflow.Nodes {
		f.Workflow.Nodes[i].Model = "platform:fixture:minimax_h3_lightx2v_no_pic"
		f.Workflow.Nodes[i].Video = &VideoParamsDTO{Mode: "text", DurationSec: 5, Resolution: "768p", AspectRatio: "16:9"}
	}
	if e := s.storeDefinition(ctx, f); e != nil {
		t.Fatal(e)
	}
	submitBatch(t, s, ctx, wf, req)
	// 100 项逐一保存完整历史；race 插桩在低核 Linux 上约需 50 秒。
	// 留出调度余量，仍检查全部完成、顺序、产物和重复提交保护。
	deadline := time.Now().Add(90 * time.Second)
	for time.Now().Before(deadline) {
		advanceBatch(t, s, ctx, wf)
		if readBatch(t, s, ctx, wf).Status == "done" {
			break
		}
		time.Sleep(time.Millisecond)
	}
	got := readBatch(t, s, ctx, wf)
	if got.Status != "done" || len(gen.calls) != 100 {
		t.Fatalf("batch=%s calls=%d", got.Status, len(gen.calls))
	}
	for i, item := range got.Items {
		if item.Status != "done" {
			t.Fatalf("%d %+v", i, item)
		}
		if call := <-gen.calls; call.Prompt != fmt.Sprintf("测试镜头%d", i+1) {
			t.Fatal("wrong order", i)
		}
	}
	detail, e := s.Get(ctx, wf)
	if e != nil {
		t.Fatal(e)
	}
	for _, node := range detail.Workflow.Nodes {
		if len(node.ResultHistory) != 1 || node.ResultHistory[0].State.OutputAssetID == "" {
			t.Fatalf("missing ordinary node result %s current=%s history=%d", node.ID, node.ResultCurrentID, len(node.ResultHistory))
		}
	}
	// 空 ResultCurrentID 表示自动选最新结果，不是空任务。
	req.ID = "batch-fixture-second-generation"
	req.PreviousID = got.ID
	if _, err := s.SubmitVideoBatch(ctx, wf, req); err == nil {
		t.Fatal("automatic latest results resubmitted without opt-in")
	}
}
