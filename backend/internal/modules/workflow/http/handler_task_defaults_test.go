package workflowhttp

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type taskDefaultsStub struct {
	Service
	calls int
}

func (s *taskDefaultsStub) TaskDefaults(context.Context) (domain.TaskDefaultsDTO, error) {
	return domain.TaskDefaultsDTO{Items: map[string]domain.TaskDefaultDTO{}}, nil
}
func (s *taskDefaultsStub) SaveTaskDefaults(_ context.Context, d domain.TaskDefaultsDTO) (domain.TaskDefaultsDTO, error) {
	s.calls++
	d.Revision++
	return d, nil
}
func TestTaskDefaultsHTTPRejectsAssetIDsAndTrailingJSON(t *testing.T) {
	s := &taskDefaultsStub{}
	mux := http.NewServeMux()
	NewHandler(s).RegisterRoutes(mux)
	for _, body := range []string{`{"items":{"image":{"image":{"references":[{"assetId":"private"}]}}}}`, `{"items":{"image":{"imagePresets":[{"id":"a","name":"角色","image":{"references":[{"assetId":"private"}]}}]}}}`, `{"items":{"video":{"video":{"firstFrameAssetId":"private"}}}}`, `{"items":{}} {}`, `{`} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("PUT", "/api/workflows/task-defaults", strings.NewReader(body)))
		if w.Code < 400 || s.calls != 0 {
			t.Fatal("unsafe body accepted", w.Code)
		}
	}
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("PUT", "/api/workflows/task-defaults", strings.NewReader(`{"revision":0,"items":{"image":{"enabled":true,"prompt":"initial"}}}`)))
	if w.Code != 200 || s.calls != 1 {
		t.Fatal("literal route shadowed by workflow ID", w.Code, s.calls)
	}
	w = httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", "/api/workflows/task-defaults", nil))
	if w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("private response caching", w.Code)
	}
}
