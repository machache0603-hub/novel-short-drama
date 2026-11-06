package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
	"context"
	"strings"
	"testing"
	"time"
)

func browserFixture(t *testing.T) (*service, context.Context, string, string) {
	t.Helper()
	s := newTestService(t)
	s.browserVideos = repository.NewBrowserVideoStore(t.TempDir(), nil)
	ctx := testWorkflowContext()
	p, err := s.BrowserPairing(ctx)
	if err != nil {
		t.Fatal(err)
	}
	paired, err := s.BrowserPair(context.Background(), p.Code, "测试浏览器")
	if err != nil {
		t.Fatal(err)
	}
	return s, ctx, paired["token"], paired["deviceId"]
}
func browserWorkflow(t *testing.T, s *service, ctx context.Context, device string) (string, string) {
	t.Helper()
	detail, err := s.Create(ctx, "个人视频")
	if err != nil {
		t.Fatal(err)
	}
	n := NodeDTO{ID: "video", Title: "镜头 37", Role: roleVideo, Model: "browser:" + device + ":seedance-2.0-fast", Input: "第一行\n第二行 & 特殊字符", Video: &VideoParamsDTO{Mode: "omni", DurationSec: 15, Resolution: "720p", AspectRatio: "16:9"}}
	if err = s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "个人视频", Nodes: []NodeDTO{n}}); err != nil {
		t.Fatal(err)
	}
	id, err := s.StartRun(ctx, detail.Workflow.ID, "video", "single")
	if err != nil {
		t.Fatal(err)
	}
	return detail.Workflow.ID, id
}

func TestBrowserPairingIsolationAndExpiry(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	devices, err := s.BrowserDevices(ctx)
	if err != nil || len(devices) != 1 || devices[0].TokenHash != "" {
		t.Fatal(devices, err)
	}
	if _, err = s.ClaimBrowserVideo(ctx, token+"x"); err == nil {
		t.Fatal("forged token accepted")
	}
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 987})
	if ds, err := s.BrowserDevices(other); err != nil || len(ds) != 0 {
		t.Fatal(ds, err)
	}
	p, err := s.BrowserPairing(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.BrowserPair(ctx, p.Code, "second"); err != nil {
		t.Fatal(err)
	}
	if _, err = s.BrowserPair(ctx, p.Code, "replay"); err == nil {
		t.Fatal("pairing replay accepted")
	}
	p, err = s.BrowserPairing(ctx)
	if err != nil {
		t.Fatal(err)
	}
	u, _ := workflowUser(ctx)
	st, _ := s.browserVideos.Load(ctx, u.ID)
	st.PairExpires = time.Now().Add(-time.Second)
	if err = s.browserVideos.Save(ctx, u.ID, st); err != nil {
		t.Fatal(err)
	}
	if _, err = s.BrowserPair(ctx, p.Code, "expired"); err == nil {
		t.Fatal("expired pairing accepted")
	}
	if err = s.RevokeBrowser(ctx, device); err != nil {
		t.Fatal(err)
	}
	if _, err = s.ClaimBrowserVideo(ctx, token); err == nil {
		t.Fatal("revoked token accepted")
	}
	if _, err = s.BrowserPairing(ctxutil.WithReadOnly(ctx, true)); err == nil {
		t.Fatal("read-only pairing allowed")
	}
}

func TestBrowserDurableQueueNoResubmitAndScope(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	wf, id := browserWorkflow(t, s, ctx, device)
	wf2, id2 := browserWorkflow(t, s, ctx, device)
	run, err := s.RunStatus(ctx, wf2, id2)
	if err != nil || run.States["video"].Queue.Position != 2 || run.States["video"].Queue.Total != 2 {
		t.Fatal(run, err)
	}
	j, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil || j.ID != id || !strings.Contains(j.Prompt, "第一行\n第二行 & 特殊字符") {
		t.Fatal(j, err)
	}
	if err = s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "submitting"}); err != nil {
		t.Fatal(err)
	}
	if err = s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "attention", ErrorCode: "login"}); err != nil {
		t.Fatal(err)
	}
	if err = s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "preparing"}); err == nil {
		t.Fatal("submission intent was cleared")
	}
	// A new process/service, with no in-memory run map, must expose the exact job.
	restarted := newTestService(t)
	restarted.browserVideos = s.browserVideos
	restarted.repo = s.repo
	j, err = restarted.ClaimBrowserVideo(ctx, token)
	if err != nil || j.ID != id || !j.SubmissionStarted {
		t.Fatal(j, err)
	}
	detail, err := restarted.Get(ctx, wf)
	if err != nil || detail.LastRun == nil || detail.LastRun.ID != id {
		t.Fatal(detail, err)
	}
	if _, err = s.RunStatus(ctx, wf2, id); err == nil {
		t.Fatal("cross-workflow read")
	}
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 987})
	if _, err = s.RunStatus(other, wf, id); err == nil {
		t.Fatal("cross-user read")
	}
	if _, _, _, err = s.BrowserReference(ctx, token, id, "unrelated"); err == nil {
		t.Fatal("arbitrary asset read")
	}
	if err = s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "accepted", SessionURL: "https://evil.example/chat/123"}); err == nil {
		t.Fatal("untrusted session accepted")
	}
	if err = s.RevokeBrowser(ctx, device); err == nil {
		t.Fatal("active device revoked")
	}
	if err = s.StopRun(ctx, wf, id); err != nil {
		t.Fatal(err)
	}
	j, err = s.ClaimBrowserVideo(ctx, token)
	if err != nil || j.ID != id2 {
		t.Fatal(j, err)
	}
}

func TestBrowserAttentionStopReleasesWorkflowForExplicitRetry(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	wf, id := browserWorkflow(t, s, ctx, device)
	if _, err := s.ClaimBrowserVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "attention", ErrorCode: "page_changed"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.StartRun(ctx, wf, "video", "single"); err == nil {
		t.Fatal("paused job silently submitted twice")
	}
	if err := s.StopRun(ctx, wf, id); err != nil {
		t.Fatal(err)
	}
	if err := s.StopRun(ctx, wf, id); err != nil {
		t.Fatal("stop must be idempotent", err)
	}
	run, err := s.RunStatus(ctx, wf, id)
	if err != nil || run.Status != "stopped" || run.States["video"].VideoProgress != nil {
		t.Fatal(run, err)
	}
	if err := s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "preparing"}); err == nil {
		t.Fatal("late worker event revived the stopped job")
	}
	next, err := s.StartRun(ctx, wf, "video", "single")
	if err != nil || next == id {
		t.Fatal(next, err)
	}
	job, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil || job.ID != next || job.SubmissionStarted || !strings.Contains(job.Prompt, "第一行\n第二行 & 特殊字符") {
		t.Fatal(job, err)
	}
}

func TestBrowserReturnIsIdempotentAndPreservesHistory(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	assets := &externalTestAssets{files: map[string]AssetFile{}}
	s.assetSink = assets
	wf, id := browserWorkflow(t, s, ctx, device)
	if _, err := s.ClaimBrowserVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	for _, e := range []domain.BrowserVideoEvent{{Phase: "submitting"}, {Phase: "accepted", SessionURL: "https://www.doubao.com/chat/12345"}, {Phase: "generating"}, {Phase: "downloading"}} {
		if err := s.UpdateBrowserVideo(ctx, token, id, e); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.CompleteBrowserVideo(ctx, token, id, []byte("<html>error</html>")); err == nil {
		t.Fatal("HTML accepted")
	}
	data := []byte("\x00\x00\x00\x18ftypisom\x00\x00\x00\x00isom")
	if err := s.CompleteBrowserVideo(ctx, token, id, data); err != nil {
		t.Fatal(err)
	}
	if err := s.CompleteBrowserVideo(ctx, token, id, data); err != nil {
		t.Fatal(err)
	}
	if len(assets.saved) != 1 || !strings.Contains(assets.saved[0], "镜头 37") {
		t.Fatal(assets.saved)
	}
	detail, err := s.Get(ctx, wf)
	if err != nil || len(detail.Workflow.Nodes[0].ResultHistory) != 1 || detail.LastRun.Status != "done" {
		t.Fatal(detail, err)
	}
	out, err := s.RunOutputs(ctx, wf, id, []string{"video"})
	if err != nil || out["video"].OutputAssetID == "" || out["video"].VideoSnapshot.Params.DurationSec != 15 {
		t.Fatal(out, err)
	}
	// Simulate a crash after asset/result journal persistence but before publish.
	u, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, u.ID)
	state.Jobs[0].Published = false
	if err = s.browserVideos.Save(ctx, u.ID, state); err != nil {
		t.Fatal(err)
	}
	if _, err = s.ClaimBrowserVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	again, err := s.Get(ctx, wf)
	if err != nil || len(again.Workflow.Nodes[0].ResultHistory) != 1 || len(assets.saved) != 1 {
		t.Fatal(again, assets.saved, err)
	}
}
