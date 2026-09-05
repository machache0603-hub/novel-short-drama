package main

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/middleware"
	"backend/internal/modules/admin"
	"backend/internal/modules/user"
)

// 使用独立文件存储，覆盖实际模块装配、管理员鉴权与会话 Cookie。
func TestInviteRegistrationEndToEnd(t *testing.T) {
	users, err := user.New(t.TempDir(), nil, nil, slog.New(slog.DiscardHandler), false, false, "invite-admin@example.com", "Admin12345")
	if err != nil {
		t.Fatal(err)
	}
	admins := admin.New(adminUserManager{svc: users.Service()})
	mux := http.NewServeMux()
	users.RegisterRoutes(mux)
	adminMux := http.NewServeMux()
	admins.RegisterRoutes(adminMux)
	mux.Handle("/api/admin/", middleware.RequireAdmin(adminMux))
	handler := middleware.Auth(users.Service())(mux)
	request := func(method, path, body string, cookie *http.Cookie, status int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if cookie != nil {
			req.AddCookie(cookie)
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("%s %s: HTTP %d, want %d: %s", method, path, rec.Code, status, rec.Body.String())
		}
		return rec
	}
	settingsPath := "/api/admin/registration-settings"
	request("GET", settingsPath, "", nil, http.StatusUnauthorized)
	request("PUT", settingsPath, `{"inviteEnabled":true,"inviteCode":"Invite_123"}`, nil, http.StatusUnauthorized)
	login := request("POST", "/api/users/login", `{"mode":"password","account":"invite-admin@example.com","password":"Admin12345"}`, nil, http.StatusOK)
	adminCookie := login.Result().Cookies()[0]
	request("PUT", settingsPath, `{}`, adminCookie, http.StatusBadRequest)
	request("PUT", settingsPath, `{"inviteEnabled":true}`, adminCookie, http.StatusBadRequest)
	request("PUT", settingsPath, `{"inviteEnabled":true,"inviteCode":"Invite_123"}`, adminCookie, http.StatusOK)
	options := request("GET", "/api/users/registration-options", "", nil, http.StatusOK)
	var result struct {
		Data user.RegistrationOptionsDTO `json:"data"`
	}
	if err := json.Unmarshal(options.Body.Bytes(), &result); err != nil || !result.Data.InviteEnabled {
		t.Fatalf("公开开关未同步: %s", options.Body.String())
	}
	request("POST", "/api/users/register/invite", `{"phone":"13800001234","password":"Writer123","inviteCode":"Wrong_123"}`, nil, http.StatusBadRequest)
	registered := request("POST", "/api/users/register/invite", `{"phone":"13800001234","password":"Writer123","inviteCode":"Invite_123"}`, nil, http.StatusOK)
	userCookie := registered.Result().Cookies()[0]
	request("GET", "/api/users/me", "", userCookie, http.StatusOK)
	request("GET", settingsPath, "", userCookie, http.StatusForbidden)
	request("PUT", settingsPath, `{"inviteEnabled":false}`, userCookie, http.StatusForbidden)
	request("POST", "/api/users/register/invite", `{"phone":"13800001234","password":"Writer123","inviteCode":"Invite_123"}`, nil, http.StatusConflict)
	request("PUT", settingsPath, `{"inviteEnabled":false}`, adminCookie, http.StatusOK)
	request("POST", "/api/users/register/invite", `{"phone":"13900001234","password":"Writer123","inviteCode":"Invite_123"}`, nil, http.StatusForbidden)
	request("POST", "/api/users/login", `{"mode":"password","account":"13800001234","password":"Writer123"}`, nil, http.StatusOK)
}
