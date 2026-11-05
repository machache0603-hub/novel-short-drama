package workflowhttp

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRetiredWorkflowActionsAreNotRouted(t *testing.T) {
	mux := http.NewServeMux()
	NewHandler(nil).RegisterRoutes(mux)
	for _, tc := range []struct{ method, path string }{
		{http.MethodDelete, "/api/workflows/wf_existing"},
		{http.MethodPost, "/api/workflows/wf_existing/memory"},
		{http.MethodDelete, "/api/workflows/wf_existing/memory/key"},
	} {
		t.Run(tc.method+tc.path, func(t *testing.T) {
			response := httptest.NewRecorder()
			mux.ServeHTTP(response, httptest.NewRequest(tc.method, tc.path, nil))
			if response.Code != http.StatusNotFound && response.Code != http.StatusMethodNotAllowed {
				t.Fatalf("retired action remains reachable: %d", response.Code)
			}
		})
	}
}
