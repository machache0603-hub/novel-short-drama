package workflowhttp

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
)

type canvasUploadDiagnosticRouteStub struct {
	canvasRouteStub
	last domain.CanvasVideoEvent
}

func (s *canvasUploadDiagnosticRouteStub) UpdateCanvasVideo(_ context.Context, _, _ string, event domain.CanvasVideoEvent) error {
	s.events++
	s.last = event
	return nil
}

func TestCanvasUploadDiagnosticRouteAcceptsClosedEvidenceAndRejectsRawNestedFields(t *testing.T) {
	s := &canvasUploadDiagnosticRouteStub{}
	mux := http.NewServeMux()
	NewHandler(s).RegisterCanvasVideoWorkerRoutes(mux)
	request := func(diagnostic string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "/api/canvas-video/jobs/cv_job/events", strings.NewReader(`{"phase":"review","diagnostic":`+diagnostic+`}`))
		r.Header.Set("Authorization", "Bearer cv.test")
		r.Header.Set("X-Canvas-Job-Attempt", "7")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	w := request(`{"stage":"reference_upload","referenceIndex":0,"uploadState":"sdk_error","uploadCode":4000,"httpStatus":503,"uploadStage":"prepare","uploadError":"server","uploadRevision":0,"uploadSdkStatus":3,"uploadFirst":{"referenceIndex":0,"revision":0,"state":"sdk_error","code":4000},"uploadHistory":[{"referenceIndex":0,"revision":1,"state":"resume_missing","sdkStatus":2}]}`)
	if w.Code != 200 || s.events != 1 || !s.last.Diagnostic.Valid() || *s.last.Diagnostic.UploadFirst.Code != 4000 {
		t.Fatal(w.Code, w.Body.String(), s.last)
	}
	for _, diagnostic := range []string{
		`{"stage":"reference_upload","uploadFirst":{"referenceIndex":0,"revision":0,"state":"sdk_error","rawError":"private"}}`,
		`{"stage":"reference_upload","uploadHistory":[{"referenceIndex":0,"revision":0,"state":"sdk_error","signedUrl":"private"}]}`,
		`{"stage":"reference_upload","uploadHistory":[{"referenceIndex":0,"revision":0,"state":"sdk_error","headers":{"Cookie":"private"}}]}`,
	} {
		w = request(diagnostic)
		if w.Code == 200 || s.events != 1 || strings.Contains(w.Body.String(), "private") {
			t.Fatal("raw diagnostic accepted or exposed", w.Code, w.Body.String())
		}
	}
}
