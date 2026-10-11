package admin

import (
	"backend/internal/pkg/ctxutil"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestSystemMonitorAdminOnly(t *testing.T) {
	module := New(&fakeUsers{})
	mux := http.NewServeMux()
	module.RegisterRoutes(mux)
	for _, tt := range []struct {
		role   string
		status int
	}{{"", 401}, {"user", 403}, {"admin", 200}} {
		t.Run(tt.role, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/api/admin/system-monitor", nil)
			if tt.role != "" {
				req = req.WithContext(ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: tt.role}))
			}
			res := httptest.NewRecorder()
			mux.ServeHTTP(res, req)
			if res.Code != tt.status {
				t.Fatalf("got %d want %d: %s", res.Code, tt.status, res.Body.String())
			}
			if res.Header().Get("Cache-Control") != "no-store" {
				t.Fatal("metrics must not be cached by browser/proxy")
			}
			if tt.status == 200 {
				var body struct {
					Data struct {
						CPU struct {
							Cores int `json:"cores"`
						} `json:"cpu"`
						Disks []any `json:"disks"`
					} `json:"data"`
				}
				if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil || body.Data.CPU.Cores < 1 || body.Data.Disks == nil {
					t.Fatalf("invalid response: %s", res.Body.String())
				}
			}
		})
	}
}
