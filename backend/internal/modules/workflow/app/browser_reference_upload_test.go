package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	doubaoweb "backend/internal/modules/workflow/internal/task/video/doubao_web"
)

func TestBrowserDirectUploadFourSharedSlotsAndWaitingReceipt(t *testing.T) {
	s, ctx, token, _, id, req := directUploadFixture(t)
	owner, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, owner.ID)
	for n := 1; n < 5; n++ {
		state.Jobs[0].References = append(state.Jobs[0].References, domain.BrowserVideoReference{AssetID: fmt.Sprint("image-", n), Mime: "image/png"})
	}
	if err := s.browserVideos.Save(ctx, owner.ID, state); err != nil {
		t.Fatal(err)
	}
	gate := make(chan struct{})
	defer close(gate)
	var active, peak atomic.Int32
	s.browserUpload = func(ctx context.Context, _ doubaoweb.Ticket, _ string, _ []byte) error {
		n := active.Add(1)
		for p := peak.Load(); n > p && !peak.CompareAndSwap(p, n); p = peak.Load() {
		}
		defer active.Add(-1)
		select {
		case <-gate:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	for n := range 5 {
		asset := "owned-image"
		if n > 0 {
			asset = fmt.Sprint("image-", n)
		}
		next := req
		next.ID = fmt.Sprintf("11111111-2222-3333-4444-%012d", n)
		next.URL = fmt.Sprintf("https://tos-hl-x.snssdk.com/upload/v1/service/object-%d.png", n)
		result, err := s.BrowserReferenceUpload(ctx, token, id, asset, next)
		if err != nil {
			t.Fatal(err)
		}
		want := "uploading"
		if n == 4 {
			want = "waiting"
		}
		if result.Phase != want || result.ID != next.ID || result.SHA256 != next.SHA256 {
			t.Fatalf("slot %d: %+v", n, result)
		}
	}
	deadline := time.Now().Add(time.Second)
	for peak.Load() < 4 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if peak.Load() != 4 {
		t.Fatal("uploads did not overlap", peak.Load())
	}
	state, _ = s.browserVideos.Load(ctx, owner.ID)
	if len(state.Jobs[0].ReferenceUploads) != 4 {
		t.Fatal("waiting slot must not record an upload intent")
	}
}

func directUploadFixture(t *testing.T) (*service, context.Context, string, string, string, domain.BrowserReferenceUploadRequest) {
	t.Helper()
	s, ctx, token, device := browserFixture(t)
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewRGBA(image.Rect(0, 0, 512, 256))); err != nil {
		t.Fatal(err)
	}
	s.assets = browserLargeImages{b.Bytes(), b.Len()}
	wf, id := browserWorkflow(t, s, ctx, device)
	owner, _ := workflowUser(ctx)
	st, _ := s.browserVideos.Load(ctx, owner.ID)
	st.Jobs[0].References = []domain.BrowserVideoReference{{AssetID: "owned-image", Name: "picture.png", Mime: "image/png"}}
	if err := s.browserVideos.Save(ctx, owner.ID, st); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ClaimBrowserVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	meta, err := s.BrowserReferenceMetadata(ctx, token, id, "owned-image")
	if err != nil || meta.Width != 512 || !strings.HasPrefix(meta.Preview, "data:image/jpeg;base64,") {
		t.Fatal(meta, err)
	}
	t.Cleanup(func() { s.imageDeliveryCancel(); s.imageDeliveryWG.Wait() })
	return s, ctx, token, wf, id, domain.BrowserReferenceUploadRequest{ID: "11111111-2222-3333-4444-555555555555", URL: "https://tos-hl-x.snssdk.com/upload/v1/service/object.png", Authorization: "single-file-sensitive-auth", SHA256: meta.SHA256}
}

func TestBrowserDirectUploadIsScopedDurableAndNoReplay(t *testing.T) {
	s, ctx, token, _, id, req := directUploadFixture(t)
	var calls atomic.Int32
	gate := make(chan struct{})
	s.browserUpload = func(ctx context.Context, _ doubaoweb.Ticket, _ string, data []byte) error {
		calls.Add(1)
		select {
		case <-gate:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	if _, err := s.BrowserReferenceUpload(ctx, token+"x", id, "owned-image", req); err == nil {
		t.Fatal("bad token")
	}
	if _, err := s.BrowserReferenceUpload(ctx, token, id, "another-image", req); err == nil {
		t.Fatal("unrelated image")
	}
	changed := req
	changed.SHA256 = strings.Repeat("0", 64)
	if _, err := s.BrowserReferenceUpload(ctx, token, id, "owned-image", changed); err == nil {
		t.Fatal("changed bytes")
	}
	r, err := s.BrowserReferenceUpload(ctx, token, id, "owned-image", req)
	if err != nil || r.Phase != "uploading" {
		t.Fatal(r, err)
	}
	if _, err = s.BrowserReferenceUpload(ctx, token, id, "owned-image", req); err != nil {
		t.Fatal("idempotent start", err)
	}
	other := req
	other.ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
	if _, err = s.BrowserReferenceUpload(ctx, token, id, "owned-image", other); err == nil {
		t.Fatal("replacement upload allowed")
	}
	owner, _ := workflowUser(ctx)
	st, _ := s.browserVideos.Load(ctx, owner.ID)
	encoded, _ := json.Marshal(st)
	if bytes.Contains(encoded, []byte(req.Authorization)) || bytes.Contains(encoded, []byte(req.URL)) {
		t.Fatal("upload secret persisted")
	}
	close(gate)
	s.imageDeliveryWG.Wait()
	r, err = s.BrowserReferenceUploadStatus(ctx, token, id, "owned-image")
	if err != nil || r.Phase != "uploaded" || calls.Load() != 1 {
		t.Fatal(r, err, calls.Load())
	}
	if _, err = s.BrowserReferenceUpload(ctx, token, id, "owned-image", req); err != nil || calls.Load() != 1 {
		t.Fatal("completed upload replayed", err)
	}
	// 重启只读取原回执；未完成记录返回待核对，不重发。
	st, _ = s.browserVideos.Load(ctx, owner.ID)
	st.Jobs[0].ReferenceUploads[0].Phase = "uploading"
	if err = s.browserVideos.Save(ctx, owner.ID, st); err != nil {
		t.Fatal(err)
	}
	r, err = s.BrowserReferenceUploadStatus(ctx, token, id, "owned-image")
	if err != nil || r.Phase != "uncertain" {
		t.Fatal(r, err)
	}
}

func TestBrowserDirectUploadStopsWithTask(t *testing.T) {
	s, ctx, token, wf, id, req := directUploadFixture(t)
	started := make(chan struct{})
	cancelled := make(chan struct{})
	s.browserUpload = func(ctx context.Context, _ doubaoweb.Ticket, _ string, _ []byte) error {
		close(started)
		<-ctx.Done()
		close(cancelled)
		return ctx.Err()
	}
	if _, err := s.BrowserReferenceUpload(ctx, token, id, "owned-image", req); err != nil {
		t.Fatal(err)
	}
	<-started
	if err := s.StopRun(ctx, wf, id); err != nil {
		t.Fatal(err)
	}
	select {
	case <-cancelled:
	case <-time.After(3 * time.Second):
		t.Fatal("upload continued after stop")
	}
	s.imageDeliveryWG.Wait()
	if _, err := s.BrowserReferenceUpload(ctx, token, id, "owned-image", req); err == nil {
		t.Fatal("stopped task restarted")
	}
	r, err := s.RunStatus(ctx, wf, id)
	if err != nil || r.Status != "stopped" {
		t.Fatal(r, err)
	}
}

func TestBrowserDirectUploadWaitsForCapacityWithoutSavingIntent(t *testing.T) {
	s, ctx, token, _, id, req := directUploadFixture(t)
	s.browserUploads = map[string]bool{"another:1": true, "another:2": true, "another:3": true, "another:4": true}
	r, err := s.BrowserReferenceUpload(ctx, token, id, "owned-image", req)
	if err != nil || r.Phase != "waiting" || r.ID != req.ID || r.SHA256 != req.SHA256 {
		t.Fatal(r, err)
	}
	r, err = s.BrowserReferenceUploadStatus(ctx, token, id, "owned-image")
	if err != nil || r.Phase != "none" {
		t.Fatal("waiting reserved upload intent", r, err)
	}
	release, err := s.acquireBrowserImageSlot(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := s.acquireBrowserImageSlot(cancelled); err == nil {
		t.Fatal("decode capacity did not respect cancellation")
	}
}
