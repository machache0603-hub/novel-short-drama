//go:build linux

package app

import (
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"

	"backend/internal/pkg/browserhost"
)

func TestBrowserPoolRemovalRecoversFromHostFailureAndLostResponse(t *testing.T) {
	dir, err := os.MkdirTemp("", "pool-delete-test-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	socket := filepath.Join(dir, "control.sock")
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "DELETE" {
			t.Error("unexpected browser operation", r.Method, r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		if calls.Add(1) == 1 {
			w.WriteHeader(503)
			_, _ = w.Write([]byte(`{"code":"unavailable"}`))
			return
		}
		_, _ = w.Write([]byte(`{"ok":true}`))
	})}
	go server.Serve(listener)
	defer server.Close()
	s, admin, devices, _ := poolFixture(t, 1, 2)
	s.browserHost, err = browserhost.New(socket, "https://canvas.example.com")
	if err != nil {
		t.Fatal(err)
	}
	id := devices[0]["deviceId"]
	out, err := s.BrowserPoolAccountAction(admin, id, "remove")
	if err != nil || len(out.Accounts) != 1 || !out.Accounts[0].RemovalPending {
		t.Fatal("lost response did not leave durable retry", out, err)
	}
	// A restarted service recovers the intent from the repository; no UI needed.
	s.browserHostMu.Lock()
	s.retryBrowserPoolRemovals(admin)
	s.browserHostMu.Unlock()
	out, err = s.BrowserPool(admin)
	if err != nil || len(out.Accounts) != 0 || calls.Load() != 2 {
		t.Fatal("background cleanup failed", out, err, calls.Load())
	}
	if _, err = s.BrowserPoolAccountAction(admin, id, "remove"); err != nil || calls.Load() != 2 {
		t.Fatal("replay issued redundant cleanup", err)
	}
}
