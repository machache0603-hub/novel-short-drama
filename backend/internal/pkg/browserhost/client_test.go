package browserhost

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"backend/internal/middleware"
	"log/slog"
)

func TestClientConfiguration(t *testing.T) {
	if c, e := New("", ""); c != nil || e != nil {
		t.Fatal(c, e)
	}
	for _, origin := range []string{"http://example.com", "https://a:b@example.com", "https://example.com/path", "https://example.com?token=x"} {
		if _, e := New(filepath.Join(t.TempDir(), "host.sock"), origin); e == nil {
			t.Fatal(origin)
		}
	}
	if _, e := New("relative.sock", "https://example.com"); e == nil {
		t.Fatal("relative socket accepted")
	}
}

func TestDesktopUpgradeStripsCredentialsAndBindsOwner(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("production Unix socket verified on Linux")
	}
	socket := filepath.Join(t.TempDir(), "desktop.sock")
	l, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	received := make(chan http.Header, 1)
	upstream := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		received <- r.Header.Clone()
		conn, rw, e := http.NewResponseController(w).Hijack()
		if e != nil {
			return
		}
		defer conn.Close()
		_, _ = rw.WriteString("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n")
		_ = rw.Flush()
		data := make([]byte, 4)
		if _, e := io.ReadFull(rw, data); e == nil {
			_, _ = conn.Write(data)
		}
	})}
	go upstream.Serve(l)
	defer upstream.Close()
	c, err := New(socket, "https://canvas.example.com")
	if err != nil {
		t.Fatal(err)
	}
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c.Desktop(w, r, "aaaaaaaaaaaaaaaaaaaaaaaa", 7, "test-session")
	})
	proxy := httptest.NewServer(middleware.RequestLog(slog.New(slog.NewTextHandler(io.Discard, nil)))(h))
	defer proxy.Close()
	conn, err := net.Dial("tcp", strings.TrimPrefix(proxy.URL, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	_, _ = io.WriteString(conn, "GET / HTTP/1.1\r\nHost: canvas.example.com\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nCookie: secret-cookie\r\nAuthorization: secret-token\r\nX-Host-Owner: 999\r\nX-Host-Session: forged\r\n\r\n")
	r := bufio.NewReader(conn)
	resp, err := http.ReadResponse(r, nil)
	if err != nil || resp.StatusCode != 101 {
		t.Fatal(resp, err)
	}
	_, _ = io.WriteString(conn, "ping")
	data := make([]byte, 4)
	if _, err := io.ReadFull(r, data); err != nil || string(data) != "ping" {
		t.Fatal(string(data), err)
	}
	headers := <-received
	if headers.Get("Cookie") != "" || headers.Get("Authorization") != "" || headers.Get("X-Host-Owner") != "7" || headers.Get("X-Host-Session") != "test-session" {
		t.Fatal("proxy forwarded credentials or trusted forged identity")
	}
}

func TestClientUsesUnixSocketAndRedactsUpstreamFailure(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("production Unix socket verified on Linux")
	}
	socket := filepath.Join(t.TempDir(), "host.sock")
	l, e := net.Listen("unix", socket)
	if e != nil {
		t.Fatal(e)
	}
	server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/status" {
			_ = json.NewEncoder(w).Encode(Status{Ready: true, MaxActive: 1})
			return
		}
		w.WriteHeader(500)
		_, _ = io.WriteString(w, `{"code":"SECRET_COOKIE_CONTENT","token":"do-not-return"}`)
	})}
	go server.Serve(l)
	defer server.Close()
	c, e := New(socket, "https://example.com")
	if e != nil {
		t.Fatal(e)
	}
	st, e := c.Status(context.Background())
	if e != nil || !st.Enabled || !st.Ready {
		t.Fatal(st, e)
	}
	e = c.Call(context.Background(), "POST", "/profiles/a/start", nil, nil)
	if e == nil || strings.Contains(e.Error(), "SECRET") || strings.Contains(e.Error(), "do-not-return") {
		t.Fatal(e)
	}
}
