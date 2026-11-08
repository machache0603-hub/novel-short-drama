package clientip

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestTrustedProxyCannotBeSpoofed(t *testing.T) {
	trusted, err := ParseTrusted([]string{"172.30.68.10/32"})
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ peer, header, want string }{
		{"172.30.68.10:50", "203.0.113.9", "203.0.113.9"},
		{"172.30.68.11:50", "203.0.113.9", "172.30.68.11"},
		{"198.51.100.2:50", "127.0.0.1", "198.51.100.2"},
		{"172.30.68.10:50", "1.2.3.4, 5.6.7.8", "172.30.68.10"},
		{"[::ffff:127.0.0.1]:50", "203.0.113.9", "203.0.113.9"},
	} {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = tc.peer
		r.Header.Set("X-Real-IP", tc.header)
		Middleware(trusted)(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			if got := Address(r); got != tc.want {
				t.Fatalf("%s: %s", tc.peer, got)
			}
		})).ServeHTTP(httptest.NewRecorder(), r)
	}
	for _, v := range []string{"0.0.0.0/0", "::/0", "invalid"} {
		if _, err := ParseTrusted([]string{v}); err == nil {
			t.Fatal(v)
		}
	}
}
