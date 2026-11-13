package workflowhttp

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/errs"
)

type referenceContentRoutes struct {
	canvasRouteStub
	browserService
	mime    string
	data    []byte
	failure error
}

func (s *referenceContentRoutes) CanvasVideoReference(context.Context, string, string, string) (domain.CanvasVideoReference, []byte, error) {
	return domain.CanvasVideoReference{Name: "原素材.png", Mime: s.mime}, s.data, s.failure
}

func (s *referenceContentRoutes) BrowserReference(context.Context, string, string, string) (string, string, []byte, error) {
	return "原素材.png", s.mime, s.data, s.failure
}

func TestReferenceImageDiagnosticsRemainPublicInBothChannels(t *testing.T) {
	message := "第 3 张参考图「人物 林昭.png」为 7000×6000，超过 4000 万像素上限"
	for _, tc := range []struct {
		path string
		code int
	}{{"/api/canvas-video/jobs/cv_fixture/references/one", 60047}, {"/api/browser-video/jobs/br_fixture/references/one", 60041}} {
		s := &referenceContentRoutes{failure: errs.InvalidParam(tc.code, message)}
		mux := http.NewServeMux()
		h := NewHandler(s)
		h.RegisterCanvasVideoWorkerRoutes(mux)
		h.RegisterBrowserWorkerRoutes(mux)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("GET", tc.path, nil))
		if w.Code != 400 || !strings.Contains(w.Body.String(), message) {
			t.Fatal(w.Code, w.Body.String())
		}
	}
}

func TestReferenceContentTypeUsesVerifiedMimeInAllBrowserChannels(t *testing.T) {
	for _, mime := range []string{"image/jpeg", "image/webp"} {
		s := &referenceContentRoutes{mime: mime, data: []byte{1, 2, 3}}
		mux := http.NewServeMux()
		h := NewHandler(s)
		h.RegisterCanvasVideoWorkerRoutes(mux)
		h.RegisterBrowserWorkerRoutes(mux)
		for _, path := range []string{"/api/canvas-video/jobs/cv_fixture/references/one", "/api/browser-video/jobs/br_fixture/references/one"} {
			r := httptest.NewRequest("GET", path, nil)
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, r)
			if w.Code != 200 || w.Header().Get("Content-Type") != mime || w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("X-Content-Type-Options") != "nosniff" || !bytes.Equal(w.Body.Bytes(), s.data) {
				t.Fatal(path, mime, w.Code, w.Header())
			}
		}
	}
}
