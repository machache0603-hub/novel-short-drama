package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	doubaoweb "backend/internal/modules/workflow/internal/task/video/doubao_web"
)

func TestBrowserDirectUploadTwelveSharedSlotsAndWaitingReceipt(t *testing.T) {
	s, ctx, token, _, id, req := directUploadFixture(t)
	owner, _ := workflowUser(ctx)
	state, _ := s.browserVideos.Load(ctx, owner.ID)
	for n := 1; n < 13; n++ {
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
	for n := range 13 {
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
		if n == 12 {
			want = "waiting"
		}
		if result.Phase != want || result.ID != next.ID || result.SHA256 != next.SHA256 {
			t.Fatalf("slot %d: %+v", n, result)
		}
	}
	deadline := time.Now().Add(time.Second)
	for peak.Load() < 12 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if peak.Load() != 12 {
		t.Fatal("uploads did not overlap", peak.Load())
	}
	state, _ = s.browserVideos.Load(ctx, owner.ID)
	if len(state.Jobs[0].ReferenceUploads) != 12 {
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
	s.browserUploads = map[string]bool{}
	for n := range browserReferenceUploadLimit {
		s.browserUploads[fmt.Sprint("another:", n)] = true
	}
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

func TestBrowserImageMetadataUsesContentAndReportsNamedFailures(t *testing.T) {
	for _, format := range []string{"jpeg", "webp", "png"} {
		data := videoReferenceImageFixture(t, format)
		meta, err := browserImageMetadata("image/png", data)
		if err != nil || meta.Mime != "image/"+format || meta.Width != 4 || meta.Height != 3 || !strings.HasPrefix(meta.Preview, "data:image/jpeg;base64,") {
			t.Fatal(format, meta, err)
		}
	}
	for _, tc := range []struct {
		data []byte
		want string
	}{
		{videoReferenceImageFixture(t, "gif"), "不是有效的 PNG/JPEG/WebP"},
		{[]byte("private corrupt file"), "不是有效的 PNG/JPEG/WebP"},
		{videoReferenceOversizedPNG(t), "7000×6000，超过 4000 万像素上限"},
		{videoReferenceImageFixture(t, "png")[:33], "参考图文件无法解码"},
	} {
		_, err := browserImageMetadataFor(tc.data, 3, `D:\private\人物 林昭.png`)
		if err == nil || !strings.Contains(err.Error(), "第 3 张参考图「人物 林昭.png」") || !strings.Contains(err.Error(), tc.want) || strings.Contains(err.Error(), "private") {
			t.Fatal(err)
		}
	}
}

func TestBrowserReferenceCreationAndDirectUploadUseActualMimeInPersonalAndPool(t *testing.T) {
	for _, pool := range []bool{false, true} {
		for _, tc := range []struct{ format, name, mime, want string }{
			{"jpeg", "营地·种植区.png", "image/png", "营地·种植区.jpg"},
			{"webp", "人物 林昭.png", "image/png", "人物 林昭.webp"},
			{"png", "林芽.jpg", "image/jpeg", "林芽.png"},
			{"jpeg", "没有扩展名", "application/octet-stream", "没有扩展名.jpg"},
		} {
			t.Run(fmt.Sprintf("pool-%t-%s-%s", pool, tc.format, tc.name), func(t *testing.T) {
				s, ctx, token, device := browserFixture(t)
				storeOwner := int64(1)
				if pool {
					var devices []map[string]string
					s, _, devices, _ = poolFixture(t, 1, 3)
					token, device, storeOwner = devices[0]["token"], "pool", 0
				}
				t.Cleanup(func() { s.imageDeliveryCancel(); s.imageDeliveryWG.Wait() })
				data := videoReferenceImageFixture(t, tc.format)
				original := AssetFile{Name: tc.name, Mime: tc.mime, Data: data}
				assets := &externalTestAssets{files: map[string]AssetFile{"owned": original}}
				s.assets = assets
				detail, err := s.Create(ctx, "真实格式参考图")
				if err != nil {
					t.Fatal(err)
				}
				node := NodeDTO{ID: "video", Title: "参考图核验", Role: roleVideo, Model: "browser:" + device + ":seedance-2.0-fast", Input: "使用{{参考图:owned}}", Attachments: []AttachmentDTO{{AssetID: "owned", Kind: "img", Name: tc.name}}, Video: &VideoParamsDTO{Mode: "omni", DurationSec: 15, Resolution: "720p", AspectRatio: "16:9"}}
				if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "真实格式参考图", Nodes: []NodeDTO{node}}); err != nil {
					t.Fatal(err)
				}
				id, err := s.StartRun(ctx, detail.Workflow.ID, node.ID, "single")
				if err != nil {
					t.Fatal(err)
				}
				worker := ctx
				if pool {
					_, worker = poolClaim(t, s, token)
				} else if _, err := s.ClaimBrowserVideo(ctx, token); err != nil {
					t.Fatal(err)
				}
				before, err := s.browserVideos.Load(ctx, storeOwner)
				if err != nil || len(before.Jobs) != 1 || before.Jobs[0].References[0].Mime != "image/"+tc.format || before.Jobs[0].References[0].Name != tc.want {
					t.Fatal(before, err)
				}
				// 旧原生任务可能已保存扩展名推断的 MIME；只修正读取响应，不迁移快照。
				before.Jobs[0].References[0].Mime, before.Jobs[0].References[0].Name = tc.mime, tc.name
				if err := s.browserVideos.Save(ctx, storeOwner, before); err != nil {
					t.Fatal(err)
				}
				name, mime, raw, err := s.BrowserReference(worker, token, id, "owned")
				if err != nil || name != tc.want || mime != "image/"+tc.format || !bytes.Equal(raw, data) {
					t.Fatal(name, mime, err)
				}
				meta, err := s.BrowserReferenceMetadata(worker, token, id, "owned")
				if err != nil || meta.Mime != mime {
					t.Fatal(meta, err)
				}
				after, _ := s.browserVideos.Load(ctx, storeOwner)
				if !reflect.DeepEqual(before.Jobs, after.Jobs) || assets.files["owned"].Name != tc.name || assets.files["owned"].Mime != tc.mime {
					t.Fatal("reference reads rewrote a snapshot or the asset")
				}
				observed := make(chan string, 1)
				s.browserUpload = func(_ context.Context, _ doubaoweb.Ticket, actual string, body []byte) error {
					if !bytes.Equal(body, data) {
						return fmt.Errorf("unexpected local bytes")
					}
					observed <- actual
					return nil
				}
				req := domain.BrowserReferenceUploadRequest{ID: "11111111-2222-3333-4444-555555555555", URL: "https://tos-hl-x.snssdk.com/upload/v1/service/original.png", Authorization: "isolated-test-ticket", SHA256: meta.SHA256}
				result, err := s.BrowserReferenceUpload(worker, token, id, "owned", req)
				if err != nil || result.Phase != "uploading" {
					t.Fatal(result, err)
				}
				s.imageDeliveryWG.Wait()
				select {
				case actual := <-observed:
					if actual != mime {
						t.Fatal("direct upload used extension MIME", actual)
					}
				default:
					t.Fatal("local upload not called")
				}
				if _, err := s.BrowserReferenceUpload(worker, token, id, "owned", req); err != nil || len(observed) != 0 {
					t.Fatal("old receipt replayed its upload", err)
				}
				assets.files["owned"] = AssetFile{Name: tc.name, Mime: tc.mime, Data: append(append([]byte(nil), data...), 0)}
				if _, _, _, err := s.BrowserReference(worker, token, id, "owned"); err == nil {
					t.Fatal("changed image accepted")
				}
			})
		}
	}
}
