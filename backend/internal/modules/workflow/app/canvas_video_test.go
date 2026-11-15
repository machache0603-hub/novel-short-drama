package app

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
)

func canvasFixture(t *testing.T, runtime string) (*service, context.Context, string, string) {
	t.Helper()
	s := newTestService(t)
	s.canvasVideos = repository.NewCanvasVideoStore(t.TempDir(), nil)
	t.Cleanup(func() {
		s.imageDeliveryLifecycle.Lock()
		s.imageDeliveryClosing = true
		s.imageDeliveryCancel()
		s.imageDeliveryLifecycle.Unlock()
		s.imageDeliveryWG.Wait()
	})
	ctx := testWorkflowContext()
	p, err := s.CanvasVideoPairing(ctx)
	if err != nil {
		t.Fatal(err)
	}
	paired, err := s.PairCanvasVideo(context.Background(), p.Code, "协议测试", runtime, "0.1.0")
	if err != nil {
		t.Fatal(err)
	}
	return s, ctx, paired["token"], paired["deviceId"]
}
func canvasWorkflow(t *testing.T, s *service, ctx context.Context, device string) (string, string) {
	t.Helper()
	detail, err := s.Create(ctx, "画布协议测试")
	if err != nil {
		t.Fatal(err)
	}
	node := NodeDTO{ID: "video", Title: "协议镜头", Role: roleVideo, Model: "canvas-protocol:" + device + ":seedance-2.0-fast", Input: "第一行\n第二行", Video: &VideoParamsDTO{Mode: "text", DurationSec: 5, AspectRatio: "16:9"}}
	if err = s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "画布协议测试", Nodes: []NodeDTO{node}}); err != nil {
		t.Fatal(err)
	}
	run, err := s.StartRun(ctx, detail.Workflow.ID, "video", "single")
	if err != nil {
		t.Fatal(err)
	}
	return detail.Workflow.ID, run
}
func canvasSubmit(t *testing.T, s *service, ctx context.Context, token, id string) *domain.CanvasVideoCheckpoint {
	t.Helper()
	j, err := s.ClaimCanvasVideo(ctx, token)
	if err != nil || j == nil || j.ID != id {
		t.Fatal(j, err)
	}
	cp := &domain.CanvasVideoCheckpoint{SchemaVersion: 1, JobID: id, Attempt: 1, Phase: "submitting", Stage: "exec_intent", Submission: "intent", ConversationID: "conversation1", WorkspaceID: "workspace1", WorkspaceVersion: "2", IDGenSession: "AbC0123456", ItemID: "node1", RequestID: "canvas-video:node1:request1", DeadlineAt: time.Now().Add(20 * time.Minute).UnixMilli()}
	if err = s.UpdateCanvasVideo(domain.WithCanvasAttempt(ctx, 1), token, id, domain.CanvasVideoEvent{Phase: "submitting", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	permit, err := s.PermitCanvasVideo(domain.WithCanvasAttempt(ctx, 1), token, id, "exec_intent")
	if err != nil || !permit["allowed"] {
		t.Fatal(permit, err)
	}
	return cp
}
func canvasAccepted(t *testing.T, s *service, ctx context.Context, token, id string) *domain.CanvasVideoCheckpoint {
	t.Helper()
	cp := canvasSubmit(t, s, ctx, token, id)
	cp.Phase = "accepted"
	cp.Stage = "accepted"
	cp.Submission = "accepted"
	cp.TaskIDs = domain.CanvasVideoTaskIDs{CanvasID: "task1", CanvasSubID: "sub1"}
	if err := s.UpdateCanvasVideo(domain.WithCanvasAttempt(ctx, 1), token, id, domain.CanvasVideoEvent{Phase: "accepted", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	return cp
}
func TestCanvasVideoPairingAndTokenIsolation(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "electron")
	devices, err := s.CanvasVideoDevices(ctx)
	if err != nil || len(devices) != 1 || devices[0].TokenHash != "" || devices[0].Runtime != "electron" {
		t.Fatal(devices, err)
	}
	if _, err = s.ClaimCanvasVideo(ctx, strings.Replace(token, "cv.", "bv.", 1)); err == nil {
		t.Fatal("browser token namespace accepted")
	}
	other := ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: 987})
	if devices, err = s.CanvasVideoDevices(other); err != nil || len(devices) != 0 {
		t.Fatal(devices, err)
	}
	p, err := s.CanvasVideoPairing(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.PairCanvasVideo(ctx, p.Code, "chrome", "chrome", "0.1.0"); err != nil {
		t.Fatal(err)
	}
	if _, err = s.PairCanvasVideo(ctx, p.Code, "replay", "chrome", "0.1.0"); err == nil {
		t.Fatal("pair replay")
	}
	if err = s.RevokeCanvasVideo(ctx, device); err != nil {
		t.Fatal(err)
	}
	if _, err = s.ClaimCanvasVideo(ctx, token); err == nil {
		t.Fatal("revoked token accepted")
	}
	if _, err = s.CanvasVideoPairing(ctxutil.WithReadOnly(ctx, true)); err == nil {
		t.Fatal("read-only pairing")
	}
}
func TestCanvasVideoBothRuntimesPublishIdempotently(t *testing.T) {
	for _, runtime := range []string{"electron", "chrome"} {
		t.Run(runtime, func(t *testing.T) {
			s, ctx, token, device := canvasFixture(t, runtime)
			assets := &externalTestAssets{files: map[string]AssetFile{}}
			s.assetSink = assets
			billing := &externalTestBilling{}
			s.billing = billing
			wf, id := canvasWorkflow(t, s, ctx, device)
			cp := canvasAccepted(t, s, ctx, token, id)
			cp.Phase = "downloading"
			cp.Stage = "received"
			worker := domain.WithCanvasAttempt(ctx, 1)
			if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "downloading", Checkpoint: cp}); err != nil {
				t.Fatal(err)
			}
			data := []byte("\x00\x00\x00\x18ftypisom\x00\x00\x00\x00isom")
			if err := s.CompleteCanvasVideo(worker, token, id, data); err != nil {
				t.Fatal(err)
			}
			if err := s.CompleteCanvasVideo(worker, token, id, data); err != nil {
				t.Fatal(err)
			}
			if len(assets.saved) != 1 || billing.begins != 0 {
				t.Fatal(assets.saved, billing)
			}
			detail, err := s.Get(ctx, wf)
			if err != nil || detail.LastRun == nil || detail.LastRun.Status != "done" || len(detail.Workflow.Nodes[0].ResultHistory) != 1 {
				t.Fatal(detail, err)
			}
			out, err := s.RunOutputs(ctx, wf, id, []string{"video"})
			if err != nil || out["video"].OutputAssetID == "" || out["video"].VideoSnapshot.Params.DurationSec != 5 {
				t.Fatal(out, err)
			}
			update, err := s.RunUpdates(ctx, wf, id, 0)
			if err != nil || update.Status != "done" {
				t.Fatal(update, err)
			}
		})
	}
}
func TestCanvasVideoUnknownSubmissionRequiresExplicitResume(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "electron")
	wf, id := canvasWorkflow(t, s, ctx, device)
	cp := canvasSubmit(t, s, ctx, token, id)
	cp.Phase = "review"
	cp.Submission = "unknown"
	worker := domain.WithCanvasAttempt(ctx, 1)
	event := domain.CanvasVideoEvent{Phase: "review", Reason: "submission_unknown", Checkpoint: cp}
	if err := s.UpdateCanvasVideo(worker, token, id, event); err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateCanvasVideo(worker, token, id, event); err != nil {
		t.Fatal("repeat review", err)
	}
	if job, err := s.ClaimCanvasVideo(ctx, token); err != nil || job != nil {
		t.Fatal(job, err)
	}
	restarted := newTestService(t)
	restarted.canvasVideos = s.canvasVideos
	restarted.repo = s.repo
	if job, err := restarted.ClaimCanvasVideo(ctx, token); err != nil || job != nil {
		t.Fatal("restart resumed review", job, err)
	}
	run, err := restarted.RunStatus(ctx, wf, id)
	if err != nil || run.Status != "running" || run.States["video"].VideoProgress.Phase != "canvas_review" {
		t.Fatal(run, err)
	}
	if err = s.ResumeCanvasVideo(ctx, id); err != nil {
		t.Fatal(err)
	}
	job, err := s.ClaimCanvasVideo(ctx, token)
	if err != nil || job == nil || job.Attempt != 1 || job.Checkpoint.RequestID != cp.RequestID {
		t.Fatal(job, err)
	}
	copy := *cp
	copy.Phase = "submitting"
	copy.Submission = "intent"
	if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "submitting", Checkpoint: &copy}); err == nil {
		t.Fatal("unknown submit replay accepted")
	}
}
func TestCanvasVideoRejectedSubmissionIsNotUnknown(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "chrome")
	wf, id := canvasWorkflow(t, s, ctx, device)
	cp := canvasSubmit(t, s, ctx, token, id)
	worker := domain.WithCanvasAttempt(ctx, 1)
	cp.Phase = "failed"
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "failed", Reason: "generation_failed", Checkpoint: cp}); err == nil {
		t.Fatal("intent treated as failure")
	}
	cp.Submission = "rejected"
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "failed", Reason: "generation_failed", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	run, err := s.RunStatus(ctx, wf, id)
	if err != nil || run.Status != "failed" {
		t.Fatal(run, err)
	}
}
func TestCanvasVideoCheckpointIdentityAndStageAreMonotonic(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "electron")
	_, id := canvasWorkflow(t, s, ctx, device)
	cp := canvasSubmit(t, s, ctx, token, id)
	worker := domain.WithCanvasAttempt(ctx, 1)
	for _, mutate := range []func(*domain.CanvasVideoCheckpoint){func(c *domain.CanvasVideoCheckpoint) { c.WorkspaceID = "other" }, func(c *domain.CanvasVideoCheckpoint) { c.RequestID = "other" }, func(c *domain.CanvasVideoCheckpoint) { c.Stage = "new" }, func(c *domain.CanvasVideoCheckpoint) { c.DeadlineAt++ }, func(c *domain.CanvasVideoCheckpoint) { c.Attempt++ }} {
		copy := *cp
		mutate(&copy)
		if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "submitting", Checkpoint: &copy}); err == nil {
			t.Fatal("checkpoint replacement accepted", copy)
		}
	}
}
func TestCanvasVideoOwnerDeviceAndAttemptArePinned(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "electron")
	wf, id := canvasWorkflow(t, s, ctx, device)
	other := ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: 987})
	if _, err := s.RunStatus(other, wf, id); err == nil {
		t.Fatal("cross owner read")
	}
	p, _ := s.CanvasVideoPairing(ctx)
	second, err := s.PairCanvasVideo(ctx, p.Code, "second", "chrome", "0.1.0")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.CanvasVideoJob(ctx, second["token"], id); err == nil {
		t.Fatal("cross device read")
	}
	for _, attempt := range []uint64{0, 2} {
		if err = s.UpdateCanvasVideo(domain.WithCanvasAttempt(ctx, attempt), token, id, domain.CanvasVideoEvent{Phase: "preparing"}); err == nil {
			t.Fatal("wrong attempt accepted")
		}
	}
}
func TestCanvasVideoDeletedNodeStopsOnlyWithExplicitDeletion(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "chrome")
	wf, id := canvasWorkflow(t, s, ctx, device)
	canvasAccepted(t, s, ctx, token, id)
	if err := s.Save(ctx, wf, SaveReq{Name: "stale", Nodes: []NodeDTO{}}); err != nil {
		t.Fatal(err)
	}
	run, err := s.RunStatus(ctx, wf, id)
	if err != nil || run.Status != "running" {
		t.Fatal("stale save stopped task", run, err)
	}
	if err = s.Save(ctx, wf, SaveReq{Name: "delete", Nodes: []NodeDTO{}, DeletedNodeIDs: []string{"video"}}); err != nil {
		t.Fatal(err)
	}
	run, err = s.RunStatus(ctx, wf, id)
	if err != nil || run.Status != "stopped" {
		t.Fatal(run, err)
	}
	if err = s.UpdateCanvasVideo(domain.WithCanvasAttempt(ctx, 1), token, id, domain.CanvasVideoEvent{Phase: "generating"}); err == nil {
		t.Fatal("late callback revived stopped task")
	}
}
func TestCanvasVideoBlocksTrashBatchAndOtherRuns(t *testing.T) {
	s, ctx, _, device := canvasFixture(t, "electron")
	wf, id := canvasWorkflow(t, s, ctx, device)
	if err := s.TrashWorkflow(ctx, wf); err == nil {
		t.Fatal("unfinished task trashed")
	}
	if _, err := s.StartRun(ctx, wf, "video", "single"); err == nil {
		t.Fatal("duplicate active run")
	}
	f, err := s.loadDefinition(ctx, wf)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err = s.validateBatchNode(ctx, f, "video", map[string]VideoModelDTO{}); err == nil {
		t.Fatal("new protocol batch enabled")
	}
	if err = s.StopRun(ctx, wf, id); err != nil {
		t.Fatal(err)
	}
	if err = s.TrashWorkflow(ctx, wf); err != nil {
		t.Fatal(err)
	}
}

type canvasFailWriter struct{ calls int }

func (w *canvasFailWriter) SaveAsset(context.Context, string, string, []byte) (string, string, error) {
	w.calls++
	return "", "", errors.New("lost save reply")
}
func TestCanvasVideoUnknownAssetWriteIsNeverRepeated(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "electron")
	writer := &canvasFailWriter{}
	s.assetSink = writer
	_, id := canvasWorkflow(t, s, ctx, device)
	cp := canvasAccepted(t, s, ctx, token, id)
	cp.Phase = "downloading"
	cp.Stage = "received"
	worker := domain.WithCanvasAttempt(ctx, 1)
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "downloading", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	data := []byte("\x00\x00\x00\x18ftypisom\x00\x00\x00\x00isom")
	if err := s.CompleteCanvasVideo(worker, token, id, data); err == nil {
		t.Fatal("lost asset response accepted")
	}
	if err := s.CompleteCanvasVideo(worker, token, id, data); err == nil {
		t.Fatal("unknown save repeated")
	}
	if writer.calls != 1 {
		t.Fatal(writer.calls)
	}
	if err := s.ResumeCanvasVideo(ctx, id); err == nil {
		t.Fatal("unknown write bypassed by resume")
	}
}

func TestCanvasVideoFullCheckpointSequenceAndWebM(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "chrome")
	assets := &externalTestAssets{files: map[string]AssetFile{}}
	s.assetSink = assets
	wf, id := canvasWorkflow(t, s, ctx, device)
	if _, err := s.ClaimCanvasVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	worker := domain.WithCanvasAttempt(ctx, 1)
	cp := &domain.CanvasVideoCheckpoint{SchemaVersion: 1, JobID: id, Attempt: 1, Phase: "preparing", Stage: "new", Submission: "none", DeadlineAt: time.Now().Add(20 * time.Minute).UnixMilli()}
	save := func(phase, stage string) {
		t.Helper()
		cp.Phase, cp.Stage = phase, stage
		if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: phase, Checkpoint: cp}); err != nil {
			t.Fatalf("%s/%s: %v", phase, stage, err)
		}
		if stage == "create_intent" || stage == "node_intent" || stage == "exec_intent" {
			permit, err := s.PermitCanvasVideo(worker, token, id, stage)
			if err != nil || !permit["allowed"] {
				t.Fatal(permit, err)
			}
		}
	}
	save("preparing", "new")
	save("preparing", "create_intent")
	cp.ConversationID = "conversation"
	cp.WorkspaceID = "workspace"
	cp.WorkspaceVersion = "1"
	save("preparing", "workspace_ready")
	cp.IDGenSession = "0123456789"
	cp.WorkspaceVersion = "2"
	cp.ItemID = "originalNode"
	save("preparing", "node_intent")
	save("preparing", "node_ready")
	cp.RequestID = "request"
	cp.Submission = "intent"
	save("submitting", "exec_intent")
	cp.Submission = "accepted"
	cp.TaskIDs = domain.CanvasVideoTaskIDs{CanvasID: "remote", CanvasSubID: "sub"}
	save("accepted", "accepted")
	cp.WorkspaceVersion = "3"
	save("generating", "accepted")
	save("downloading", "received")
	if err := s.CompleteCanvasVideo(worker, token, id, []byte("\x1a\x45\xdf\xa3webm-media-bytes")); err != nil {
		t.Fatal(err)
	}
	run, err := s.RunStatus(ctx, wf, id)
	if err != nil || run.States["video"].OutputMime != "video/webm" || !strings.HasSuffix(run.States["video"].Output, ".webm") {
		t.Fatal(run, err)
	}
	u, _ := workflowUser(ctx)
	state, _ := s.canvasVideos.Load(ctx, u.ID)
	state.Jobs[0].Published = false
	if err = s.canvasVideos.Save(ctx, u.ID, state); err != nil {
		t.Fatal(err)
	}
	if job, err := s.ClaimCanvasVideo(ctx, token); err != nil || job != nil {
		t.Fatal(job, err)
	}
	detail, err := s.Get(ctx, wf)
	if err != nil || len(detail.Workflow.Nodes[0].ResultHistory) != 1 || len(assets.saved) != 1 {
		t.Fatal(detail, assets.saved, err)
	}
}

type canvasBlockingWriter struct{ entered, release chan struct{} }

func (w *canvasBlockingWriter) SaveAsset(_ context.Context, _, name string, _ []byte) (string, string, error) {
	close(w.entered)
	<-w.release
	return "saved", name, nil
}
func TestCanvasVideoAssetNetworkDoesNotHoldRegistryMutex(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "electron")
	writer := &canvasBlockingWriter{entered: make(chan struct{}), release: make(chan struct{})}
	s.assetSink = writer
	_, id := canvasWorkflow(t, s, ctx, device)
	cp := canvasAccepted(t, s, ctx, token, id)
	cp.Phase = "downloading"
	cp.Stage = "received"
	worker := domain.WithCanvasAttempt(ctx, 1)
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "downloading", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	saved := make(chan error, 1)
	go func() {
		saved <- s.CompleteCanvasVideo(worker, token, id, []byte("\x00\x00\x00\x18ftypisom\x00\x00\x00\x00isom"))
	}()
	<-writer.entered
	checked := make(chan error, 1)
	go func() { _, err := s.CanvasVideoDevices(ctx); checked <- err }()
	select {
	case err := <-checked:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		close(writer.release)
		t.Fatal("registry blocked behind asset network")
	}
	close(writer.release)
	if err := <-saved; err != nil {
		t.Fatal(err)
	}
}

func TestCanvasVideoWritePermitConsumedOnceAcrossConcurrentClaimsAndRestart(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "electron")
	_, id := canvasWorkflow(t, s, ctx, device)
	worker := domain.WithCanvasAttempt(ctx, 1)
	if _, err := s.ClaimCanvasVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PermitCanvasVideo(worker, token, id, "create_intent"); err == nil {
		t.Fatal("permit without saved intent")
	}
	cp := &domain.CanvasVideoCheckpoint{SchemaVersion: 1, JobID: id, Attempt: 1, Phase: "preparing", Stage: "create_intent", Submission: "none", DeadlineAt: time.Now().Add(20 * time.Minute).UnixMilli()}
	event := domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: cp}
	if err := s.UpdateCanvasVideo(worker, token, id, event); err != nil {
		t.Fatal(err)
	}
	var group sync.WaitGroup
	replies := make(chan bool, 16)
	failures := make(chan error, 16)
	for range 16 {
		group.Add(1)
		go func() {
			defer group.Done()
			if err := s.UpdateCanvasVideo(worker, token, id, event); err != nil {
				failures <- err
				return
			}
			permit, err := s.PermitCanvasVideo(worker, token, id, "create_intent")
			if err != nil {
				failures <- err
				return
			}
			replies <- permit["allowed"]
		}()
	}
	group.Wait()
	close(replies)
	close(failures)
	for err := range failures {
		t.Fatal(err)
	}
	granted := 0
	for allowed := range replies {
		if allowed {
			granted++
		}
	}
	if granted != 1 {
		t.Fatalf("granted %d writes", granted)
	}
	restarted := newTestService(t)
	restarted.repo = s.repo
	restarted.canvasVideos = s.canvasVideos
	permit, err := restarted.PermitCanvasVideo(worker, token, id, "create_intent")
	if err != nil || permit["allowed"] {
		t.Fatal("restart replay", permit, err)
	}
	if _, err = restarted.PermitCanvasVideo(domain.WithCanvasAttempt(ctx, 2), token, id, "create_intent"); err == nil {
		t.Fatal("wrong attempt permit")
	}
	cp.Phase = "review"
	if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "review", Reason: "create_unknown", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.PermitCanvasVideo(worker, token, id, "create_intent"); err == nil {
		t.Fatal("paused permit")
	}
}
