package middleware

import (
	"net/http"

	"backend/internal/pkg/ctxutil"
)

// Never fall back from a present (even invalid/empty) __Host- cookie to a
// potentially domain-injected legacy value. Reject duplicates in either form.
func adminCookieToken(r *http.Request) (string, bool) {
	for _, name := range []string{ctxutil.AdminSessionCookieName, ctxutil.LegacyAdminSessionCookieName} {
		values := r.CookiesNamed(name)
		if len(values) > 0 {
			if len(values) != 1 {
				return "", false
			}
			return values[0].Value, name == ctxutil.LegacyAdminSessionCookieName
		}
	}
	return "", false
}

func migrateAdminCookie(w http.ResponseWriter, token string) {
	// This changes only the browser cookie. Server-side expiry is unchanged.
	http.SetCookie(w, &http.Cookie{Name: ctxutil.AdminSessionCookieName, Value: token, Path: "/", Secure: true, HttpOnly: true, SameSite: http.SameSiteLaxMode, MaxAge: 30 * 24 * 60 * 60})
	for _, path := range []string{"/api/admin/", "/"} {
		http.SetCookie(w, &http.Cookie{Name: ctxutil.LegacyAdminSessionCookieName, Path: path, MaxAge: -1, Secure: true, HttpOnly: true, SameSite: http.SameSiteLaxMode})
	}
}
