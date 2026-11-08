package asset

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"os"
	"testing"
	"time"

	"backend/internal/pkg/ctxutil"
)

func TestLocalStreamIsFileAndRetainsVersionDuringReplacement(t *testing.T) {
	s := newTestService(t)
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "user"})
	items, err := s.Upload(ctx, "", []UploadFile{{RelPath: "clip.mp4", Data: []byte("original-video")}}, "rename")
	if err != nil {
		t.Fatal(err)
	}
	before, stream, digest, err := s.openRaw(ctx, items[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Close()
	if _, ok := stream.(*os.File); !ok {
		t.Fatalf("not streaming: %T", stream)
	}
	if digest != fmt.Sprintf("%x", sha256.Sum256([]byte("original-video"))) {
		t.Fatal(digest)
	}
	if err := s.repo.UpdateContent(ctx, items[0].ID, []byte("new-video")); err != nil {
		t.Fatal(err)
	}
	old, _ := io.ReadAll(stream)
	if string(old) != "original-video" {
		t.Fatal("in-flight reader observed overwritten bytes", string(old))
	}
	after, next, hash, err := s.openRaw(ctx, items[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	defer next.Close()
	data, _ := io.ReadAll(next)
	if string(data) != "new-video" || before.ContentVersion == after.ContentVersion || hash == digest {
		t.Fatal("stale version/hash")
	}
	repo := s.repo.(*fsRepository)
	info, _ := os.Stat(repo.metaPath())
	time.Sleep(20 * time.Millisecond)
	_, again, _, err := s.openRaw(ctx, items[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	again.Close()
	info2, _ := os.Stat(repo.metaPath())
	if !info.ModTime().Equal(info2.ModTime()) {
		t.Fatal("cached digest rewritten on every read")
	}
}
func TestUploadLockDoesNotBlockOtherOwnerReads(t *testing.T) {
	s := newTestService(t)
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2, Role: "user"})
	items, err := s.Upload(ctx, "", []UploadFile{{RelPath: "image.png", Data: []byte("image")}}, "rename")
	if err != nil {
		t.Fatal(err)
	}
	unlock := s.uploadLocks.Lock(1)
	defer unlock()
	done := make(chan error, 1)
	go func() {
		_, body, _, err := s.openRaw(ctx, items[0].ID)
		if body != nil {
			body.Close()
		}
		done <- err
	}()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(time.Second):
		t.Fatal("other tenant blocked")
	}
}
