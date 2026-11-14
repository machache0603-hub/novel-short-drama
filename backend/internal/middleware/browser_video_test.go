package middleware

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestBrowserWorkerCORSDoesNotGrantSiteCookieAccess(t *testing.T) {
	h := CORS([]string{"https://canvas.example"})(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) }))
	for _, tc := range []struct {
		path, origin string
		status       int
		credentials  string
	}{{"/api/browser-video/claim", "chrome-extension://abcdefghijklmnopabcdefghijklmnop", 200, ""}, {"/api/workflows", "chrome-extension://abcdefghijklmnopabcdefghijklmnop", 403, ""}, {"/api/browser-video/claim", "https://evil.example", 403, ""}, {"/api/browser-video/claim", "chrome-extension://invalid", 403, ""}, {"/api/workflows", "https://canvas.example", 200, "true"}} {
		r := httptest.NewRequest("POST", tc.path, nil)
		r.Header.Set("Origin", tc.origin)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tc.status || w.Header().Get("Access-Control-Allow-Credentials") != tc.credentials {
			t.Fatalf("%s %s: %d %v", tc.path, tc.origin, w.Code, w.Header())
		}
	}
}

func TestCanvasVideoWorkerCORSStaysNarrow(t *testing.T) {
	h := CORS([]string{"https://canvas.example"})(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) }))
	for _, tc := range []struct {
		path, origin string
		status       int
	}{{"/api/canvas-video/claim", "chrome-extension://abcdefghijklmnopabcdefghijklmnop", 200}, {"/api/workflows/canvas-video/devices", "chrome-extension://abcdefghijklmnopabcdefghijklmnop", 403}, {"/api/canvas-video/claim", "https://evil.example", 403}, {"/api/canvas-video/claim", "chrome-extension://invalid", 403}} {
		r := httptest.NewRequest("OPTIONS", tc.path, nil)
		r.Header.Set("Origin", tc.origin)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if tc.status == 200 {
			if w.Code != 204 || w.Header().Get("Access-Control-Allow-Credentials") != "" || !strings.Contains(w.Header().Get("Access-Control-Allow-Headers"), "X-Canvas-Job-Attempt") || !strings.Contains(w.Header().Get("Access-Control-Allow-Headers"), "X-Canvas-References-Version") || !strings.Contains(w.Header().Get("Access-Control-Allow-Headers"), "X-Canvas-Client-Version") || !strings.Contains(w.Header().Get("Access-Control-Allow-Headers"), "X-Canvas-Retry-Version") {
				t.Fatal(w.Code, w.Header())
			}
		} else if w.Code != tc.status {
			t.Fatal(w.Code, w.Header())
		}
	}
}
