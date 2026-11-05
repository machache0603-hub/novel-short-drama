package videoapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"backend/internal/pkg/ctxutil"
)

type fakeEngine struct {
	prepares         atomic.Int32
	runs             atomic.Int32
	releases         atomic.Int32
	mu               sync.Mutex
	routes           []string
	taskIDs          []string
	gate             chan struct{}
	fail             error
	claimProbe       chan struct{}
	startProcessing  chan struct{}
	processing       chan struct{}
	finishProcessing chan struct{}
}

func (f *fakeEngine) Routes(context.Context) ([]Route, error) {
	return []Route{
		{Ref: "route-A", Name: "Seedance 原线路", Model: "seedance-2.0-fast", Capabilities: json.RawMessage(`[{"id":"text","durations":[5,10,15]}]`)},
		{Ref: "route-B", Name: "Seedance 新线路", Model: "seedance-2.0-fast"},
	}, nil
}
func (f *fakeEngine) Prepare(_ context.Context, ref string, req Request) (Prepared, error) {
	f.prepares.Add(1)
	f.mu.Lock()
	f.routes = append(f.routes, ref)
	f.taskIDs = append(f.taskIDs, req.TaskID)
	f.mu.Unlock()
	return Prepared{
		Run: func(ctx context.Context, notify func(string)) (Result, error) {
			f.runs.Add(1)
			if f.claimProbe != nil {
				close(f.claimProbe)
				select {
				case <-f.startProcessing:
				case <-ctx.Done():
					return Result{}, ctx.Err()
				}
				notify("in_progress")
				close(f.processing)
				select {
				case <-f.finishProcessing:
				case <-ctx.Done():
					return Result{}, ctx.Err()
				}
				return Result{AssetID: "as_result", Mime: "video/mp4", Name: "result.mp4"}, nil
			}
			notify("queued")
			if f.gate != nil {
				select {
				case <-f.gate:
				case <-ctx.Done():
					return Result{}, ctx.Err()
				}
			}
			notify("in_progress")
			if f.fail != nil {
				return Result{}, f.fail
			}
			return Result{AssetID: "as_result", Mime: "video/mp4", Name: "result.mp4"}, nil
		},
		Release: func() { f.releases.Add(1) },
	}, nil
}

type fakeUsers struct {
	mu       sync.Mutex
	disabled map[int64]bool
}

func (f *fakeUsers) CheckUser(_ context.Context, id int64) (ctxutil.User, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if id <= 0 || f.disabled[id] {
		return ctxutil.User{}, errors.New("unavailable")
	}
	return ctxutil.User{ID: id, Name: "test", Role: "user"}, nil
}

type fakeAssets struct {
	mu      sync.Mutex
	readers []int64
}

func (f *fakeAssets) Upload(ctx context.Context, name, mime string, data []byte) (Asset, error) {
	user, _ := ctxutil.CurrentUser(ctx)
	if user.ID <= 0 {
		return Asset{}, errors.New("no owner")
	}
	return Asset{ID: "as_uploaded", Name: name, Mime: mime}, nil
}
func (f *fakeAssets) File(ctx context.Context, id string) (Asset, []byte, error) {
	user, _ := ctxutil.CurrentUser(ctx)
	f.mu.Lock()
	f.readers = append(f.readers, user.ID)
	f.mu.Unlock()
	return Asset{ID: id, Name: "result.mp4", Mime: "video/mp4"}, []byte("0123456789"), nil
}

type fixture struct {
	module *Module
	engine *fakeEngine
	users  *fakeUsers
	assets *fakeAssets
	mux    *http.ServeMux
	dir    string
	key    Key
	secret string
}

func newFixture(t *testing.T, engine *fakeEngine) *fixture {
	t.Helper()
	users := &fakeUsers{disabled: map[int64]bool{}}
	assets := &fakeAssets{}
	dir := t.TempDir()
	m, err := New(dir, nil, engine, users, assets, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	m.Start(context.Background())
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := m.Close(ctx); err != nil {
			t.Error(err)
		}
	})
	alias := Alias{ID: "seedance-fast", Name: "稳定模型", RouteRef: "route-A", Enabled: true}
	if err := m.repo.access(context.Background(), true, func(s *state) error { s.Aliases[alias.ID] = alias; return nil }); err != nil {
		t.Fatal(err)
	}
	key, secret, err := m.createKey(context.Background(), "integration", 1)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	m.RegisterRoutes(mux, mux)
	return &fixture{module: m, engine: engine, users: users, assets: assets, mux: mux, dir: dir, key: key, secret: secret}
}
func call(f *fixture, method, path, secret, idem, body string, admin bool) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	if secret != "" {
		r.Header.Set("Authorization", "Bearer "+secret)
	}
	if idem != "" {
		r.Header.Set("Idempotency-Key", idem)
	}
	if admin {
		r = r.WithContext(ctxutil.WithCurrentUser(r.Context(), ctxutil.User{ID: 99, Role: "admin"}))
	}
	w := httptest.NewRecorder()
	f.mux.ServeHTTP(w, r)
	return w
}
func acceptedTask(t *testing.T, response *httptest.ResponseRecorder) Task {
	t.Helper()
	if response.Code != 202 {
		t.Fatalf("submit status %d: %s", response.Code, response.Body.String())
	}
	var task Task
	if err := json.Unmarshal(response.Body.Bytes(), &task); err != nil {
		t.Fatal(err)
	}
	return task
}
func awaitStatus(t *testing.T, f *fixture, id, status string) taskRecord {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		task, err := f.module.lookupTask(context.Background(), 1, id)
		if err == nil && task.Status == status {
			return task
		}
		time.Sleep(5 * time.Millisecond)
	}
	task, _ := f.module.lookupTask(context.Background(), 1, id)
	t.Fatalf("task did not reach %s: %#v", status, task.Task)
	return taskRecord{}
}

const requestBody = `{"model":"seedance-fast","prompt":"一只猫","duration":5}`

func TestIdempotencySurvivesRouteRemapAndDisable(t *testing.T) {
	f := newFixture(t, &fakeEngine{gate: make(chan struct{})})
	first := acceptedTask(t, call(f, "POST", "/v1/videos", f.secret, "job-1", requestBody, false))
	_, err := f.module.saveAlias(context.Background(), "seedance-fast", aliasInput{Name: "替换", RouteRef: "route-B", Enabled: false}, false)
	if err != nil {
		t.Fatal(err)
	}
	second := acceptedTask(t, call(f, "POST", "/v1/videos", f.secret, "job-1", requestBody, false))
	if first.ID != second.ID || f.engine.prepares.Load() != 1 {
		t.Fatal("idempotency must return original task without a second Prepare")
	}
	conflict := call(f, "POST", "/v1/videos", f.secret, "job-1", strings.Replace(requestBody, "一只猫", "一只狗", 1), false)
	if conflict.Code != 409 {
		t.Fatalf("want conflict, got %d", conflict.Code)
	}
	newDisabled := call(f, "POST", "/v1/videos", f.secret, "job-2", requestBody, false)
	if newDisabled.Code != 404 {
		t.Fatalf("disabled alias accepted: %d", newDisabled.Code)
	}
	_, err = f.module.saveAlias(context.Background(), "seedance-fast", aliasInput{Name: "替换", RouteRef: "route-B", Enabled: true}, false)
	if err != nil {
		t.Fatal(err)
	}
	third := acceptedTask(t, call(f, "POST", "/v1/videos", f.secret, "job-2", requestBody, false))
	close(f.engine.gate)
	awaitStatus(t, f, first.ID, "completed")
	awaitStatus(t, f, third.ID, "completed")
	f.engine.mu.Lock()
	defer f.engine.mu.Unlock()
	if fmt.Sprint(f.engine.routes) != "[route-A route-B]" || f.engine.taskIDs[0] != first.ID {
		t.Fatalf("routing snapshot lost: %v", f.engine.routes)
	}
}

func TestConcurrentDuplicateOnlyRunsOnce(t *testing.T) {
	f := newFixture(t, &fakeEngine{gate: make(chan struct{})})
	const count = 20
	responses := make(chan *httptest.ResponseRecorder, count)
	var wg sync.WaitGroup
	for i := 0; i < count; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			responses <- call(f, "POST", "/v1/videos", f.secret, "same-key", requestBody, false)
		}()
	}
	wg.Wait()
	close(responses)
	id := ""
	for response := range responses {
		task := acceptedTask(t, response)
		if id != "" && id != task.ID {
			t.Fatal("duplicate task IDs")
		}
		id = task.ID
	}
	close(f.engine.gate)
	awaitStatus(t, f, id, "completed")
	if f.engine.runs.Load() != 1 || f.engine.prepares.Load() != 1 {
		t.Fatalf("ran %d / prepared %d times", f.engine.runs.Load(), f.engine.prepares.Load())
	}
	deadline := time.Now().Add(time.Second)
	for f.engine.releases.Load() < f.engine.prepares.Load() && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if f.engine.releases.Load() != f.engine.prepares.Load() {
		t.Fatal("discarded snapshots leaked")
	}
}

func TestOwnershipRevocationAndDisabledUser(t *testing.T) {
	f := newFixture(t, &fakeEngine{})
	task := acceptedTask(t, call(f, "POST", "/v1/videos", f.secret, "owned", requestBody, false))
	awaitStatus(t, f, task.ID, "completed")
	_, otherSecret, err := f.module.createKey(context.Background(), "other", 2)
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/v1/videos/" + task.ID, "/v1/videos/" + task.ID + "/content"} {
		if got := call(f, "GET", path, otherSecret, "", "", false); got.Code != 404 {
			t.Fatalf("cross owner task leak %d", got.Code)
		}
	}
	revoke := call(f, "DELETE", "/api/admin/video-api/keys/"+f.key.ID, "", "", "", true)
	if revoke.Code != 200 {
		t.Fatal(revoke.Body.String())
	}
	if got := call(f, "GET", "/v1/models", f.secret, "", "", false); got.Code != 401 {
		t.Fatal("revoked API key accepted")
	}
	f.users.mu.Lock()
	f.users.disabled[2] = true
	f.users.mu.Unlock()
	if got := call(f, "GET", "/v1/models", otherSecret, "", "", false); got.Code != 403 {
		t.Fatal("disabled account accepted")
	}
	if got := call(f, "GET", "/api/admin/video-api/keys", otherSecret, "", "", false); got.Code != 403 {
		t.Fatal("ordinary API key granted admin access")
	}
}

func TestContentRangeAndPublicModelRedaction(t *testing.T) {
	f := newFixture(t, &fakeEngine{})
	models := call(f, "GET", "/v1/models", f.secret, "", "", false)
	if models.Code != 200 || strings.Contains(models.Body.String(), "route-A") || strings.Contains(models.Body.String(), "routeRef") {
		t.Fatal("public models exposed internal routes")
	}
	task := acceptedTask(t, call(f, "POST", "/v1/videos", f.secret, "range", requestBody, false))
	awaitStatus(t, f, task.ID, "completed")
	r := httptest.NewRequest("GET", "/v1/videos/"+task.ID+"/content", nil)
	r.Header.Set("Authorization", "Bearer "+f.secret)
	r.Header.Set("Range", "bytes=2-5")
	w := httptest.NewRecorder()
	f.mux.ServeHTTP(w, r)
	if w.Code != 206 || w.Body.String() != "2345" || w.Header().Get("Content-Range") != "bytes 2-5/10" {
		t.Fatalf("Range not supported: %d %s", w.Code, w.Body.String())
	}
	f.assets.mu.Lock()
	defer f.assets.mu.Unlock()
	if fmt.Sprint(f.assets.readers) != "[1]" {
		t.Fatal("content asset access lost owner")
	}
}

func TestStrictValidationAndNoUpstreamLeak(t *testing.T) {
	f := newFixture(t, &fakeEngine{fail: errors.New("sk-secret https://upstream.test/private?token=secret")})
	bad := []string{
		`{"model":"seedance-fast","prompt":"cat","unknown":1}`,
		`{"model":"seedance-fast","prompt":"cat","duration":1.5}`,
		`{"model":"seedance-fast","prompt":"cat","duration":"5"}`,
		`{"model":"seedance-fast","prompt":"cat","media":[{"type":"reference_image","url":"https://127.0.0.1/private"}]}`,
		`{"model":"seedance-fast","prompt":"cat","media":[{"type":"reference_image","url":"https://user:pass@cdn.test/p.png"}]}`,
		`{"model":"seedance-fast","prompt":"cat","media":[{"type":"reference_audio","url":"https://cdn.test/p.mp3","file_id":"as_x"}]}`,
		`{"model":"seedance-fast","prompt":"cat","media":[{"type":"last_frame","url":"https://cdn.test/p.png"}]}`,
		`{"model":"seedance-fast","prompt":"cat","mode":"edit"}`,
		requestBody + `{}`,
		`{"model":"seedance-fast","prompt":"` + strings.Repeat("x", 140000) + `"}`,
	}
	for _, body := range bad {
		w := call(f, "POST", "/v1/videos", f.secret, "bad", body, false)
		if w.Code != 400 {
			t.Errorf("bad body accepted with %d", w.Code)
		}
	}
	if f.engine.prepares.Load() != 0 {
		t.Fatal("invalid body reached engine")
	}
	task := acceptedTask(t, call(f, "POST", "/v1/videos", f.secret, "safe-errors", requestBody, false))
	awaitStatus(t, f, task.ID, "failed")
	w := call(f, "GET", "/v1/videos/"+task.ID, f.secret, "", "", false)
	if strings.Contains(w.Body.String(), "sk-secret") || strings.Contains(w.Body.String(), "upstream.test") {
		t.Fatal("upstream private error leaked")
	}
}

func TestRestartDoesNotResubmitUnfinishedTasks(t *testing.T) {
	f := newFixture(t, &fakeEngine{gate: make(chan struct{})})
	task := acceptedTask(t, call(f, "POST", "/v1/videos", f.secret, "restart", requestBody, false))
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := f.module.Close(ctx); err != nil {
		t.Fatal(err)
	}
	// Simulate a crash before a queued state was finalized.
	if err := f.module.repo.access(context.Background(), true, func(s *state) error {
		record := s.Tasks[task.ID]
		record.Status = "queued"
		s.Tasks[task.ID] = record
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	nextEngine := &fakeEngine{}
	reopened, err := New(f.dir, nil, nextEngine, f.users, f.assets, nil)
	if err != nil {
		t.Fatal(err)
	}
	reopened.Start(context.Background())
	defer reopened.Close(context.Background())
	old, err := reopened.lookupTask(context.Background(), 1, task.ID)
	if err != nil || old.Status != "interrupted" {
		t.Fatalf("restart lost task: %#v %v", old, err)
	}
	req := Request{Model: "seedance-fast", Prompt: "一只猫", Duration: 5}
	same, err := reopened.createTask(ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1}), f.key, "restart", req)
	if err != nil || same.ID != task.ID || nextEngine.prepares.Load() != 0 || nextEngine.runs.Load() != 0 {
		t.Fatal("restart resubmitted or lost idempotency")
	}
	data, err := os.ReadFile(filepath.Join(f.dir, "video-api.json"))
	if err != nil || bytes.Contains(data, []byte(f.secret)) {
		t.Fatal("plaintext API key persisted")
	}
}

func TestPendingQueueAndShutdownLimits(t *testing.T) {
	f := newFixture(t, &fakeEngine{})
	if err := f.module.repo.access(context.Background(), true, func(s *state) error {
		for i := 0; i < maxOwnerPending; i++ {
			id := fmt.Sprint("pending", i)
			s.Tasks[id] = taskRecord{Task: Task{ID: id, Status: "queued"}, OwnerID: 1}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	w := call(f, "POST", "/v1/videos", f.secret, "overflow", requestBody, false)
	if w.Code != 429 || f.engine.prepares.Load() != 0 {
		t.Fatal("per-owner queue is not bounded")
	}
	if err := f.module.repo.access(context.Background(), true, func(s *state) error { s.Tasks = map[string]taskRecord{}; return nil }); err != nil {
		t.Fatal(err)
	}
	if err := f.module.Close(context.Background()); err != nil {
		t.Fatal(err)
	}
	w = call(f, "POST", "/v1/videos", f.secret, "closed", requestBody, false)
	if w.Code != 503 || f.engine.runs.Load() != 0 || f.engine.releases.Load() != 1 {
		t.Fatal("closing service accepted or leaked queued work")
	}
}

func TestAdminSyncOnlyAddsAndSecretShownOnce(t *testing.T) {
	f := newFixture(t, &fakeEngine{})
	w := call(f, "POST", "/api/admin/video-api/models/sync", "", "", "", true)
	if w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	_, err := f.module.saveAlias(context.Background(), "seedance-fast", aliasInput{Name: "保存的映射", RouteRef: "route-B", Enabled: false}, false)
	if err != nil {
		t.Fatal(err)
	}
	w = call(f, "POST", "/api/admin/video-api/models/sync", "", "", "", true)
	if w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	_ = f.module.repo.access(context.Background(), false, func(s *state) error {
		got := s.Aliases["seedance-fast"]
		if got.Enabled || got.RouteRef != "route-B" || got.Name != "保存的映射" {
			t.Error("sync changed existing alias")
		}
		return nil
	})
	list := call(f, "GET", "/api/admin/video-api/keys", "", "", "", true)
	if list.Code != 200 || strings.Contains(list.Body.String(), f.secret) || strings.Contains(list.Body.String(), `"hash"`) {
		t.Fatal("key listing leaked secret or hash")
	}
	w = call(f, "PUT", "/api/admin/video-api/models/seedance-fast", "", "", `{"id":"different","name":"new","routeRef":"route-A","enabled":true}`, true)
	if w.Code != 400 {
		t.Fatal("alias ID mutated")
	}
}

func TestUploadAuthenticationAndFileResponse(t *testing.T) {
	f := newFixture(t, &fakeEngine{})
	buf := &bytes.Buffer{}
	writer := multipart.NewWriter(buf)
	part, err := writer.CreateFormFile("file", "tiny.png")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = part.Write([]byte("\x89PNG\r\n\x1a\n" + strings.Repeat("\x00", 40)))
	_ = writer.Close()
	r := httptest.NewRequest("POST", "/v1/uploads", bytes.NewReader(buf.Bytes()))
	r.Header.Set("Authorization", "Bearer "+f.secret)
	r.Header.Set("Content-Type", writer.FormDataContentType())
	w := httptest.NewRecorder()
	f.mux.ServeHTTP(w, r)
	if w.Code != 201 || !strings.Contains(w.Body.String(), `"id":"as_uploaded"`) || strings.Contains(w.Body.String(), `"url"`) {
		t.Fatalf("upload did not return private owned ID: %d %s", w.Code, w.Body.String())
	}
	if w := call(f, "POST", "/v1/uploads", "", "", "", false); w.Code != 401 {
		t.Fatal("unauthenticated upload accepted")
	}
}

func TestAmbiguousUpstreamResultStaysInterrupted(t *testing.T) {
	f := newFixture(t, &fakeEngine{fail: &Error{Code: "task_interrupted", Status: 502, Message: "上游任务需核对"}})
	task := acceptedTask(t, call(f, "POST", "/v1/videos", f.secret, "uncertain", requestBody, false))
	record := awaitStatus(t, f, task.ID, "interrupted")
	if record.Error == nil || record.Error.Code != "processing_interrupted" {
		t.Fatal("ambiguous outcome was not explicitly interrupted")
	}
}

func TestUploadSniffSupportsHeaderlessMP3AndMOV(t *testing.T) {
	tests := []struct {
		data []byte
		want string
	}{
		{[]byte{0xff, 0xfb, 0x90, 0x64}, "audio/mpeg"},
		{[]byte("\x00\x00\x00\x18ftypqt  \x00\x00\x00\x00"), "video/quicktime"},
		{[]byte("<html>fake.mp4</html>"), ""},
		{[]byte("\x7fELF" + strings.Repeat("\x00", 40)), ""},
	}
	for _, test := range tests {
		got, _ := uploadMediaType(test.data)
		if got != test.want {
			t.Errorf("got %q want %q", got, test.want)
		}
	}
}

func TestOnlyOneDispatcherCanOpenFilesystemStore(t *testing.T) {
	f := newFixture(t, &fakeEngine{})
	second, err := New(f.dir, nil, &fakeEngine{}, f.users, f.assets, nil)
	if err == nil {
		_ = second.Close(context.Background())
		t.Fatal("concurrent dispatcher opened the same storage")
	}
	if err := f.module.Close(context.Background()); err != nil {
		t.Fatal(err)
	}
	second, err = New(f.dir, nil, &fakeEngine{}, f.users, f.assets, nil)
	if err != nil {
		t.Fatalf("closed process retained lock: %v", err)
	}
	_ = second.Close(context.Background())
}

func TestClaimRemainsQueuedUntilEngineGetsExecutionSlot(t *testing.T) {
	engine := &fakeEngine{
		claimProbe: make(chan struct{}), startProcessing: make(chan struct{}),
		processing: make(chan struct{}), finishProcessing: make(chan struct{}),
	}
	f := newFixture(t, engine)
	task := acceptedTask(t, call(f, "POST", "/v1/videos", f.secret, "waiting-user-slot", requestBody, false))
	select {
	case <-engine.claimProbe:
	case <-time.After(3 * time.Second):
		t.Fatal("worker did not claim task")
	}
	claimed, err := f.module.lookupTask(context.Background(), 1, task.ID)
	if err != nil || !claimed.Started || claimed.Status != "queued" {
		t.Fatalf("claimed task must remain queued before execution slot: %#v, %v", claimed, err)
	}
	close(engine.startProcessing)
	select {
	case <-engine.processing:
	case <-time.After(3 * time.Second):
		t.Fatal("engine did not report processing")
	}
	awaitStatus(t, f, task.ID, "in_progress")
	close(engine.finishProcessing)
	awaitStatus(t, f, task.ID, "completed")
}
