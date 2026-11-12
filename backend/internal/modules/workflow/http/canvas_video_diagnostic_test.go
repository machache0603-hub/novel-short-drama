package workflowhttp

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
)

type canvasDiagnosticRouteStub struct {
	canvasRouteStub
	lastDiagnostic *domain.CanvasVideoDiagnostic
}

func (s *canvasDiagnosticRouteStub) UpdateCanvasVideo(ctx context.Context, token, id string, event domain.CanvasVideoEvent) error {
	s.lastDiagnostic = event.Diagnostic
	return s.canvasRouteStub.UpdateCanvasVideo(ctx, token, id, event)
}

func TestCanvasVideoDiagnosticRouteRejectsTextAndUnknownFields(t *testing.T) {
	s := &canvasDiagnosticRouteStub{}
	mux := http.NewServeMux()
	NewHandler(s).RegisterCanvasVideoWorkerRoutes(mux)
	request := func(body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "/api/canvas-video/jobs/cv_job/events", strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer cv.test")
		r.Header.Set("X-Canvas-Job-Attempt", "1")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	for _, body := range []string{
		`{"phase":"attention","diagnostic":{"rawError":"cookie=secret"}}`,
		`{"phase":"attention","diagnostic":{"businessCode":"cookie=secret"}}`,
		`{"phase":"attention","diagnostic":{"httpStatus":200.5}}`,
		`{"phase":"attention","diagnostic":{"businessCode":1.2}}`,
		`{"phase":"attention","diagnostic":{"businessCode":9223372036854775808}}`,
		`{"phase":"attention","diagnostic":{"httpStatus":200,"businessCode":3,"signedUrl":"https://secret.example"}}`,
	} {
		w := request(body)
		if w.Code == 200 || s.events != 0 || strings.Contains(w.Body.String(), "cookie=secret") || strings.Contains(w.Body.String(), "secret.example") {
			t.Fatal("unsafe diagnostic reached persistence or response", w.Code, w.Body.String(), s.events)
		}
	}
	w := request(`{"phase":"attention","diagnostic":{"httpStatus":0,"businessCode":0}}`)
	if w.Code != 200 || s.events != 1 || s.lastDiagnostic == nil || s.lastDiagnostic.HTTPStatus == nil || *s.lastDiagnostic.HTTPStatus != 0 || s.lastDiagnostic.BusinessCode == nil || *s.lastDiagnostic.BusinessCode != 0 {
		t.Fatal(w.Code, w.Body.String(), s.lastDiagnostic)
	}
	w = request(`{"phase":"attention"}`)
	if w.Code != 200 || s.events != 2 || s.lastDiagnostic != nil {
		t.Fatal("legacy diagnostic-free event rejected", w.Code, w.Body.String(), s.lastDiagnostic)
	}
}
