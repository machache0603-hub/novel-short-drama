package app

import (
	"context"
	"crypto/sha256"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	doubaoweb "backend/internal/modules/workflow/internal/task/video/doubao_web"
	"backend/internal/pkg/ctxutil"
)

func TestCanvasMultipleReferenceIntentsPreservePermitsRecoveryAndReclaim(t *testing.T) {
	for _, runtime := range []string{"electron", "chrome"} {
		t.Run(runtime, func(t *testing.T) {
			s, worker, token, _, id, assets := canvasReferenceFixtureFor(t, runtime, false)
			owner, _, state, err := s.canvasAuth(worker, token)
			if err != nil {
				t.Fatal(err)
			}
			i := canvasJobIndex(state, id, "")
			file := assets.files["connected-current"]
			ref, err := canvasReferenceSnapshot(contract.MediaInputDTO{AssetID: "connected-current", ReferenceIndex: 1, Name: state.Jobs[i].References[0].Name, Mime: file.Mime, Data: file.Data}, "image")
			if err != nil {
				t.Fatal(err)
			}
			state.Jobs[i].References = append(state.Jobs[i].References, ref)
			if err = s.canvasVideos.Save(worker, owner, state); err != nil {
				t.Fatal(err)
			}
			if _, err = s.ClaimCanvasVideo(worker, token); err != nil {
				t.Fatal(err)
			}
			cp := &domain.CanvasVideoCheckpoint{SchemaVersion: 1, JobID: id, Attempt: 1, Phase: "preparing", Stage: "create_intent", Submission: "none", DeadlineAt: time.Now().Add(time.Hour).UnixMilli()}
			if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: cp}); err != nil {
				t.Fatal(err)
			}
			if permit, e := s.PermitCanvasVideo(worker, token, id, "create_intent"); e != nil || !permit["allowed"] {
				t.Fatal(permit, e)
			}
			cp.Stage, cp.WorkspaceID, cp.ConversationID = "workspace_ready", "workspace", "conversation"
			for index, ref := range state.Jobs[i].References {
				cp.References = append(cp.References, domain.CanvasVideoReferenceCheckpoint{AssetID: ref.AssetID, SHA256: ref.SHA256, ReferenceIndex: index, Phase: "intent"})
				if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: cp}); err != nil {
					t.Fatal(err)
				}
				if permit, e := s.PermitCanvasVideo(worker, token, id, "reference:"+ref.AssetID); e != nil || !permit["allowed"] {
					t.Fatal(permit, e)
				}
			}
			index := 0
			cp.Phase = "review"
			if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "review", Reason: "reference_upload_unknown", Checkpoint: cp, Diagnostic: &domain.CanvasVideoDiagnostic{Stage: "reference_upload", ReferenceIndex: &index, UploadState: "sdk_error"}}); err != nil {
				t.Fatal(err)
			}
			user := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: owner})
			if err = s.ResumeCanvasVideo(user, id); err != nil {
				t.Fatal(err)
			}
			job, err := s.CanvasVideoJob(worker, token, id)
			if err != nil || job.ReferenceRecovery != 1 || len(job.Checkpoint.References) != 2 {
				t.Fatal(job, err)
			}
			for _, ref := range state.Jobs[i].References {
				if permit, e := s.PermitCanvasVideo(worker, token, id, "reference:"+ref.AssetID); e != nil || permit["allowed"] {
					t.Fatal("重复上传许可", permit, e)
				}
			}
			cp = cloneCanvasCheckpoint(job.Checkpoint)
			cp.Phase = "preparing"
			for _, index := range []int{1, 0} {
				ref := state.Jobs[i].References[index]
				cp.References[index] = domain.CanvasVideoReferenceCheckpoint{AssetID: ref.AssetID, SHA256: ref.SHA256, ReferenceIndex: index, Phase: "uploaded", URI: fmt.Sprintf("tos-fixture/ref%d", index), Width: ref.Width, Height: ref.Height, Format: strings.TrimPrefix(ref.Mime, "image/")}
				if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: cp}); err != nil {
					t.Fatal(err)
				}
				_, _, latest, e := s.canvasAuth(worker, token)
				if e != nil {
					t.Fatal(e)
				}
				stored := latest.Jobs[canvasJobIndex(latest, id, "")]
				stored.Phase, stored.Published = "stopped", true
				if canvasReclaimable(stored) != (index == 0) {
					t.Fatal("必须逐个核对所有原 intent 后才允许回收")
				}
			}
			bad := cloneCanvasCheckpoint(cp)
			bad.References[1].SHA256 = strings.Repeat("0", 64)
			if s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: bad}) == nil {
				t.Fatal("其他原图覆盖了回执位置")
			}
		})
	}
}

type blockedReferenceReader struct{ reads atomic.Int32 }

func (r *blockedReferenceReader) ReadAsset(ctx context.Context, _ string) (AssetFile, error) {
	r.reads.Add(1)
	<-ctx.Done()
	return AssetFile{}, ctx.Err()
}

func TestBrowserReferenceMemoryReservedBeforeReadAndIntent(t *testing.T) {
	s, ctx, token, _, id, req := directUploadFixture(t)
	owner, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, owner.ID)
	for index := 1; index < 9; index++ {
		state.Jobs[0].References = append(state.Jobs[0].References, domain.BrowserVideoReference{AssetID: fmt.Sprint("blocked-", index), Mime: "image/png"})
	}
	if err := s.browserVideos.Save(ctx, owner.ID, state); err != nil {
		t.Fatal(err)
	}
	reader := &blockedReferenceReader{}
	s.assets = reader
	pending, cancel := context.WithCancel(ctx)
	defer cancel()
	var wg sync.WaitGroup
	for index := 0; index < 8; index++ {
		wg.Add(1)
		go func(index int) {
			defer wg.Done()
			next := req
			next.ID = fmt.Sprintf("11111111-2222-3333-4444-%012d", index)
			asset := state.Jobs[0].References[index].AssetID
			_, _ = s.BrowserReferenceUpload(pending, token, id, asset, next)
		}(index)
	}
	deadline := time.Now().Add(3 * time.Second)
	for {
		s.browserMu.Lock()
		reserved := len(s.browserUploadPreparing)
		bytes := s.browserUploadBytes
		s.browserMu.Unlock()
		if bytes > browserReferenceMemoryBytes {
			t.Fatal("原件预算越界", bytes)
		}
		if reserved == 8 {
			break
		}
		if time.Now().After(deadline) {
			cancel()
			wg.Wait()
			t.Fatal("未达到预读取预算边界", reserved)
		}
		time.Sleep(time.Millisecond)
	}
	result, err := s.BrowserReferenceUpload(ctx, token, id, state.Jobs[0].References[8].AssetID, req)
	if err != nil || result.Phase != "waiting" {
		cancel()
		wg.Wait()
		t.Fatal(result, err)
	}
	if reader.reads.Load() != 1 {
		cancel()
		wg.Wait()
		t.Fatal("等待槽提前读取了原件", reader.reads.Load())
	}
	stored, _ := s.browserVideos.Load(ctx, owner.ID)
	if len(stored.Jobs[0].ReferenceUploads) != 0 {
		cancel()
		wg.Wait()
		t.Fatal("等待时保存了上传意图")
	}
	cancel()
	wg.Wait()
	if s.browserUploadBytes != 0 || len(s.browserUploadPreparing) != 0 {
		t.Fatal("取消后内存预留未释放")
	}
}

func TestReferenceTimingMatchesOriginalImageIdentity(t *testing.T) {
	data := []byte("image fixture")
	sha := fmt.Sprintf("%x", sha256.Sum256(data))
	ms := int64(123)
	value := domain.ReferenceTiming{AssetID: "a", SHA256: sha, ReferenceIndex: 0, Bytes: int64(len(data)), AuthorizationMs: &ms}
	j := domain.BrowserVideoJob{References: []domain.BrowserVideoReference{{AssetID: "a", Name: "same.png", SHA256: sha}}}
	p := &domain.BrowserVideoPreparation{ReferenceTimings: []domain.ReferenceTiming{value}}
	if !browserReferenceTimingsMatch(j, p) {
		t.Fatal("合法耗时被拒绝")
	}
	p.ReferenceTimings[0].AssetID = "different"
	if browserReferenceTimingsMatch(j, p) {
		t.Fatal("按名称错误关联素材")
	}
	canvas := domain.CanvasVideoJob{References: []domain.CanvasVideoReference{{AssetID: "a", SHA256: sha, Size: int64(len(data))}}}
	d := &domain.CanvasVideoDiagnostic{ReferenceTimings: []domain.ReferenceTiming{value}}
	if !canvasUploadDiagnosticMatches(canvas, d) {
		t.Fatal("合法诊断不匹配")
	}
	d.ReferenceTimings[0].SHA256 = strings.Repeat("0", 64)
	if canvasUploadDiagnosticMatches(canvas, d) {
		t.Fatal("SHA256 变化仍接受")
	}
}

func TestBrowserConcurrentReferencesWithSameTicketDoNotShareRuntimeOwnership(t *testing.T) {
	s, ctx, token, _, id, req := directUploadFixture(t)
	owner, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, owner.ID)
	state.Jobs[0].References = append(state.Jobs[0].References, domain.BrowserVideoReference{AssetID: "second-image", Name: "picture.png", Mime: "image/png"})
	if err := s.browserVideos.Save(ctx, owner.ID, state); err != nil {
		t.Fatal(err)
	}
	first, second := make(chan struct{}), make(chan struct{})
	var one, two sync.Once
	releaseFirst := func() { one.Do(func() { close(first) }) }
	releaseSecond := func() { two.Do(func() { close(second) }) }
	t.Cleanup(func() { releaseFirst(); releaseSecond() })
	s.browserUpload = func(ctx context.Context, ticket doubaoweb.Ticket, _ string, _ []byte) error {
		gate := first
		if strings.Contains(ticket.URL, "second") {
			gate = second
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-gate:
			return nil
		}
	}
	if _, err := s.BrowserReferenceUpload(ctx, token, id, "owned-image", req); err != nil {
		t.Fatal(err)
	}
	next := req
	next.URL = "https://tos-hl-x.snssdk.com/upload/v1/service/second.png"
	if _, err := s.BrowserReferenceUpload(ctx, token, id, "second-image", next); err != nil {
		t.Fatal(err)
	}
	releaseFirst()
	deadline := time.Now().Add(time.Second)
	for {
		receipt, err := s.BrowserReferenceUploadStatus(ctx, token, id, "owned-image")
		if err != nil {
			t.Fatal(err)
		}
		if receipt.Phase == "uploaded" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("首份未完成")
		}
		time.Sleep(time.Millisecond)
	}
	receipt, err := s.BrowserReferenceUploadStatus(ctx, token, id, "second-image")
	if err != nil || receipt.Phase != "uploading" {
		t.Fatal("第一份释放了第二份的运行所有权", receipt, err)
	}
	releaseSecond()
	s.imageDeliveryWG.Wait()
}
