package mailsettings

import (
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/mailer"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSaveReloadAndSecret(t *testing.T) {
	root := t.TempDir()
	m, err := New(root, mailer.Config{Host: "smtp.example.com", Port: "465", User: "mail@example.com", Pass: "old-secret"})
	if err != nil {
		t.Fatal(err)
	}
	enabled := true
	req := Update{Enabled: &enabled, Host: "smtp.example.com", Port: "587", User: "mail@example.com", FromName: "漫剧造梦场"}
	if err = m.svc.update(req); err != nil {
		t.Fatal(err)
	}
	cfg, on := m.Current()
	if !on || cfg.Pass != "old-secret" || cfg.Port != "587" {
		t.Fatal("live settings not updated")
	}
	b, _ := json.Marshal(m.svc.dto())
	if strings.Contains(string(b), "old-secret") {
		t.Fatal("secret disclosed")
	}
	st, err := os.Stat(filepath.Join(root, "smtp-settings.json"))
	if err != nil || st.Mode().Perm() != 0600 {
		t.Fatal("private file required")
	}
	m2, err := New(root, mailer.Config{})
	if err != nil {
		t.Fatal(err)
	}
	cfg, on = m2.Current()
	if !on || cfg.Pass != "old-secret" {
		t.Fatal("settings not persisted")
	}
	req.Host = "other.example.com"
	if m.svc.update(req) == nil {
		t.Fatal("must re-enter secret for another host")
	}
	req.Host = "smtp.example.com"
	req.User = "mail@example.com\r\nBcc:evil@example.com"
	if m.svc.update(req) == nil {
		t.Fatal("header injection accepted")
	}
	req.User = "mail@example.com"
	req.Password = "new-secret"
	if err = m.svc.update(req); err != nil {
		t.Fatal(err)
	}
	enabled = false
	if err = m.svc.update(req); err != nil {
		t.Fatal(err)
	}
	if _, on = m.Current(); on {
		t.Fatal("disable not applied")
	}
}
func TestAuthorizationAndRedaction(t *testing.T) {
	m, err := New(t.TempDir(), mailer.Config{Pass: "hidden"})
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	m.RegisterRoutes(mux)
	for _, role := range []string{"", "user", "admin"} {
		req := httptest.NewRequest("GET", "/api/admin/mail-settings", nil)
		if role != "" {
			req = req.WithContext(ctxutil.WithCurrentUser(req.Context(), ctxutil.User{ID: 1, Role: role}))
		}
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if role == "admin" {
			if rec.Code != 200 || strings.Contains(rec.Body.String(), "hidden") {
				t.Fatal(rec.Body.String())
			}
		} else if rec.Code != 403 {
			t.Fatal("unauthorized access")
		}
	}
}
func TestFailedWriteDoesNotChangeLiveSettings(t *testing.T) {
	root := t.TempDir()
	m, _ := New(root, mailer.Config{})
	blocker := filepath.Join(root, "blocker")
	os.WriteFile(blocker, []byte("file"), 0600)
	m.svc.repo.path = filepath.Join(blocker, "smtp.json")
	enabled := true
	err := m.svc.update(Update{Enabled: &enabled, Host: "smtp.example.com", Port: "465", User: "a@example.com", Password: "secret"})
	if err == nil {
		t.Fatal("expected write failure")
	}
	if _, on := m.Current(); on {
		t.Fatal("failed save must not activate")
	}
}
