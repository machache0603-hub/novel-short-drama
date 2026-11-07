package asset

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"backend/internal/pkg/ctxutil"
)

func previewTestPNG(t *testing.T, width, height int, transparent bool) []byte {
	t.Helper()
	im := image.NewNRGBA(image.Rect(0, 0, width, height))
	for y := 0; y < height; y++ {
		for x := 0; x < width; x++ {
			a := uint8(255)
			if transparent && x < width/2 {
				a = 0
			}
			im.SetNRGBA(x, y, color.NRGBA{uint8(x), uint8(y), 135, a})
		}
	}
	var b bytes.Buffer
	if err := png.Encode(&b, im); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func previewRequest(svc *service, ctx context.Context, id, size, etag string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("GET", "/api/assets/"+id+"/preview?size="+size, nil).WithContext(ctx)
	r.SetPathValue("id", id)
	r.Header.Set("If-None-Match", etag)
	w := httptest.NewRecorder()
	(&handler{svc: svc}).preview(w, r)
	return w
}

func TestAssetPreviewPreservesOriginalAndGeometry(t *testing.T) {
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	svc := newTestService(t)
	original := previewTestPNG(t, 3840, 2160, true)
	items, err := svc.Upload(ctx, "", []UploadFile{{RelPath: "original.png", Data: original}}, "")
	if err != nil {
		t.Fatal(err)
	}
	id := items[0].ID
	w := previewRequest(svc, ctx, id, "512", "")
	if w.Code != http.StatusOK {
		t.Fatalf("preview: %d %s", w.Code, w.Body.String())
	}
	if w.Header().Get("Content-Type") != "image/png" || w.Header().Get("X-Original-Width") != "3840" || w.Header().Get("X-Original-Height") != "2160" {
		t.Fatalf("headers: %v", w.Header())
	}
	thumb, _, err := image.Decode(bytes.NewReader(w.Body.Bytes()))
	if err != nil || thumb.Bounds() != image.Rect(0, 0, 512, 288) {
		t.Fatalf("preview geometry: %v %v", thumb, err)
	}
	_, _, _, alpha := thumb.At(0, 0).RGBA()
	if alpha != 0 {
		t.Fatal("transparent image became opaque")
	}
	_, raw, err := svc.File(ctx, id)
	if err != nil || sha256.Sum256(raw) != sha256.Sum256(original) {
		t.Fatal("preview changed original asset")
	}
	r := httptest.NewRequest("GET", "/?download=1", nil).WithContext(ctx)
	r.SetPathValue("id", id)
	download := httptest.NewRecorder()
	(&handler{svc: svc}).raw(download, r)
	if sha256.Sum256(download.Body.Bytes()) != sha256.Sum256(original) {
		t.Fatal("download returned derivative")
	}
	if w.Header().Get("Cache-Control") != "private, no-cache" || w.Header().Get("ETag") == "" || w.Header().Get("Last-Modified") == "" {
		t.Fatal("missing private validation headers")
	}
	if got := previewRequest(svc, ctx, id, "512", w.Header().Get("ETag")); got.Code != http.StatusNotModified || got.Body.Len() != 0 {
		t.Fatalf("cache validation: %d", got.Code)
	}
	if got := previewRequest(svc, ctx, id, "1024", w.Header().Get("ETag")); got.Code != http.StatusOK {
		t.Fatal("different tier reused cached bytes")
	}
	for _, ctx := range []context.Context{context.Background(), ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2})} {
		got := previewRequest(svc, ctx, id, "512", w.Header().Get("ETag"))
		if got.Code != http.StatusUnauthorized && got.Code != http.StatusNotFound {
			t.Fatalf("private cache leaked: %d", got.Code)
		}
		if got.Header().Get("ETag") != "" {
			t.Fatal("private ETag leaked")
		}
	}
	adminView := ctxutil.WithReadOnly(ctx, true)
	if got := previewRequest(svc, adminView, id, "512", ""); got.Code != http.StatusOK {
		t.Fatal("owner-scoped administrator view cannot preview")
	}
	if err := svc.Delete(ctx, id); err != nil {
		t.Fatal(err)
	}
	if got := previewRequest(svc, ctx, id, "512", w.Header().Get("ETag")); got.Code != http.StatusNotFound {
		t.Fatal("deleted asset survived in derivative cache")
	}
}

type previewRevisionRepository struct {
	Repository
	revision time.Time
	reads    atomic.Int32
}

func (r *previewRevisionRepository) Get(ctx context.Context, id string) (assetEntity, error) {
	e, err := r.Repository.Get(ctx, id)
	e.UpdatedAt = r.revision
	// Model a content replacement, not a metadata-only rename.
	e.ContentVersion = r.revision.Format(time.RFC3339Nano)
	return e, err
}
func (r *previewRevisionRepository) Content(ctx context.Context, id string) ([]byte, error) {
	r.reads.Add(1)
	return r.Repository.Content(ctx, id)
}

func TestAssetPreviewInvalidatesSameSecondOverwrite(t *testing.T) {
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	svc := newTestService(t)
	first := previewTestPNG(t, 32, 16, false)
	items, err := svc.Upload(ctx, "", []UploadFile{{RelPath: "image.png", Data: first}}, "")
	if err != nil {
		t.Fatal(err)
	}
	repo := &previewRevisionRepository{Repository: svc.repo, revision: time.Date(2026, 10, 24, 1, 2, 3, 10, time.UTC)}
	svc.repo = repo
	id := items[0].ID
	old := previewRequest(svc, ctx, id, "512", "")
	if old.Code != 200 {
		t.Fatal(old.Body.String())
	}
	if got := previewRequest(svc, ctx, id, "512", old.Header().Get("ETag")); got.Code != 304 || repo.reads.Load() != 1 {
		t.Fatal("cached response reread original content")
	}
	// An identical encoding after a same-second revision must still invalidate.
	repo.revision = repo.revision.Add(time.Nanosecond)
	got := previewRequest(svc, ctx, id, "512", old.Header().Get("ETag"))
	if got.Code != 200 || got.Header().Get("ETag") == old.Header().Get("ETag") || repo.reads.Load() != 2 {
		t.Fatal("nanosecond revision did not invalidate cache")
	}
	r := httptest.NewRequest("GET", "/?size=512", nil).WithContext(ctx)
	r.SetPathValue("id", id)
	r.Header.Set("If-Modified-Since", old.Header().Get("Last-Modified"))
	w := httptest.NewRecorder()
	(&handler{svc: svc}).preview(w, r)
	if w.Code != 200 {
		t.Fatal("second-precision modification time suppressed new revision")
	}
	// Different bytes under the same asset id are regenerated as well.
	second := previewTestPNG(t, 16, 32, false)
	if err := repo.UpdateContent(ctx, id, second); err != nil {
		t.Fatal(err)
	}
	repo.revision = repo.revision.Add(time.Nanosecond)
	got = previewRequest(svc, ctx, id, "512", got.Header().Get("ETag"))
	if got.Code != 200 || got.Header().Get("X-Original-Width") != "16" {
		t.Fatal("overwrite kept old derivative")
	}
}

func TestImagePreviewFormatsAndLimits(t *testing.T) {
	pngBytes := previewTestPNG(t, 32, 16, false)
	im, _, _ := image.Decode(bytes.NewReader(pngBytes))
	var jpg, animated bytes.Buffer
	if err := jpeg.Encode(&jpg, im, nil); err != nil {
		t.Fatal(err)
	}
	frame1 := image.NewPaletted(image.Rect(0, 0, 12, 8), color.Palette{color.RGBA{255, 0, 0, 255}, color.RGBA{0, 0, 255, 255}})
	frame2 := image.NewPaletted(frame1.Bounds(), frame1.Palette)
	for i := range frame2.Pix {
		frame2.Pix[i] = 1
	}
	if err := gif.EncodeAll(&animated, &gif.GIF{Image: []*image.Paletted{frame1, frame2}, Delay: []int{5, 5}}); err != nil {
		t.Fatal(err)
	}
	// A 2x1 solid-color lossless WebP, generated as a local fixture.
	webp, err := base64.StdEncoding.DecodeString("UklGRh4AAABXRUJQVlA4TBEAAAAvAQAAAAdQvEIVuf+BiOh/AAA=")
	if err != nil {
		t.Fatal(err)
	}
	for name, data := range map[string][]byte{"png": pngBytes, "jpeg": jpg.Bytes(), "gif": animated.Bytes(), "webp": webp} {
		t.Run(name, func(t *testing.T) {
			p, err := makeImagePreview(data, 512)
			if err != nil {
				t.Fatal(err)
			}
			got, _, err := image.Decode(bytes.NewReader(p.data))
			if err != nil || got.Bounds().Dx() != p.originalWidth || got.Bounds().Dy() != p.originalHeight {
				t.Fatal("small original upscaled or invalid derivative")
			}
			if name == "gif" {
				red, _, blue, _ := got.At(1, 1).RGBA()
				if red <= blue {
					t.Fatal("GIF did not display first frame")
				}
			}
		})
	}
	oversized := append([]byte(nil), pngBytes...)
	binary.BigEndian.PutUint32(oversized[16:20], 40000)
	binary.BigEndian.PutUint32(oversized[29:33], crc32.ChecksumIEEE(oversized[12:29]))
	for _, data := range [][]byte{[]byte("broken"), pngBytes[:33], oversized} {
		if _, err := makeImagePreview(data, 512); !errors.Is(err, errPreviewImage) {
			t.Fatalf("unsafe image accepted: %v", err)
		}
	}
	svc := newTestService(t)
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	for _, size := range []string{"0", "-1", "513", "4096", "oops"} {
		if got := previewRequest(svc, ctx, "unused", size, ""); got.Code != http.StatusBadRequest {
			t.Fatalf("accepted unbounded size %s", size)
		}
	}
}

func TestPreviewCacheBoundsDeduplicationAndCancellation(t *testing.T) {
	c := newPreviewCache()
	var calls, active, peak atomic.Int32
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := 0; i < 12; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			_, err := c.load(context.Background(), previewKey{id: "shared", size: 512}, func() (*previewFile, error) {
				calls.Add(1)
				time.Sleep(20 * time.Millisecond)
				return &previewFile{data: []byte("preview")}, nil
			})
			if err != nil {
				t.Error(err)
			}
		}(i)
	}
	close(start)
	wg.Wait()
	if calls.Load() != 1 {
		t.Fatalf("duplicate encodes: %d", calls.Load())
	}
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, err := c.load(context.Background(), previewKey{owner: int64(i + 1)}, func() (*previewFile, error) {
				n := active.Add(1)
				for old := peak.Load(); n > old && !peak.CompareAndSwap(old, n); old = peak.Load() {
				}
				time.Sleep(10 * time.Millisecond)
				active.Add(-1)
				return &previewFile{data: []byte("derivative")}, nil
			})
			if err != nil {
				t.Error(err)
			}
		}(i)
	}
	wg.Wait()
	if peak.Load() != previewWorkers {
		t.Fatalf("unbounded/serialized workers: %d", peak.Load())
	}
	for i := 0; i < previewCacheItems+1; i++ {
		_, err := c.load(context.Background(), previewKey{revision: int64(i + 1)}, func() (*previewFile, error) { return &previewFile{data: []byte("x")}, nil })
		if err != nil {
			t.Fatal(err)
		}
	}
	if c.lru.Len() != previewCacheItems || c.bytes > previewCacheBytes || c.entries[previewKey{revision: 1}] != nil {
		t.Fatal("LRU item bound failed")
	}
	cancelled, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := c.load(cancelled, previewKey{}, func() (*previewFile, error) { t.Fatal("cancelled request generated"); return nil, nil }); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	// A request queued behind both decoder slots must release its flight when
	// cancelled; the same asset must be eligible for a later retry.
	for i := 0; i < previewWorkers; i++ {
		c.gate <- struct{}{}
	}
	queued, stop := context.WithTimeout(context.Background(), 10*time.Millisecond)
	defer stop()
	queuedKey := previewKey{id: "cancelled-in-queue"}
	if _, err := c.load(queued, queuedKey, func() (*previewFile, error) { t.Fatal("cancelled queued request decoded"); return nil, nil }); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal(err)
	}
	for i := 0; i < previewWorkers; i++ {
		<-c.gate
	}
	if len(c.flights) != 0 {
		t.Fatal("cancelled request left a blocked flight")
	}
	if _, err := c.load(context.Background(), queuedKey, func() (*previewFile, error) { return &previewFile{data: []byte("retry")}, nil }); err != nil {
		t.Fatal(err)
	}
	// Byte limit is independent of the entry count.
	c = newPreviewCache()
	for i := 0; i < 3; i++ {
		_, err := c.load(context.Background(), previewKey{owner: int64(i)}, func() (*previewFile, error) { return &previewFile{data: make([]byte, previewCacheBytes/2)}, nil })
		if err != nil {
			t.Fatal(err)
		}
	}
	if c.bytes != previewCacheBytes || c.lru.Len() != 2 {
		t.Fatal("cache byte limit failed")
	}
}

func TestPreviewJPEGOrientation(t *testing.T) {
	src := image.NewRGBA(image.Rect(0, 0, 4, 2))
	for y := 0; y < 2; y++ {
		for x := 0; x < 4; x++ {
			src.SetRGBA(x, y, color.RGBA{uint8(x * 60), uint8(y * 200), 0, 255})
		}
	}
	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, src, nil); err != nil {
		t.Fatal(err)
	}
	// APP1 little-endian TIFF: one SHORT orientation tag, value 6 (90° CW).
	exif := []byte{'E', 'x', 'i', 'f', 0, 0, 'I', 'I', 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0}
	segment := []byte{0xff, 0xe1, 0, byte(len(exif) + 2)}
	data := append(append(append([]byte{}, encoded.Bytes()[:2]...), segment...), exif...)
	data = append(data, encoded.Bytes()[2:]...)
	p, err := makeImagePreview(data, 512)
	if err != nil || p.originalWidth != 2 || p.originalHeight != 4 {
		t.Fatalf("orientation metadata: %+v %v", p, err)
	}
	got, _, err := image.Decode(bytes.NewReader(p.data))
	if err != nil || got.Bounds() != image.Rect(0, 0, 2, 4) {
		t.Fatal("EXIF orientation not applied")
	}
	for orientation := 1; orientation <= 8; orientation++ {
		got := orientPreview(src, orientation)
		if orientation >= 5 && got.Bounds() != image.Rect(0, 0, 2, 4) {
			t.Fatal("rotated bounds")
		}
	}
}
