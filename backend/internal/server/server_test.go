package server

import (
	"log/slog"
	"net/http"
	"testing"
)

func TestListenAddress(t *testing.T) {
	for _, tc := range []struct{ host, want string }{
		{"127.0.0.1", "127.0.0.1:18081"},
		{"", ":18081"},
		{"::1", "[::1]:18081"},
	} {
		s := New(tc.host, "18081", http.NewServeMux(), slog.Default())
		if s.http.Addr != tc.want {
			t.Fatalf("address = %s, want %s", s.http.Addr, tc.want)
		}
	}
}
