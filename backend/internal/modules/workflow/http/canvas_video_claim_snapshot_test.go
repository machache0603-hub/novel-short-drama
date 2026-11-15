package workflowhttp

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
)

type canvasCombinedClaimStub struct {
	canvasRouteStub
	called bool
}

func (s *canvasCombinedClaimStub) ClaimCanvasVideoNext(context.Context, string, domain.CanvasVideoClaim) (*domain.CanvasVideoWork, error) {
	panic("separate claim path invoked")
}
func (s *canvasCombinedClaimStub) CanvasVideoSessionStatus(context.Context, string, string) (domain.CanvasVideoSession, error) {
	panic("second state read invoked")
}
func (s *canvasCombinedClaimStub) ClaimCanvasVideoNextWithSession(_ context.Context, token string, req domain.CanvasVideoClaim) (domain.CanvasVideoClaimResult, error) {
	s.called = token == "cv.fixture"
	return domain.CanvasVideoClaimResult{Session: domain.CanvasVideoSession{ID: req.SessionID, Attempts: 1}}, nil
}

func TestCanvasClaimHTTPUsesSingleSnapshotWithoutChangingResponse(t *testing.T) {
	svc := &canvasCombinedClaimStub{}
	mux := http.NewServeMux()
	NewHandler(svc).RegisterCanvasVideoWorkerRoutes(mux)
	req := httptest.NewRequest(http.MethodPost, "/api/canvas-video/claim-next", strings.NewReader(`{"sessionId":"original-session","workerId":"original-worker","requestId":"original-claim","active":[]}`))
	req.Header.Set("Authorization", "Bearer cv.fixture")
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, req)
	var value struct {
		Code int                           `json:"code"`
		Data domain.CanvasVideoClaimResult `json:"data"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &value); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusOK || value.Code != 0 || !svc.called || value.Data.Job != nil || value.Data.Session.ID != "original-session" || value.Data.Session.Attempts != 1 {
		t.Fatal(response.Code, response.Body.String())
	}
}
