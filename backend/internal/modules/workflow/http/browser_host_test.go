package workflowhttp

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/browserhost"
	"backend/internal/pkg/errs"
)

type hostHTTPFixture struct {
	Service
	err           error
	controlOrigin string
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
	return &browserhost.Client{Origin: "https://canvas.example.com", ControlOrigin: s.controlOrigin}, 1, s.err
}

func TestHostedDesktopUsesAdminOriginWhileWorkersKeepUserOrigin(t *testing.T) {
	mux := http.NewServeMux()
	(&Handler{svc: hostHTTPFixture{controlOrigin: "https://admin.example.com"}}).RegisterBrowserHostAdminRoutes(mux)
	for _, tc := range []struct {
		origin string
		want   int
	}{{"https://admin.example.com", 426}, {"https://canvas.example.com", 403}, {"", 403}} {
		r := httptest.NewRequest("GET", "/api/admin/browser-video-pool/host/accounts/aaaaaaaaaaaaaaaaaaaaaaaa/desktop", nil)
		r.Header.Set("Origin", tc.origin)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != tc.want {
			t.Fatalf("%s: %d", tc.origin, w.Code)
		}
	}
}
func (s hostHTTPFixture) ImportHostedCookies(context.Context, domain.HostedCookieImports) ([]domain.HostedCookieResult, error) {
	return []domain.HostedCookieResult{}, s.err
}
func (s hostHTTPFixture) ReadHostedCookies(context.Context, string) (browserhost.Cookies, error) {
	if s.err != nil {
		return browserhost.Cookies{}, s.err
	}
	return browserhost.Cookies{Cookies: json.RawMessage(`[{"name":"sessionid","value":"fake-private-qa-cookie"}]`)}, nil
}

func TestHostedCookieHTTPNoStoreAccessAndBoundedBody(t *testing.T) {
	for _, tc := range []struct {
		name, method, path, body string
		denied                   bool
		status                   int
	}{
		{"import denied", "POST", "/cookies/import", `{"accounts":[]}`, true, 403},
		{"read denied", "GET", "/accounts/aaaaaaaaaaaaaaaaaaaaaaaa/cookies", "", true, 403},
		{"explicit edit", "GET", "/accounts/aaaaaaaaaaaaaaaaaaaaaaaa/cookies", "", false, 200},
		{"cookie larger than legacy control limit", "POST", "/cookies/import", `{"accounts":[{"name":"账号","requestId":"qa-request-id-1234567890","cookies":"` + strings.Repeat("a", 16000) + `"}]}`, false, 200},
		{"oversized", "POST", "/cookies/import", `{"accounts":` + strings.Repeat(" ", 2*1024*1024) + `[]}`, false, 400},
		{"trailing data", "POST", "/cookies/import", `{"accounts":[]} {}`, false, 400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fixture := hostHTTPFixture{}
			if tc.denied {
				fixture.err = errs.Forbidden(10003, "denied")
			}
			mux := http.NewServeMux()
			(&Handler{svc: fixture}).RegisterBrowserHostAdminRoutes(mux)
			r := httptest.NewRequest(tc.method, "/api/admin/browser-video-pool/host"+tc.path, strings.NewReader(tc.body))
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, r)
			if w.Code != tc.status {
				t.Fatalf("status %d, want %d", w.Code, tc.status)
			}
			if w.Header().Get("Cache-Control") != "no-store" {
				t.Fatal("敏感响应缺少禁缓存")
			}
			if tc.denied && strings.Contains(w.Body.String(), "fake-private-qa-cookie") {
				t.Fatal("未授权响应泄露 Cookie")
			}
		})
	}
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
