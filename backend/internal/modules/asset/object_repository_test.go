package asset

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"backend/internal/pkg/ctxutil"
)

type testObjects struct {
	mu              sync.Mutex
	files           map[string][]byte
	ranges          [][2]int64
	putErr, readErr bool
	corrupt         bool
	identity        string
	beforePut       func()
}

func (s *testObjects) Identity() string {
	if s.identity != "" {
		return s.identity
	}
	return "test-region/test-bucket/aivideo"
}
func (*testObjects) Prefix() string { return "aivideo" }
func (s *testObjects) Put(ctx context.Context, key string, data []byte, _ string) error {
	if s.beforePut != nil {
		s.beforePut()
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.putErr {
		return errors.New("upload failed")
	}
	s.files[key] = bytes.Clone(data)
	if s.corrupt && len(data) > 0 {
		s.files[key][0] ^= 0xff
	}
	return ctx.Err()
}
func (s *testObjects) OpenRange(ctx context.Context, key string, offset, length int64) (io.ReadCloser, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.readErr {
		return nil, errors.New("upstream unavailable")
	}
	data, ok := s.files[key]
	if !ok {
		return nil, errors.New("missing object")
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if offset < 0 || length < 0 || offset+length > int64(len(data)) {
		return nil, errors.New("invalid range")
	}
	s.ranges = append(s.ranges, [2]int64{offset, length})
	return io.NopCloser(bytes.NewReader(data[offset : offset+length])), nil
}
func (s *testObjects) Delete(_ context.Context, key string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.files, key)
	return nil
}

func objectTestContext(owner int64) context.Context {
	return ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: owner, Role: "user"})
}
func newObjectTestModule(t *testing.T) (*Module, *testObjects, string) {
	t.Helper()
	root := t.TempDir()
	store := &testObjects{files: map[string][]byte{}}
	m, err := NewWithObjectStore(root, nil, store)
	if err != nil {
		t.Fatal(err)
	}
	m.svc.derived = nil // These tests exercise storage, not asynchronous ffprobe.
	return m, store, root
}
func uploadObjectTest(t *testing.T, m *Module, ctx context.Context, name string, data []byte) AssetDTO {
	t.Helper()
	items, err := m.svc.Upload(ctx, "", []UploadFile{{RelPath: name, Data: data}}, "")
	if err != nil {
		t.Fatal(err)
	}
	return items[0]
}

func TestObjectStorageLifecycleAndRestart(t *testing.T) {
	m, store, root := newObjectTestModule(t)
	ctx := objectTestContext(1)
	first := uploadObjectTest(t, m, ctx, "场景/营地.png", []byte("image-one"))
	if first.ContentVersion != "0" {
		t.Fatalf("upload returned stale version: %s", first.ContentVersion)
	}
	if _, err := os.Stat(filepath.Join(root, "场景", "营地.png")); !os.IsNotExist(err) {
		t.Fatal("new bodies must only be stored in OSS")
	}
	mark, err := m.svc.MarkDownloaded(ctx, first.ID, DownloadMarkReq{Version: first.ContentVersion, Status: "saved"})
	if err != nil || mark.Status != "saved" {
		t.Fatal(err)
	}
	updated := uploadObjectTest(t, m, ctx, "场景/营地.png", []byte("image-two"))
	if updated.ID != first.ID || updated.ContentVersion == first.ContentVersion {
		t.Fatal("overwrite must keep ID and change version")
	}
	marks, _ := m.svc.DownloadStates(ctx)
	if len(marks) != 0 {
		t.Fatal("old download mark survived overwrite")
	}
	if _, err := m.svc.Update(ctx, first.ID, UpdateReq{Name: "营地新名.png", Tags: []string{"场景"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := m.svc.RenameDir(ctx, "场景", "参考场景"); err != nil {
		t.Fatal(err)
	}
	m2, err := NewWithObjectStore(root, nil, store)
	if err != nil {
		t.Fatal(err)
	}
	dto, data, err := m2.svc.File(ctx, first.ID)
	if err != nil || string(data) != "image-two" || dto.ContentVersion != updated.ContentVersion || dto.Name != "营地新名.png" {
		t.Fatalf("restart lost asset: %+v %q %v", dto, data, err)
	}
	if _, err := New(root, nil); err == nil {
		t.Fatal("local mode must reject an authoritative OSS catalog")
	}
	store.identity = "other-bucket"
	if _, err := NewWithObjectStore(root, nil, store); err == nil {
		t.Fatal("wrong Bucket accepted")
	}
	store.identity = ""
	if err := m2.svc.DeleteDir(ctx, "参考场景"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := m2.svc.File(ctx, first.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("deleted asset resurrected", err)
	}
}

func TestObjectStorageAuthorizationAndRange(t *testing.T) {
	m, store, _ := newObjectTestModule(t)
	ctx := objectTestContext(1)
	data := bytes.Repeat([]byte("0123456789"), 10000)
	item := uploadObjectTest(t, m, ctx, "成片.mp4", data)
	for _, tc := range []struct {
		method, rangeValue string
		status             int
		start, end         int64
	}{
		{"GET", "bytes=12-31", 206, 12, 32}, {"GET", "bytes=-10", 206, 99990, 100000},
		{"GET", "bytes=99990-", 206, 99990, 100000}, {"HEAD", "", 200, 0, 0},
		{"GET", "bytes=100001-", 416, 0, 0},
	} {
		store.ranges = nil
		req := httptest.NewRequest(tc.method, "/api/assets/"+item.ID+"/raw", nil).WithContext(ctx)
		req.SetPathValue("id", item.ID)
		req.Header.Set("Range", tc.rangeValue)
		req.Header.Set("X-Media-Identity", "1")
		rec := httptest.NewRecorder()
		m.h.raw(rec, req)
		if rec.Code != tc.status {
			t.Fatalf("%s => %d", tc.rangeValue, rec.Code)
		}
		if tc.status == 206 {
			if !bytes.Equal(rec.Body.Bytes(), data[tc.start:tc.end]) {
				t.Fatal("incorrect partial bytes")
			}
			if len(store.ranges) != 1 || store.ranges[0] != [2]int64{tc.start, tc.end - tc.start} {
				t.Fatalf("downloaded more than requested: %v", store.ranges)
			}
		} else if len(store.ranges) != 0 {
			t.Fatal("HEAD/invalid range read OSS bytes")
		}
		if rec.Header().Get("X-Asset-SHA256") == "" || rec.Header().Get("X-Asset-Version") != item.ContentVersion {
			t.Fatal("missing stable identity")
		}
	}
	store.ranges = nil
	if _, err := m.svc.MediaIdentity(ctx, item.ID); err != nil {
		t.Fatal(err)
	}
	if len(store.ranges) != 0 {
		t.Fatal("identity should not download the asset")
	}
	for _, denied := range []context.Context{objectTestContext(2), context.Background()} {
		if _, _, err := m.svc.File(denied, item.ID); err == nil {
			t.Fatal("cross-user read allowed")
		}
		if err := m.svc.Delete(denied, item.ID); err == nil {
			t.Fatal("cross-user deletion allowed")
		}
	}
	if len(store.ranges) != 0 {
		t.Fatal("unauthorized request touched OSS")
	}
}

type failingCatalog struct {
	catalogStore
	failIn int
}

func (s *failingCatalog) Save(ctx context.Context, owner int64, c objectCatalog, version int64) error {
	s.failIn--
	if s.failIn == 0 {
		return errors.New("metadata disk unavailable")
	}
	return s.catalogStore.Save(ctx, owner, c, version)
}

func TestObjectStorageFailureKeepsPreviousVersion(t *testing.T) {
	m, store, _ := newObjectTestModule(t)
	ctx := objectTestContext(1)
	item := uploadObjectTest(t, m, ctx, "file.txt", []byte("original"))
	r := m.svc.repo.(*objectRepository)
	store.putErr = true
	if err := r.UpdateContent(ctx, item.ID, []byte("failed upload")); err == nil {
		t.Fatal("upload error swallowed")
	}
	store.putErr = false
	r.catalogs = &failingCatalog{catalogStore: r.catalogs, failIn: 2} // intent succeeds; commit fails
	if err := r.UpdateContent(ctx, item.ID, []byte("failed commit")); err == nil {
		t.Fatal("metadata error swallowed")
	}
	dto, body, err := m.svc.File(ctx, item.ID)
	if err != nil || string(body) != "original" || dto.ContentVersion != item.ContentVersion {
		t.Fatal("failed update damaged original", err)
	}
	c, _ := r.snapshot(ctx)
	if len(c.Garbage) != 2 {
		t.Fatalf("lost durable cleanup intents: %d", len(c.Garbage))
	}
	store.readErr = true
	if _, _, err := m.svc.File(ctx, item.ID); err == nil {
		t.Fatal("OSS failure must not fall back to old local bytes")
	}
	req := httptest.NewRequest("GET", "/raw", nil).WithContext(ctx)
	req.SetPathValue("id", item.ID)
	rec := httptest.NewRecorder()
	m.h.raw(rec, req)
	if rec.Code != 500 {
		t.Fatal("unavailable OSS returned successful empty body")
	}
	store.readErr = false
	if err := r.cleanup(ctx, time.Now().Add(25*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if len(store.files) != 1 {
		t.Fatal("cleanup removed active object or retained orphan")
	}
}

func TestObjectMigrationPreservesReferencesAndDoesNotResurrect(t *testing.T) {
	root := t.TempDir()
	ctx := objectTestContext(1)
	legacy, err := New(root, nil)
	if err != nil {
		t.Fatal(err)
	}
	item := uploadObjectTest(t, legacy, ctx, "refs/source.png", []byte("source image"))
	if _, err := legacy.svc.MarkDownloaded(ctx, item.ID, DownloadMarkReq{Version: item.ContentVersion, Status: "saved"}); err != nil {
		t.Fatal(err)
	}
	store := &testObjects{files: map[string][]byte{}}
	m, err := NewWithObjectStore(root, nil, store)
	if err != nil {
		t.Fatal(err)
	}
	r := m.svc.repo.(*objectRepository)
	entry, err := r.entry(ctx, item.ID)
	if err != nil {
		t.Fatal(err)
	}
	store.corrupt = true
	if err := r.migrateOne(ctx, entry); err == nil {
		t.Fatal("corrupt migration accepted")
	}
	before, _ := r.entry(ctx, item.ID)
	if before.Key != "" {
		t.Fatal("failed verification changed authority")
	}
	store.corrupt = false
	if err := r.migrateOne(ctx, entry); err != nil {
		t.Fatal(err)
	}
	dto, body, err := m.svc.File(ctx, item.ID)
	if err != nil || string(body) != "source image" || dto.ContentVersion != item.ContentVersion {
		t.Fatal("migration changed identity", err)
	}
	marks, _ := m.svc.DownloadStates(ctx)
	if len(marks) != 1 || marks[0].Version != item.ContentVersion {
		t.Fatal("migration lost download state")
	}
	if err := m.svc.Delete(ctx, item.ID); err != nil {
		t.Fatal(err)
	}
	if original, err := os.ReadFile(filepath.Join(root, "refs", "source.png")); err != nil || string(original) != "source image" {
		t.Fatal("migration/deletion touched local backup")
	}
	m, err = NewWithObjectStore(root, nil, store)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := m.svc.File(ctx, item.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("deleted migrated file resurrected", err)
	}
}

func TestObjectMetadataStaysResponsiveAndConcurrentDeleteWins(t *testing.T) {
	m, store, _ := newObjectTestModule(t)
	ctx := objectTestContext(1)
	item := uploadObjectTest(t, m, ctx, "file.txt", []byte("original"))
	started, release := make(chan struct{}), make(chan struct{})
	store.beforePut = func() { close(started); <-release }
	done := make(chan error, 1)
	go func() { done <- m.svc.repo.UpdateContent(ctx, item.ID, []byte("replacement")) }()
	<-started
	if _, err := m.svc.repo.All(ctx); err != nil {
		t.Fatal(err)
	}
	if err := m.svc.repo.Delete(ctx, item.ID); err != nil {
		t.Fatal(err)
	}
	close(release)
	if err := <-done; !errors.Is(err, ErrNotFound) {
		t.Fatal("late upload resurrected deleted asset", err)
	}
}

func TestObjectCatalogOwnerAndCorruptionGuards(t *testing.T) {
	m, store, root := newObjectTestModule(t)
	ctx := objectTestContext(1)
	item := uploadObjectTest(t, m, ctx, "file.txt", []byte("original"))
	r := m.svc.repo.(*objectRepository)
	if err := r.mutate(ctx, func(c *objectCatalog) error {
		e := c.Entries[item.ID]
		e.Key = strings.Replace(e.Key, "/1/", "/2/", 1)
		c.Entries[item.ID] = e
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := m.svc.File(ctx, item.ID); err == nil {
		t.Fatal("foreign object key accepted")
	}
	if err := os.WriteFile(filepath.Join(root, ".oss-assets-v1", "1.json"), []byte("{broken"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := NewWithObjectStore(root, nil, store); err == nil {
		t.Fatal("corrupt catalog fell back to stale assets")
	}
}
