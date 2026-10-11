package main

import (
	"encoding/json"
	"fmt"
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
	users, err := user.New(t.TempDir(), nil, nil, slog.New(slog.DiscardHandler), true, false, "invite-admin@example.com", "Admin12345")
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

	login := request("POST", "/api/admin/login", `{"mode":"password","account":"invite-admin@example.com","password":"Admin12345"}`, nil, http.StatusOK)
	adminCookie := login.Result().Cookies()[0]
	var auth struct {
		Data user.AuthResp `json:"data"`
	}
	if err := json.Unmarshal(login.Body.Bytes(), &auth); err != nil {
		t.Fatal(err)
	}
	request("POST", "/api/users/register/invite", `{"phone":"13800001234","password":"Writer123","inviteCode":"Invite_123"}`, nil, http.StatusNotFound)
	codeResp := request("POST", "/api/users/code", `{"target":"new@example.com","scene":"register"}`, nil, http.StatusOK)
	var code struct {
		Data user.SendCodeResp `json:"data"`
	}
	if err := json.Unmarshal(codeResp.Body.Bytes(), &code); err != nil {
		t.Fatal(err)
	}
	body := fmt.Sprintf(`{"account":"new@example.com","password":"Writer123","code":%q,"inviteCode":%q}`, code.Data.DevCode, auth.Data.User.InviteCode)
	registered := request("POST", "/api/users/register", body, nil, http.StatusOK)
	userCookie := registered.Result().Cookies()[0]
	request("GET", "/api/users/me", "", userCookie, http.StatusOK)
	request("GET", "/api/admin/users", "", nil, http.StatusUnauthorized)
	request("GET", "/api/admin/users", "", userCookie, http.StatusUnauthorized)
	list := request("GET", "/api/admin/users", "", adminCookie, http.StatusOK)
	if !strings.Contains(list.Body.String(), `"invitedBy":1`) {
		t.Fatalf("missing invitation relationship: %s", list.Body.String())
	}
}
