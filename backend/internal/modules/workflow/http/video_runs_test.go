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

type independentRunsStub struct {
	Service
	workflowID string
	denied     bool
}

func (s *independentRunsStub) VideoRuns(_ context.Context, id string) ([]domain.RunDTO, error) {
	s.workflowID = id
	if s.denied {
		return nil, domain.ErrNotFound
	}
	return []domain.RunDTO{
		{ID: "cv_a", VideoNodeID: "82", Status: "running", States: map[string]domain.NodeRunDTO{"82": {Status: "running"}}, Logs: []domain.LogEntry{{Message: "private diagnostic"}}},
		{ID: "br_b", VideoNodeID: "83", Status: "failed", States: map[string]domain.NodeRunDTO{"83": {Status: "failed", Error: "private upstream response"}}},
	}, nil
}
func TestIndependentVideoRunsRouteScopesAndSanitizes(t *testing.T) {
	s := &independentRunsStub{}
	mux := http.NewServeMux()
	NewHandler(s).RegisterRoutes(mux)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", "/api/workflows/own-canvas/video-runs", nil))
	var response struct{ Data []domain.RunDTO }
	if e := json.Unmarshal(w.Body.Bytes(), &response); e != nil || w.Code != 200 || s.workflowID != "own-canvas" || len(response.Data) != 2 {
		t.Fatal(w.Code, w.Body.String(), e)
	}
	if response.Data[0].VideoNodeID != "82" || len(response.Data[0].Logs) != 0 || strings.Contains(w.Body.String(), "private") {
		t.Fatal("public projection leaked private state", w.Body.String())
	}
	s.denied = true
	w = httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", "/api/workflows/foreign/video-runs", nil))
	if w.Code != 404 {
		t.Fatal("permission error lost", w.Code)
	}
}
