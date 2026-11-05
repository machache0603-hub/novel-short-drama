package asset

import (
	"backend/internal/pkg/ctxutil"
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
)

func testDownloadLifecycle(t *testing.T, repo Repository) {
	t.Helper()
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 7})
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 8})
	svc := newService(repo)
	files, err := svc.Upload(ctx, "", []UploadFile{{RelPath: "张三.png", Data: []byte("original image")}}, "")
	if err != nil {
		t.Fatal(err)
	}
	id := files[0].ID
	original, _, err := svc.File(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := svc.DownloadStates(ctx); err != nil || len(got) != 0 {
		t.Fatal(got, err)
	}
	// Viewing, probing and downloading bytes cannot claim that a browser saved them.
	req := httptest.NewRequest("GET", "/api/assets/"+id+"/raw?download=1", nil).WithContext(ctx)
	req.SetPathValue("id", id)
	response := httptest.NewRecorder()
	(&handler{svc: svc}).raw(response, req)
	if response.Code != http.StatusOK || response.Header().Get("X-Asset-Version") != original.ContentVersion {
		t.Fatal(response.Code, response.Header())
	}
	if got, _ := svc.DownloadStates(ctx); len(got) != 0 {
		t.Fatal("raw read marked downloaded")
	}
	browser := DownloadMarkReq{Version: original.ContentVersion, Status: "browser"}
	if _, err := svc.MarkDownloaded(other, id, browser); err == nil {
		t.Fatal("cross-owner mark accepted")
	}
	if _, err := svc.MarkDownloaded(context.Background(), id, browser); !errors.Is(err, ErrUnauthorized) {
		t.Fatal(err)
	}
	if _, err := svc.MarkDownloaded(ctx, id, DownloadMarkReq{Version: original.ContentVersion, Status: "arbitrary"}); err == nil {
		t.Fatal("invalid state accepted")
	}
	if got, err := svc.MarkDownloaded(ctx, id, browser); err != nil || got.Status != "browser" {
		t.Fatal(got, err)
	}
	var wg sync.WaitGroup
	for i := range 10 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			req := browser
			if i%2 == 0 {
				req.Status = "saved"
			}
			if _, err := svc.MarkDownloaded(ctx, id, req); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	marks, err := svc.DownloadStates(ctx)
	if err != nil || len(marks) != 1 || marks[0].Status != "saved" {
		t.Fatal(marks, err)
	}
	if got, _ := svc.DownloadStates(other); len(got) != 0 {
		t.Fatal("other account saw download")
	}
	if _, err := svc.Update(ctx, id, UpdateReq{Name: "改名.png", Tags: []string{"人物"}}); err != nil {
		t.Fatal(err)
	}
	marks, err = svc.DownloadStates(ctx)
	if err != nil || len(marks) != 1 || marks[0].Status != "saved" {
		t.Fatal("rename lost marker", marks, err)
	}
	copy, err := svc.Copy(ctx, id, "")
	if err != nil {
		t.Fatal(err)
	}
	if copy.ID == id {
		t.Fatal("copy must have new identity")
	}
	if marks, _ := svc.DownloadStates(ctx); len(marks) != 1 {
		t.Fatal("new copy inherited download")
	}
	if _, err := svc.Upload(ctx, "", []UploadFile{{RelPath: "改名.png", Data: []byte("replacement image")}}, ""); err != nil {
		t.Fatal(err)
	}
	if got, _ := svc.DownloadStates(ctx); len(got) != 0 {
		t.Fatal("new content inherited old download")
	}
	if _, err := svc.MarkDownloaded(ctx, id, browser); err == nil {
		t.Fatal("stale download marked replacement")
	}
	current, _, err := svc.File(ctx, id)
	if err != nil || current.ContentVersion == original.ContentVersion {
		t.Fatal(current, err)
	}
	if _, err := svc.MarkDownloaded(ctx, id, DownloadMarkReq{Version: current.ContentVersion, Status: "saved"}); err != nil {
		t.Fatal(err)
	}
	if err := svc.Delete(ctx, id); err != nil {
		t.Fatal(err)
	}
	if got, _ := svc.DownloadStates(ctx); len(got) != 0 {
		t.Fatal("deleted asset still marked")
	}
}
func TestDownloadStateLifecycleFS(t *testing.T) {
	repo, err := newFSRepository(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	testDownloadLifecycle(t, repo)
}
func TestDownloadStateSurvivesReload(t *testing.T) {
	root := t.TempDir()
	repo, err := newFSRepository(root)
	if err != nil {
		t.Fatal(err)
	}
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 7})
	svc := newService(repo)
	files, err := svc.Upload(ctx, "", []UploadFile{{RelPath: "人物.png", Data: []byte("image")}}, "")
	if err != nil {
		t.Fatal(err)
	}
	asset, _, _ := svc.File(ctx, files[0].ID)
	mark, err := svc.MarkDownloaded(ctx, asset.ID, DownloadMarkReq{Version: asset.ContentVersion, Status: "saved"})
	if err != nil {
		t.Fatal(err)
	}
	restored, err := newFSRepository(root)
	if err != nil {
		t.Fatal(err)
	}
	got, err := newService(restored).DownloadStates(ctx)
	if err != nil || len(got) != 1 || got[0] != mark {
		t.Fatal(got, err)
	}
}
