package workflowhttp

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/errs"
)

type canvasRouteStub struct {
	Service
	canvasVideoService
	attempt         uint64
	events, uploads int
	checkErr        error
	client          domain.CanvasVideoClient
	referenceReads  int
}

func (s *canvasRouteStub) PairCanvasVideo(_ context.Context, code, name, runtime, version string) (map[string]string, error) {
	if code != "pair-code" || runtime != "chrome" {
		return nil, errs.Forbidden(60047, "invalid")
	}
	return map[string]string{"token": "cv.test", "deviceId": "device"}, nil
}
func (s *canvasRouteStub) UpdateCanvasVideo(ctx context.Context, token, id string, event domain.CanvasVideoEvent) error {
	s.attempt = domain.CanvasAttempt(ctx)
	s.events++
	return nil
}
func (s *canvasRouteStub) CanvasVideoUploadCheck(ctx context.Context, token, id string) error {
	s.attempt = domain.CanvasAttempt(ctx)
	return s.checkErr
}
func (s *canvasRouteStub) CompleteCanvasVideo(ctx context.Context, token, id string, data []byte) error {
	s.uploads++
	return nil
}
func (s *canvasRouteStub) PermitCanvasVideo(ctx context.Context, token, id, stage string) (map[string]bool, error) {
	s.attempt = domain.CanvasAttempt(ctx)
	return map[string]bool{"allowed": stage == "exec_intent"}, nil
}
func (s *canvasRouteStub) ClaimCanvasVideo(ctx context.Context, token string) (*domain.CanvasVideoWork, error) {
	s.client = domain.CanvasClient(ctx)
	return nil, nil
}
func (s *canvasRouteStub) CanvasVideoReference(ctx context.Context, token, id, asset string) (domain.CanvasVideoReference, []byte, error) {
	s.attempt, s.client = domain.CanvasAttempt(ctx), domain.CanvasClient(ctx)
	s.referenceReads++
	if token != "cv.test" || id != "cv_job" || asset != "ref" || s.attempt != 7 || !domain.CanvasReferencesCapable(ctx) {
		return domain.CanvasVideoReference{}, nil, errs.Forbidden(60047, "denied")
	}
	return domain.CanvasVideoReference{AssetID: asset, Kind: "image", Name: "ref.png", Mime: "image/png", Size: 3, SHA256: strings.Repeat("a", 64)}, []byte{1, 2, 3}, nil
}
func (s *canvasRouteStub) CanvasVideoReferenceMetadata(ctx context.Context, token, id, asset string) (domain.CanvasVideoReference, error) {
	ref, _, err := s.CanvasVideoReference(ctx, token, id, asset)
	return ref, err
}

func TestCanvasVideoReferenceRoutesCarryAttemptCapabilityAndVersion(t *testing.T) {
	s := &canvasRouteStub{}
	mux := http.NewServeMux()
	NewHandler(s).RegisterCanvasVideoWorkerRoutes(mux)
	request := func(method, path string, capable bool) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, nil)
		r.Header.Set("Authorization", "Bearer cv.test")
		r.Header.Set("X-Canvas-Job-Attempt", "7")
		r.Header.Set("X-Canvas-Client-Version", "0.1.3")
		if capable {
			r.Header.Set("X-Canvas-References-Version", "1")
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	w := request("POST", "/api/canvas-video/claim", true)
	if w.Code != 200 || s.client.Version != "0.1.3" || s.client.ReferencesVersion != 1 {
		t.Fatal(w.Code, s.client)
	}
	w = request("GET", "/api/canvas-video/jobs/cv_job/references/ref", true)
	if w.Code != 200 || w.Header().Get("Content-Type") != "image/png" || w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("X-Content-Type-Options") != "nosniff" || w.Body.String() != string([]byte{1, 2, 3}) || s.attempt != 7 {
		t.Fatal(w.Code, w.Header(), w.Body.String(), s)
	}
	w = request("GET", "/api/canvas-video/jobs/cv_job/references/ref/metadata", true)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"sha256":"`+strings.Repeat("a", 64)+`"`) || !strings.Contains(w.Body.String(), `"assetId":"ref"`) {
		t.Fatal(w.Code, w.Body.String())
	}
	w = request("GET", "/api/canvas-video/jobs/cv_job/references/ref", false)
	if w.Code != 403 || strings.Contains(w.Body.String(), string([]byte{1, 2, 3})) {
		t.Fatal(w.Code, w.Body.String())
	}
}
func TestCanvasVideoWorkerRoutesValidateSchemaAndAttempt(t *testing.T) {
	s := &canvasRouteStub{}
	mux := http.NewServeMux()
	NewHandler(s).RegisterCanvasVideoWorkerRoutes(mux)
	request := func(path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", path, strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer cv.test")
		r.Header.Set("X-Canvas-Job-Attempt", "7")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	w := request("/api/canvas-video/pair", `{"code":"pair-code","name":"客户端","runtime":"chrome","version":"0.1.0"}`)
	if w.Code != 200 || !strings.Contains(w.Body.String(), "cv.test") {
		t.Fatal(w.Code, w.Body.String())
	}
	w = request("/api/canvas-video/jobs/cv_job/permit", `{"stage":"exec_intent"}`)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"allowed":true`) || s.attempt != 7 {
		t.Fatal(w.Code, w.Body.String(), s.attempt)
	}
	w = request("/api/canvas-video/jobs/cv_job/events", `{"phase":"preparing","checkpoint":{"schemaVersion":1,"jobId":"cv_job","attempt":7,"phase":"preparing","stage":"create_intent","submission":"none","deadlineAt":1}}`)
	if w.Code != 200 || s.events != 1 || s.attempt != 7 {
		t.Fatal(w.Code, s)
	}
	for _, body := range []string{`{"phase":"review","rawError":"cookie=secret"}`, `{"phase":"review","checkpoint":{"signedUrl":"https://secret.example"}}`, `{"phase":"review","checkpoint":{"references":[{"assetId":"ref","signedUrl":"https://secret.example"}]}}`, `{"phase":"review"} {}`} {
		w = request("/api/canvas-video/jobs/cv_job/events", body)
		if w.Code == 200 || s.events != 1 {
			t.Fatal("unknown payload accepted", w.Code, s)
		}
	}
}

type canvasTrackedBody struct{ read bool }

func (b *canvasTrackedBody) Read([]byte) (int, error) { b.read = true; return 0, io.EOF }
func (b *canvasTrackedBody) Close() error             { return nil }
func TestCanvasVideoUploadAuthorizesBeforeReadingBody(t *testing.T) {
	s := &canvasRouteStub{checkErr: errs.Forbidden(60047, "denied")}
	mux := http.NewServeMux()
	NewHandler(s).RegisterCanvasVideoWorkerRoutes(mux)
	body := &canvasTrackedBody{}
	r := httptest.NewRequest("POST", "/api/canvas-video/jobs/cv_job/result", body)
	r.Header.Set("X-Canvas-Job-Attempt", "2")
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	if w.Code != 403 || body.read || s.uploads != 0 || s.attempt != 2 {
		t.Fatal(w.Code, body, s)
	}
}
