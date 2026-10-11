package wallet

import (
	"backend/internal/pkg/ctxutil"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHTTPPermissions(t *testing.T) {
	m, _ := fixture(t)
	mux := http.NewServeMux()
	m.RegisterRoutes(mux)
	for _, tc := range []struct {
		path, method, role string
		status             int
	}{{"/api/wallet", "GET", "", 401}, {"/api/wallet", "GET", "user", 200}, {"/api/admin/users/2/wallet", "GET", "user", 403}, {"/api/admin/wallet/codes", "GET", "user", 403}, {"/api/admin/users/2/wallet", "POST", "user", 403}, {"/api/admin/wallet/codes", "POST", "user", 403}} {
		r := httptest.NewRequest(tc.method, tc.path, strings.NewReader(`{"amount":"1","count":1,"requestId":"1234567890123456"}`))
		if tc.role != "" {
			r = r.WithContext(ctxutil.WithCurrentUser(r.Context(), ctxutil.User{ID: 1, Role: tc.role}))
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != tc.status {
			t.Errorf("%s %s => %d %s", tc.method, tc.path, w.Code, w.Body.String())
		}
	}
}
