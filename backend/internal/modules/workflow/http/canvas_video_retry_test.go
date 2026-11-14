package workflowhttp

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
)

type canvasRetryRouteStub struct {
	canvasRouteStub
	reads, retries int
}

func (s *canvasRetryRouteStub) CanvasVideoRetryStatus(_ context.Context, wf, source string) (domain.CanvasVideoRetryStatus, error) {
	if wf != "wf_original" || source != "cv_original" {
		panic("retry route lost original identity")
	}
	s.reads++
	return domain.CanvasVideoRetryStatus{Reason: "原会话已清理或不可用，请选择重新生成"}, nil
}
func (s *canvasRetryRouteStub) RetryCanvasVideo(_ context.Context, wf, source string) (string, error) {
	if wf != "wf_original" || source != "cv_original" {
		panic("retry route lost original identity")
	}
	s.retries++
	return "cv_child", nil
}

func TestCanvasRetryRoutesSeparateInspectionFromExplicitSubmission(t *testing.T) {
	s := &canvasRetryRouteStub{}
	mux := http.NewServeMux()
	NewHandler(s).RegisterCanvasVideoRoutes(mux)
	NewHandler(s).RegisterCanvasVideoWorkerRoutes(mux)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", "/api/workflows/wf_original/canvas-video/cv_original/retry", nil))
	if w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" || s.reads != 1 || s.retries != 0 || !strings.Contains(w.Body.String(), `"available":false`) {
		t.Fatal(w.Code, w.Body.String(), s)
	}
	w = httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("POST", "/api/workflows/wf_original/canvas-video/cv_original/retry", strings.NewReader(`{"sessionId":"forged","references":[]}`)))
	if w.Code != 200 || s.retries != 1 || !strings.Contains(w.Body.String(), `"runId":"cv_child"`) {
		t.Fatal(w.Code, w.Body.String(), s)
	}
	for _, capable := range []bool{false, true} {
		r := httptest.NewRequest("POST", "/api/canvas-video/claim", nil)
		if capable {
			r.Header.Set("X-Canvas-Retry-Version", "1")
		}
		w = httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != 200 || (s.client.RetryVersion == 1) != capable {
			t.Fatal(w.Code, s.client)
		}
	}
}
