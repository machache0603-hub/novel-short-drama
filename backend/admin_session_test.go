package main

import (
	"backend/internal/middleware"
	"backend/internal/modules/user"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAdminAndPublicSessionsAreIndependent(t *testing.T) {
	m, err := user.New(t.TempDir(), nil, nil, slog.New(slog.DiscardHandler), true, false, "admin@example.com", "Admin12345")
	if err != nil {
		t.Fatal(err)
	}
	code, err := m.Service().SendCode(context.Background(), user.SendCodeReq{Target: "writer@example.com", Scene: "register"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = m.Service().Register(context.Background(), user.RegisterReq{Account: "writer@example.com", Code: code.DevCode, Password: "Writer12345"}); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	m.RegisterRoutes(mux)
	mux.Handle("/api/admin/probe", middleware.RequireAdmin(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(204) })))
	server := httptest.NewTLSServer(middleware.Auth(m.Service())(mux))
	defer server.Close()
	jar, _ := cookiejar.New(nil)
	client := server.Client()
	client.Jar = jar
	call := func(method, path, body string, status int) map[string]any {
		t.Helper()
		req, _ := http.NewRequest(method, server.URL+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != status {
			t.Fatalf("%s status %d want %d", path, resp.StatusCode, status)
		}
		var data map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&data)
		return data
	}
	call("POST", "/api/admin/login", `{"mode":"password","account":"admin@example.com","password":"Admin12345"}`, 200)
	call("POST", "/api/users/login", `{"mode":"password","account":"writer@example.com","password":"Writer12345"}`, 200)
	call("GET", "/api/admin/probe", "", 204)
	if call("GET", "/api/users/me", "", 200)["data"].(map[string]any)["role"] != "user" {
		t.Fatal("public login overwritten")
	}
	call("POST", "/api/admin/login", `{"mode":"password","account":"writer@example.com","password":"Writer12345"}`, 403)
	call("GET", "/api/admin/probe", "", 204)
	call("POST", "/api/users/logout", "", 200)
	call("GET", "/api/admin/probe", "", 204)
	call("POST", "/api/users/login", `{"mode":"password","account":"writer@example.com","password":"Writer12345"}`, 200)
	call("POST", "/api/admin/logout", "", 200)
	call("GET", "/api/admin/probe", "", 401)
	call("GET", "/api/users/me", "", 200)
}
