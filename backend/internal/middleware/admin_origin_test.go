package middleware

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"backend/internal/pkg/ctxutil"
)

type securitySessions struct{}

func (securitySessions) ValidateToken(context.Context, string) (ctxutil.User, error) {
	return ctxutil.User{ID: 1, Role: "admin"}, nil
}
func TestAdminOriginAndCookieBoundary(t *testing.T) {
	const origin = "https://admin.example.com"
	h := AdminBoundary(origin)(Auth(securitySessions{})(RequireAdmin(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(204) }))))
	for _, tc := range []struct {
		host, origin, site, bearer, cookie string
		want                               int
	}{
		{"admin.example.com", origin, "same-origin", "", "ok", 204},
		{"app.example.com", "https://app.example.com", "same-origin", "", "ok", 403},
		{"admin.example.com", "https://app.example.com", "same-site", "", "ok", 403},
		{"admin.example.com", "", "same-site", "", "ok", 403},
		{"admin.example.com", origin, "same-origin", "user-token", "", 401},
		{"admin.example.com", origin, "same-origin", "user-token", "admin-cookie", 204},
	} {
		r := httptest.NewRequest("GET", "https://"+tc.host+"/api/admin/me", nil)
		r.Header.Set("Origin", tc.origin)
		r.Header.Set("Sec-Fetch-Site", tc.site)
		if tc.bearer != "" {
			r.Header.Set("Authorization", "Bearer "+tc.bearer)
		}
		if tc.cookie != "" {
			r.AddCookie(&http.Cookie{Name: ctxutil.AdminSessionCookieName, Value: tc.cookie})
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tc.want {
			t.Errorf("%+v: %d", tc, w.Code)
		}
	}
}
