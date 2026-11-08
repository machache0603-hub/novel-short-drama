//go:build linux

package app

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/browserhost"
	"backend/internal/pkg/ctxutil"
)

func TestHostedCookieImportPersistsMetadataAndIsIdempotentAcrossPartialFailure(t *testing.T) {
	root, err := os.MkdirTemp("", "doubao-cookie-go-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if filepath.Dir(root) == filepath.Clean(os.TempDir()) && strings.HasPrefix(filepath.Base(root), "doubao-cookie-go-") {
			_ = os.RemoveAll(root)
		}
	})
	socket := filepath.Join(root, "control.sock")
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	values := map[string]browserhost.Cookies{}
	requests := map[string]string{}
	server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		var req struct {
			ID        string          `json:"id"`
			Cookies   json.RawMessage `json:"cookies"`
			Revision  uint64          `json:"revision"`
			RequestID string          `json:"requestId"`
		}
		if r.Body != nil {
			_ = json.NewDecoder(r.Body).Decode(&req)
		}
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/cookies/validate" {
			if string(req.Cookies) == `"invalid"` {
				w.WriteHeader(503)
				_ = json.NewEncoder(w).Encode(map[string]string{"code": "cookie_format"})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
			return
		}
		parts := strings.Split(r.URL.Path, "/")
		id := parts[2]
		if len(parts) == 3 {
			_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
			return
		}
		if parts[3] != "cookies" {
			t.Error("意外托管请求", r.URL.Path)
			w.WriteHeader(500)
			return
		}
		if r.Method == "GET" {
			_ = json.NewEncoder(w).Encode(values[id])
			return
		}
		if requests[id] != req.RequestID {
			if values[id].Revision != req.Revision {
				w.WriteHeader(503)
				_ = json.NewEncoder(w).Encode(map[string]string{"code": "cookie_conflict"})
				return
			}
			requests[id] = req.RequestID
			values[id] = browserhost.Cookies{Session: browserhost.Session{Revision: req.Revision + 1, Status: "unchecked", Source: "cookie", CheckRequested: true}, Cookies: req.Cookies}
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"session": values[id].Session})
	})}
	go func() { _ = server.Serve(listener) }()
	t.Cleanup(func() { _ = server.Close() })
	s := newTestService(t)
	s.browserVideos = repository.NewBrowserVideoStore(t.TempDir(), nil)
	s.browserHost, err = browserhost.New(socket, "https://canvas.example.com")
	if err != nil {
		t.Fatal(err)
	}
	admin := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 9, Role: "admin"})
	input := domain.HostedCookieImports{Accounts: []domain.HostedCookieImport{
		{Name: "正确账号", RequestID: "cookie-import-test-success-123", Cookies: json.RawMessage(`"sessionid=test-only-private-value"`)},
		{Name: "错误账号", RequestID: "cookie-import-test-invalid-123", Cookies: json.RawMessage(`"invalid"`)},
	}}
	result, err := s.ImportHostedCookies(admin, input)
	if err != nil || result[0].Error != "" || result[1].Error == "" {
		t.Fatal(result, err)
	}
	state, err := s.browserVideos.Load(admin, 0)
	if err != nil || len(state.Devices) != 1 {
		t.Fatal("格式错误的 Cookie 创建了账号", err)
	}
	id := result[0].ID
	if !state.Devices[0].Hosted || state.Devices[0].Pool.Enabled {
		t.Fatal("新账号没有采用停用的服务器模式")
	}
	raw, _ := json.Marshal(state)
	if strings.Contains(string(raw), "test-only-private-value") {
		t.Fatal("Cookie 原文进入业务持久化")
	}
	again, err := s.ImportHostedCookies(admin, domain.HostedCookieImports{Accounts: input.Accounts[:1]})
	if err != nil || again[0].ID != id || again[0].Session.Revision != 1 || again[0].Error != "" {
		t.Fatal("重复请求新建了账号或替换会话", again, err)
	}
	read, err := s.ReadHostedCookies(admin, id)
	if err != nil || !strings.Contains(string(read.Cookies), "test-only-private-value") {
		t.Fatal("明确编辑未读取保存的数据", err)
	}
	state, _ = s.browserVideos.Load(admin, 0)
	state.Devices[0].CanvasCache = domain.BrowserVideoCanvasCache{URL: "https://www.doubao.com/chat/123", Revision: 2}
	state.Devices[0].Pool.Submitted = 2
	state.Jobs = []domain.BrowserVideoJob{{ID: "busy", DeviceID: id, Phase: "attention"}}
	if err = s.saveBrowserState(admin, 0, state); err != nil {
		t.Fatal(err)
	}
	update := domain.HostedCookieImports{Accounts: []domain.HostedCookieImport{{ID: id, Name: "正确账号", Revision: 1, RequestID: "cookie-import-test-update-123", Cookies: json.RawMessage(`"sessionid=replacement-only-test"`)}}}
	busy, err := s.ImportHostedCookies(admin, update)
	if err != nil || busy[0].Error == "" {
		t.Fatal("替换了仍有暂停任务的会话", err)
	}
	state.Jobs[0].Phase, state.Jobs[0].Published = "done", true
	if err = s.saveBrowserState(admin, 0, state); err != nil {
		t.Fatal(err)
	}
	updated, err := s.ImportHostedCookies(admin, update)
	if err != nil || updated[0].Error != "" || updated[0].Session.Revision != 2 {
		t.Fatal(updated, err)
	}
	state, _ = s.browserVideos.Load(admin, 0)
	if state.Devices[0].CanvasCache.URL != "" || state.Devices[0].Pool.Submitted != 2 || len(state.Jobs) != 1 {
		t.Fatal("替换未隔离旧画布或损坏配额、历史")
	}
	state.Devices[0].HostSession = domain.HostedSession{Revision: 2, Status: "valid", CheckedAt: time.Now().UnixMilli()}
	if err = s.saveBrowserState(admin, 0, state); err != nil {
		t.Fatal(err)
	}
}
