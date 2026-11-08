package middleware

import (
	"net/http"
	"net/url"
	"strings"

	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
)

// This check precedes CORS and Auth, including login and preflight requests.
// The configured host is the public admin origin, never the user-site origin.
func AdminBoundary(origin string) func(http.Handler) http.Handler {
	u, _ := url.Parse(origin)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/api/admin" || strings.HasPrefix(r.URL.Path, "/api/admin/") {
				allowed := u != nil && u.Host != "" && strings.EqualFold(r.Host, u.Host)
				// Empty configuration is for local development only; still enforce
				// browser same-origin access rather than accepting a CORS allowlist.
				if origin == "" {
					allowed = true
				}
				if supplied := r.Header.Get("Origin"); supplied != "" {
					if origin != "" {
						allowed = allowed && supplied == origin
					} else {
						v, err := url.Parse(supplied)
						allowed = allowed && err == nil && strings.EqualFold(v.Host, r.Host)
					}
				}
				if site := r.Header.Get("Sec-Fetch-Site"); site == "cross-site" || site == "same-site" {
					allowed = false
				}
				if !allowed {
					response.Error(w, errs.Forbidden(10003, "请从独立管理后台访问"))
					return
				}
			}
			next.ServeHTTP(w, r)
		})
	}
}
