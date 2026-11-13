package workflowhttp

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/errs"
)

type canvasProfileRouteStub struct {
	canvasRouteStub
	calls   int
	confirm bool
}

func (s *canvasProfileRouteStub) CanvasVideoProfiles(_ context.Context, token string) (domain.CanvasVideoProfilePool, error) {
	s.calls++
	if token != "cv.test" {
		return domain.CanvasVideoProfilePool{}, errs.Unauthorized(60047, "denied")
	}
	return domain.CanvasVideoProfilePool{Sessions: []domain.CanvasVideoSession{}}, nil
}
func (s *canvasProfileRouteStub) AcquireCanvasVideoProfile(ctx context.Context, token string, req domain.CanvasVideoProfileRequest) (*domain.CanvasVideoSession, error) {
	s.client = domain.CanvasClient(ctx)
	_, err := s.CanvasVideoProfiles(ctx, token)
	if err != nil {
		return nil, err
	}
	return &domain.CanvasVideoSession{ID: "profile_fixture_12345678", ProfileSequence: req.Sequence}, nil
}
func (s *canvasProfileRouteStub) CleanupCanvasVideoProfile(ctx context.Context, token, id string, confirm bool) (map[string]any, error) {
	s.confirm = confirm
	_, err := s.CanvasVideoProfiles(ctx, token)
	return map[string]any{"sessionId": id, "allowed": true}, err
}

func TestCanvasProfilesRoutesAreNarrowTokenScopedAndStrictJSON(t *testing.T) {
	s := &canvasProfileRouteStub{}
	mux := http.NewServeMux()
	NewHandler(s).RegisterCanvasVideoWorkerRoutes(mux)
	request := func(method, path, body, token string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer "+token)
		r.Header.Set("X-Canvas-Client-Version", "0.1.6")
		r.Header.Set("X-Canvas-References-Version", "1")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	if got := request("GET", "/api/canvas-video/profiles", "", ""); got.Code != 401 {
		t.Fatal(got.Code)
	}
	if got := request("POST", "/api/canvas-video/profiles/acquire", `{"requestId":"fixture_request_12345678","sequence":1,"capacity":3}`, "cv.test"); got.Code != 200 || s.client.Version != "0.1.6" || !strings.Contains(got.Body.String(), `"profileSequence":1`) {
		t.Fatal(got.Code, got.Body.String())
	}
	before := s.calls
	if got := request("POST", "/api/canvas-video/profiles/acquire", `{"cookie":"forbidden"}`, "cv.test"); got.Code != 400 || s.calls != before {
		t.Fatal("unknown data reached service", got.Code)
	}
	if got := request("POST", "/api/canvas-video/profiles/profile_fixture_12345678/cleanup", `{"confirm":true}`, "cv.test"); got.Code != 200 || !s.confirm {
		t.Fatal(got.Code)
	}
}
