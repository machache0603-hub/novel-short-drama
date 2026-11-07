package asset

import (
	"context"
	"crypto/sha256"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"backend/internal/pkg/ctxutil"
)

func TestVideoPosterExtractionWithFFmpeg(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("FFmpeg runtime is not installed")
	}
	if _, err := exec.LookPath("ffprobe"); err != nil {
		t.Skip("FFprobe runtime is not installed")
	}
	file := filepath.Join(t.TempDir(), "sample.mp4")
	cmd := exec.Command("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=640x360:r=2", "-t", "2", "-c:v", "mpeg4", "-y", file)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("fixture: %v %s", err, out)
	}
	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	svc := newTestService(t)
	items, err := svc.Upload(ctx, "", []UploadFile{{RelPath: "sample.mp4", Data: data}}, "")
	if err != nil {
		t.Fatal(err)
	}
	svc.derived = newDerivativeStore(t.TempDir())
	p, err := svc.Preview(ctx, items[0].ID, 256)
	if err != nil || p.mime != "image/jpeg" || len(p.data) == 0 || p.originalWidth != 640 || p.originalHeight != 360 {
		t.Fatalf("poster %v: %+v", err, p)
	}
	manifest, err := svc.MediaManifest(ctx, []string{items[0].ID})
	if err != nil || manifest.Assets[0].Duration < 1.9 || manifest.Assets[0].Duration > 2.1 {
		t.Fatalf("duration: %+v %v", manifest, err)
	}
	_, original, err := svc.File(ctx, items[0].ID)
	if err != nil || sha256.Sum256(original) != sha256.Sum256(data) {
		t.Fatal("poster altered original")
	}
}

func TestPersistentMediaPreviewVersionAndAuthorization(t *testing.T) {
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	svc := newTestService(t)
	svc.derived = newDerivativeStore(t.TempDir())
	original := previewTestPNG(t, 512, 256, false)
	items, err := svc.Upload(ctx, "", []UploadFile{{RelPath: "before.png", Data: original}}, "")
	if err != nil {
		t.Fatal(err)
	}
	id := items[0].ID
	first, err := svc.Preview(ctx, id, 256)
	if err != nil {
		t.Fatal(err)
	}
	manifest, err := svc.MediaManifest(ctx, []string{id})
	if err != nil || len(manifest.Assets) != 1 {
		t.Fatalf("manifest: %v %v", manifest, err)
	}
	version := manifest.Assets[0].Version
	// Metadata changes must retain both the persistent derivative and local key.
	entry, err := svc.repo.Get(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	entry.Path = "after.png"
	if err = svc.repo.UpdateMeta(ctx, id, entry.Path, entry.Tags); err != nil {
		t.Fatal(err)
	}
	restarted := newService(svc.repo)
	restarted.derived = svc.derived
	cached, err := restarted.Preview(ctx, id, 256)
	if err != nil || cached.etag != first.etag {
		t.Fatalf("rename/restart invalidated preview: %v", err)
	}
	renamed, _ := svc.MediaManifest(ctx, []string{id})
	if renamed.Assets[0].Version != version {
		t.Fatal("rename changed content version")
	}
	identity, err := svc.MediaIdentity(ctx, id)
	if err != nil || identity.SHA256 != fmt.Sprintf("%x", sha256.Sum256(original)) {
		t.Fatalf("identity: %v", err)
	}
	if err = svc.repo.UpdateContent(ctx, id, previewTestPNG(t, 256, 512, false)); err != nil {
		t.Fatal(err)
	}
	changed, _ := svc.MediaManifest(ctx, []string{id})
	if changed.Assets[0].Version == version {
		t.Fatal("replacement did not invalidate version")
	}
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2})
	denied, _ := svc.MediaManifest(other, []string{id})
	if len(denied.Assets) != 0 {
		t.Fatal("foreign asset in manifest")
	}
	if _, err = svc.Preview(other, id, 256); err == nil {
		t.Fatal("foreign owner read cached preview")
	}
	if err = svc.repo.Delete(ctx, id); err != nil {
		t.Fatal(err)
	}
	deleted, _ := svc.MediaManifest(ctx, []string{id})
	if len(deleted.Assets) != 0 {
		t.Fatal("deleted asset in manifest")
	}
	if _, err = restarted.Preview(ctx, id, 256); err == nil {
		t.Fatal("deleted asset read from disk cache")
	}
}
func TestMediaManifestAndRawIdentityHeaders(t *testing.T) {
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	svc := newTestService(t)
	items, err := svc.Upload(ctx, "", []UploadFile{{RelPath: "sample.png", Data: previewTestPNG(t, 16, 16, false)}}, "")
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("GET", "/api/assets/media-manifest?ids="+items[0].ID, nil).WithContext(ctx)
	w := httptest.NewRecorder()
	(&handler{svc: svc}).mediaManifest(w, r)
	if w.Code != 200 || w.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatalf("manifest response %v", w)
	}
	r = httptest.NewRequest("GET", "/raw", nil).WithContext(ctx)
	r.SetPathValue("id", items[0].ID)
	r.Header.Set("X-Media-Identity", "1")
	r.Header.Set("Range", "bytes=0-0")
	w = httptest.NewRecorder()
	(&handler{svc: svc}).raw(w, r)
	if w.Code != http.StatusPartialContent || len(w.Header().Get("X-Asset-SHA256")) != 64 || w.Header().Get("X-Asset-Version") == "" {
		t.Fatalf("download identity headers %v", w.Header())
	}
	if _, err = svc.MediaManifest(context.Background(), []string{items[0].ID}); err == nil {
		t.Fatal("anonymous manifest allowed")
	}
}
