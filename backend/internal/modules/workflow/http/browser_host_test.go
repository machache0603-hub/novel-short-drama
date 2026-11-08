package workflowhttp

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/browserhost"
	"backend/internal/pkg/errs"
)

type hostHTTPFixture struct {
	Service
	err error
}

func (s hostHTTPFixture) BrowserHostStatus(context.Context) (browserhost.Status, error) {
	return browserhost.Status{}, s.err
}
func (s hostHTTPFixture) CreateHostedAccount(context.Context, domain.HostedAccountRequest) (domain.HostedAccountResult, error) {
	return domain.HostedAccountResult{}, s.err
}
func (s hostHTTPFixture) HostedAccountAction(context.Context, string, string, domain.HostedControl) (domain.HostedControl, error) {
	return domain.HostedControl{}, s.err
}
func (s hostHTTPFixture) BrowserHostDesktop(context.Context, string) (*browserhost.Client, int64, error) {
	return &browserhost.Client{Origin: "https://canvas.example.com"}, 1, s.err
}

func TestHostedDesktopRejectsUnauthenticatedCrossOriginAndMissingSession(t *testing.T) {
	for _, tc := range []struct {
		name, origin, upgrade, protocol string
		denied                          bool
		want                            int
	}{
		{"denied", "https://canvas.example.com", "websocket", "", true, 403},
		{"foreign origin", "https://foreign.example.com", "websocket", "", false, 403},
		{"missing origin", "", "websocket", "", false, 403},
		{"not websocket", "https://canvas.example.com", "", "", false, 426},
		{"missing session", "https://canvas.example.com", "websocket", "binary", false, 403},
		{"invalid session", "https://canvas.example.com", "websocket", "binary, mojian.------------------------------------", false, 403},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fixture := hostHTTPFixture{}
			if tc.denied {
				fixture.err = errs.Forbidden(10003, "denied")
			}
			mux := http.NewServeMux()
			(&Handler{svc: fixture}).RegisterBrowserHostAdminRoutes(mux)
			r := httptest.NewRequest("GET", "/api/admin/browser-video-pool/host/accounts/aaaaaaaaaaaaaaaaaaaaaaaa/desktop", nil)
			r.Header.Set("Origin", tc.origin)
			r.Header.Set("Upgrade", tc.upgrade)
			r.Header.Set("Sec-WebSocket-Protocol", tc.protocol)
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, r)
			if w.Code != tc.want {
				t.Fatalf("status = %d, want %d", w.Code, tc.want)
			}
		})
	}
}
