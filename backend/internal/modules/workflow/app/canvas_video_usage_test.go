package app

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
)

func canvasUsageRead(t *testing.T, s *service, ctx context.Context, id string) domain.UsageRecord {
	t.Helper()
	waitCanvasUsage(t, s)
	u, _ := workflowUser(ctx)
	r, err := s.usage.Get(ctx, canvasUsageID(u.ID, id))
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func waitCanvasUsage(t *testing.T, s *service) {
	t.Helper()
	done := make(chan struct{})
	go func() { s.imageDeliveryWG.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(8 * time.Second):
		t.Fatal("用量补写未完成")
	}
}

func TestCanvasUsageBothRuntimesLifecycleAndProgressDedup(t *testing.T) {
	for _, runtime := range []string{"electron", "chrome"} {
		t.Run(runtime, func(t *testing.T) {
			s, ctx, token, device := canvasFixture(t, runtime)
			enableUsage(t, s)
			_, id := canvasWorkflow(t, s, ctx, device)
			queued := canvasUsageRead(t, s, ctx, id)
			if queued.Status != "queued" || len(queued.Events) != 1 || queued.Historical || queued.Canvas.LogVersion != 1 || queued.StartedAt != "" {
				t.Fatal(queued)
			}
			cp := canvasAccepted(t, s, ctx, token, id)
			// Preserve coverage of records accepted before estimated progress existed.
			legacy, err := s.canvasVideos.Load(ctx, 1)
			if err != nil {
				t.Fatal(err)
			}
			legacy.Jobs[0].GenerationStartedAt = nil
			if err := s.canvasVideos.Save(ctx, 1, legacy); err != nil {
				t.Fatal(err)
			}
			r := canvasUsageRead(t, s, ctx, id)
			if r.StartedAt == "" || r.Canvas.Runtime != runtime || r.Canvas.ConnectionID != device || r.Canvas.TaskIDs != cp.TaskIDs || r.Canvas.Submission != "accepted" || r.Usage != nil || r.WalletTracked {
				t.Fatal(r)
			}
			worker := domain.WithCanvasAttempt(ctx, 1)
			cp.Phase = "generating"
			if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "generating", Checkpoint: cp}); err != nil {
				t.Fatal(err)
			}
			for _, percent := range []float64{0, 1, 9.9, 10, 37.5, 38, 100} {
				if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "generating", Checkpoint: cp, GenerationPercent: &percent}); err != nil {
					t.Fatal(err)
				}
			}
			r = canvasUsageRead(t, s, ctx, id)
			progressEvents := 0
			for _, e := range r.Events {
				if strings.Contains(e.Message, "原页面生成进度") {
					progressEvents++
				}
			}
			if r.Status != "running" || r.Progress.Percent == nil || *r.Progress.Percent != 100 || progressEvents != 4 {
				t.Fatal(r, progressEvents)
			}
			for range 3 {
				if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "generating", Checkpoint: cp}); err != nil {
					t.Fatal(err)
				}
				if _, err := s.ClaimCanvasVideo(ctx, token); err != nil {
					t.Fatal(err)
				}
			}
			if again := canvasUsageRead(t, s, ctx, id); !reflect.DeepEqual(r, again) {
				t.Fatal("重复轮询或心跳改写日志", r, again)
			}
			cp.Phase = "downloading"
			if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "downloading", Checkpoint: cp}); err != nil {
				t.Fatal(err)
			}
			s.assetSink = &externalTestAssets{files: map[string]AssetFile{}}
			data := []byte("\x00\x00\x00\x18ftypisom\x00\x00\x00\x00isom")
			if err := s.CompleteCanvasVideo(worker, token, id, data); err != nil {
				t.Fatal(err)
			}
			r = canvasUsageRead(t, s, ctx, id)
			if r.Status != "succeeded" || r.FinishedAt == "" || r.Progress.Percent == nil || *r.Progress.Percent != 100 || !strings.Contains(r.Events[len(r.Events)-1].Message, "视频已保存") || r.DurationMs != canvasUsageDuration(r.CreatedAt, r.FinishedAt) {
				t.Fatal(r)
			}
			if err := s.CompleteCanvasVideo(worker, token, id, data); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(r, canvasUsageRead(t, s, ctx, id)) {
				t.Fatal("重复回传改写终态审计")
			}
		})
	}
}

func TestCanvasUsageFirstFailureAndLateReceiptProtection(t *testing.T) {
	for _, runtime := range []string{"electron", "chrome"} {
		t.Run(runtime, func(t *testing.T) {
			s, ctx, token, device := canvasFixture(t, runtime)
			enableUsage(t, s)
			_, id := canvasWorkflow(t, s, ctx, device)
			cp := canvasAccepted(t, s, ctx, token, id)
			cp.Phase = "failed"
			d := &domain.CanvasVideoDiagnostic{Stage: "generation_poll", HTTPStatus: canvasDiagnosticHTTP(200), BusinessCode: canvasDiagnosticCode(0), AssetStatus: canvasDiagnosticHTTP(3), TaskCode: canvasDiagnosticCode(2)}
			event := domain.CanvasVideoEvent{Phase: "failed", Reason: "generation_failed", Checkpoint: cp, Diagnostic: d}
			worker := domain.WithCanvasAttempt(ctx, 1)
			if err := s.UpdateCanvasVideo(worker, token, id, event); err != nil {
				t.Fatal(err)
			}
			r := canvasUsageRead(t, s, ctx, id)
			last := r.Events[len(r.Events)-1]
			if r.Status != "failed" || r.InternalReason != "generation_failed" || !reflect.DeepEqual(r.Canvas.Diagnostic, d) || last.Level != "error" || !strings.Contains(last.Message, "查询生成结果") || !strings.Contains(last.Message, "任务码：2") || !strings.Contains(last.Message, "业务码：0") {
				t.Fatal(r)
			}
			if err := s.UpdateCanvasVideo(worker, token, id, event); err != nil {
				t.Fatal(err)
			}
			event.Diagnostic = &domain.CanvasVideoDiagnostic{Stage: "generation_poll", TaskCode: canvasDiagnosticCode(999)}
			if err := s.UpdateCanvasVideo(worker, token, id, event); err == nil {
				t.Fatal("迟到错误码改写终态")
			}
			if !reflect.DeepEqual(r, canvasUsageRead(t, s, ctx, id)) {
				t.Fatal("重复或迟到回执改变日志")
			}
		})
	}
}

func TestCanvasUsageBatchFailureKeepsOtherJobEvents(t *testing.T) {
	s, owner, token, _, _, req := canvasBatchFixture(t, 4)
	first := canvasNext(t, s, token, &req)
	if first == nil {
		t.Fatal("首项未领取")
	}
	second := canvasNext(t, s, token, &req, first.ID)
	if first == nil || second == nil || first.ID == second.ID {
		t.Fatal(first, second)
	}
	u, _ := workflowUser(owner)
	state, err := s.canvasVideos.Load(owner, u.ID)
	if err != nil {
		t.Fatal(err)
	}
	before := map[string]domain.UsageRecord{}
	for _, j := range state.Jobs {
		before[j.ID] = *j.UsageRecord
	}
	if err = s.UpdateCanvasVideo(canvasSchedulerContext(req), token, first.ID, domain.CanvasVideoEvent{Phase: "failed", Reason: "protocol_unavailable"}); err != nil {
		t.Fatal(err)
	}
	state, err = s.canvasVideos.Load(owner, u.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, j := range state.Jobs {
		if j.ID != first.ID && !reflect.DeepEqual(before[j.ID], *j.UsageRecord) {
			t.Fatal("单项失败改变同批其他任务的日志", j.ID)
		}
	}
}

func canvasUsageFixtureJob() domain.CanvasVideoJob {
	return domain.CanvasVideoJob{ID: "cv_usage", DeviceID: "device", WorkflowID: "wf_usage", NodeID: "video", Title: "日志测试", Phase: "queued", Submission: "none", Revision: 1, Run: RunDTO{StartedAt: "2026-11-13T14:00:00+08:00"}}
}

func TestCanvasUsageReferenceReceiptsAndIntents(t *testing.T) {
	j := canvasUsageFixtureJob()
	j.References = []domain.CanvasVideoReference{{AssetID: "a", SHA256: "sha-a", ReferenceIndex: 1}, {AssetID: "b", SHA256: "sha-b", ReferenceIndex: 2}}
	state := domain.CanvasVideoState{}
	now := time.Date(2026, 11, 13, 6, 0, 0, 0, time.UTC)
	step := func() domain.UsageRecord {
		r := canvasUsageRecord(context.Background(), 1, j, state, now)
		j.UsageRecord = &r
		now = now.Add(time.Second)
		return r
	}
	step()
	j.Phase = "preparing"
	j.Checkpoint = &domain.CanvasVideoCheckpoint{Stage: "create_intent"}
	r := step()
	if r.StartedAt == "" || !strings.Contains(r.Events[len(r.Events)-1].Message, "创建意图") {
		t.Fatal(r)
	}
	j.Checkpoint.Stage = "workspace_ready"
	j.Checkpoint.References = []domain.CanvasVideoReferenceCheckpoint{{AssetID: "a", SHA256: "sha-a", ReferenceIndex: 1, Phase: "intent"}}
	r = step()
	if r.Canvas.UploadedCount != 0 || r.Canvas.RegisteredCount != 0 {
		t.Fatal("意图不能计作上传完成", r)
	}
	j.Checkpoint.References[0].Phase = "uploaded"
	r = step()
	if r.Canvas.UploadedCount != 1 || r.Canvas.RegisteredCount != 0 || !strings.Contains(r.Events[len(r.Events)-1].Message, "上传已确认 1/2") {
		t.Fatal(r)
	}
	j.Checkpoint.References[0].Phase = "register_intent"
	before := r
	r = step()
	if !reflect.DeepEqual(before, r) {
		t.Fatal("登记意图不能重复计入完成或日志", before, r)
	}
	j.Checkpoint.References[0].Phase = "registered"
	r = step()
	if r.Canvas.RegisteredCount != 1 || !strings.Contains(r.Events[len(r.Events)-1].Message, "登记已确认 1/2") {
		t.Fatal(r)
	}
	j.Checkpoint.References = append(j.Checkpoint.References, domain.CanvasVideoReferenceCheckpoint{AssetID: "b", SHA256: "wrong", ReferenceIndex: 2, Phase: "registered"})
	if next := step(); !reflect.DeepEqual(r, next) {
		t.Fatal("非原素材回执进入进度日志")
	}
}

func TestCanvasUsageSyncFailureAndRestartKeepOriginalEvents(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "chrome")
	root := filepath.Join(t.TempDir(), "usage")
	var err error
	s.usage, err = repository.NewUsageStore(ctx, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	registerUsageCleanup(t, s)
	_, id := canvasWorkflow(t, s, ctx, device)
	waitCanvasUsage(t, s)
	if err = os.Rename(root, root+"-saved"); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(root, []byte("阻止用量落盘"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = s.ClaimCanvasVideo(ctx, token); err != nil {
		t.Fatal("用量同步失败不应拒绝已落盘任务", err)
	}
	u, _ := workflowUser(ctx)
	state, _ := s.canvasVideos.Load(ctx, u.ID)
	j := state.Jobs[0]
	if !j.UsageSyncPending || len(j.UsageRecord.Events) != 2 {
		t.Fatal(j.UsageRecord, j.UsageSyncPending)
	}
	if err = s.saveCanvasState(ctx, u.ID, state); err != nil {
		t.Fatal(err)
	}
	state, _ = s.canvasVideos.Load(ctx, u.ID)
	if !reflect.DeepEqual(j.UsageRecord, state.Jobs[0].UsageRecord) {
		t.Fatal("同步重试追加或丢失日志")
	}
	if err = os.Remove(root); err != nil {
		t.Fatal(err)
	}
	if err = os.Rename(root+"-saved", root); err != nil {
		t.Fatal(err)
	}
	if err = s.saveCanvasState(ctx, u.ID, state); err != nil {
		t.Fatal(err)
	}
	r := canvasUsageRead(t, s, ctx, id)
	if !reflect.DeepEqual(r, *j.UsageRecord) {
		t.Fatal("重试未保存原事件", r)
	}
	s.usage, err = repository.NewUsageStore(ctx, root, nil, r.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.ClaimCanvasVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(r, canvasUsageRead(t, s, ctx, id)) {
		t.Fatal("重启读取改写原事件")
	}
}

func TestCanvasUsageLegacySnapshotsStayReadOnlyAndAdminOnly(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "electron")
	_, id := canvasWorkflow(t, s, ctx, device)
	cp := canvasAccepted(t, s, ctx, token, id)
	cp.Phase = "failed"
	if err := s.UpdateCanvasVideo(domain.WithCanvasAttempt(ctx, 1), token, id, domain.CanvasVideoEvent{Phase: "failed", Reason: "generation_failed", Checkpoint: cp, Diagnostic: &domain.CanvasVideoDiagnostic{Stage: "generation_poll", AssetStatus: canvasDiagnosticHTTP(3), TaskCode: canvasDiagnosticCode(2)}}); err != nil {
		t.Fatal(err)
	}
	u, _ := workflowUser(ctx)
	state, _ := s.canvasVideos.Load(ctx, u.ID)
	j := &state.Jobs[0]
	j.UsageRecord.Canvas, j.UsageRecord.Events, j.UsageRecord.InternalReason, j.UsageRecord.StartedAt, j.UsageRecord.DurationMs = nil, nil, "", "", 0
	legacy := *j.UsageRecord
	if err := s.canvasVideos.Save(ctx, u.ID, state); err != nil {
		t.Fatal(err)
	}
	enableUsage(t, s)
	if err := s.usage.Save(ctx, legacy); err != nil {
		t.Fatal(err)
	}
	before, _ := json.Marshal(state)
	if err := s.saveCanvasState(ctx, u.ID, state); err != nil {
		t.Fatal(err)
	}
	again, _ := s.canvasVideos.Load(ctx, u.ID)
	after, _ := json.Marshal(again)
	if string(before) != string(after) {
		t.Fatal("空闲保存改写旧任务")
	}
	for range 2 {
		r := canvasUsageRead(t, s, ctx, id)
		if err := s.attachCanvasUsage(ctx, &r); err != nil || r.Canvas == nil || !r.Canvas.SnapshotOnly || r.Canvas.LogVersion != 0 || len(r.Events) != 0 || r.StartedAt != "" || r.Canvas.TaskIDs != cp.TaskIDs || r.Canvas.Diagnostic == nil || *r.Canvas.Diagnostic.TaskCode != 2 {
			t.Fatal("旧诊断投影不正确", r, err)
		}
	}
	if !reflect.DeepEqual(legacy, canvasUsageRead(t, s, ctx, id)) {
		t.Fatal("只读投影写回用量记录")
	}
	mux := http.NewServeMux()
	(&Module{svc: s}).registerUsageAdminRoutes(mux)
	for _, role := range []string{"user", "admin"} {
		req := httptest.NewRequest(http.MethodGet, "/api/admin/usage-records/"+legacy.ID, nil)
		req = req.WithContext(ctxutil.WithCurrentUser(req.Context(), ctxutil.User{ID: u.ID, Role: role}))
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, req)
		if role == "admin" {
			if !strings.Contains(res.Body.String(), `"taskCode":2`) || !strings.Contains(res.Body.String(), `"snapshotOnly":true`) {
				t.Fatal(res.Code, res.Body.String())
			}
		} else if strings.Contains(res.Body.String(), `"canvas"`) || res.Code == http.StatusOK {
			t.Fatal("非管理员可读取审计", res.Code, res.Body.String())
		}
	}
	bad := legacy
	bad.UserID++
	if err := s.attachCanvasUsage(ctx, &bad); err != nil || bad.Canvas != nil {
		t.Fatal("跨用户任务投影", bad, err)
	}
}

func TestCanvasUsageLegacyStartsOnlyAtObservedTransition(t *testing.T) {
	j := canvasUsageFixtureJob()
	j.Phase = "preparing"
	j.Revision = 5
	j.UsageRecord = &domain.UsageRecord{Status: "running", CreatedAt: j.Run.StartedAt, Progress: &domain.UsageProgress{Phase: "canvas_preparing", Label: "视频生成中", UpdatedAt: j.Run.StartedAt}}
	now := time.Date(2026, 11, 13, 7, 0, 0, 0, time.UTC)
	if r := canvasUsageRecord(context.Background(), 1, j, domain.CanvasVideoState{}, now); !reflect.DeepEqual(r, *j.UsageRecord) {
		t.Fatal("无变化旧任务被启用日志")
	}
	j.Phase = "review"
	j.Reason = "submission_unknown"
	r := canvasUsageRecord(context.Background(), 1, j, domain.CanvasVideoState{}, now)
	if !r.Historical || r.StartedAt != "" || r.RequestID != "" || len(r.Events) != 1 || !strings.Contains(r.Events[0].Message, "从当前状态开始记录") || r.Events[0].Time != now.Format(time.RFC3339Nano) {
		t.Fatal("补录伪造历史阶段或时间", r)
	}
}

func TestCanvasUsageBoundedEventsPrivacyAndFrozenMetadata(t *testing.T) {
	j := canvasUsageFixtureJob()
	j.Prompt = "秘密提示词和签名地址 https://private.invalid/?token=secret"
	j.Diagnostic = &domain.CanvasVideoDiagnostic{Stage: j.Prompt}
	j.Checkpoint = &domain.CanvasVideoCheckpoint{Stage: j.Prompt, WorkspaceID: "secret-workspace", RequestID: "private-request"}
	state := domain.CanvasVideoState{Devices: []domain.CanvasVideoDevice{{ID: "device", Runtime: "chrome", Name: "测试连接", Version: "0.1.6", TokenHash: "private-token"}}}
	now := time.Now()
	r := canvasUsageRecord(context.Background(), 1, j, state, now)
	j.UsageRecord = &r
	j.Phase = "attention"
	j.Reason = "transport_timeout"
	for i := range 300 {
		j.Paused = i%2 == 0
		r = canvasUsageRecord(context.Background(), 1, j, state, now.Add(time.Duration(i)*time.Second))
		j.UsageRecord = &r
	}
	encoded, _ := json.Marshal(r)
	if len(r.Events) != 256 || r.Canvas.Diagnostic != nil || strings.Contains(string(encoded), "secret") || strings.Contains(string(encoded), "private-") || strings.Contains(string(encoded), "秘密提示词") {
		t.Fatal("日志泄密或未限制数量", string(encoded))
	}
	j.Phase, j.Published = "stopped", true
	j.Run.FinishedAt = "2026-11-13T14:03:00+08:00"
	r = canvasUsageRecord(context.Background(), 1, j, state, now)
	j.UsageRecord = &r
	state.Devices = nil
	if again := canvasUsageRecord(context.Background(), 1, j, state, now.Add(time.Hour)); !reflect.DeepEqual(r, again) || r.DurationMs != 180000 {
		t.Fatal("移除连接改写终态或耗时错误", r, again)
	}
}
