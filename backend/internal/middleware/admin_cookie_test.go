package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"backend/internal/pkg/ctxutil"
)

func TestAdminCookiePrecedenceDuplicatesAndMigration(t *testing.T) {
	for _, tc := range []struct {
		header, want string
		migrate      bool
	}{
		{"qzt_session=public", "", false},
		{"qzt_admin_session=old", "old", true},
		{"__Host-qzt_admin_session=new; qzt_admin_session=injected", "new", false},
		{"__Host-qzt_admin_session=; qzt_admin_session=injected", "", false},
		{"__Host-qzt_admin_session=a; __Host-qzt_admin_session=b", "", false},
		{"qzt_admin_session=a; qzt_admin_session=b", "", false},
	} {
		r := httptest.NewRequest("GET", "https://admin.example.com/api/admin/me", nil)
		r.Header.Set("Cookie", tc.header)
		w := httptest.NewRecorder()
		Auth(securitySessions{})(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			if got := ctxutil.AuthToken(r.Context()); got != tc.want {
				t.Errorf("%s got %q want %q", tc.header, got, tc.want)
			}
		})).ServeHTTP(w, r)
		cookies := w.Result().Cookies()
		if tc.migrate {
			if len(cookies) != 3 || cookies[0].Name != ctxutil.AdminSessionCookieName || !cookies[0].Secure || !cookies[0].HttpOnly || cookies[0].Path != "/" || cookies[0].Domain != "" || cookies[1].MaxAge != -1 {
				t.Fatal("migration", cookies)
			}
		} else if len(cookies) != 0 {
			t.Fatal("unexpected cookie mutation", tc.header)
		}
	}
}
