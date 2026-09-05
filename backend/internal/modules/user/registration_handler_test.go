package user

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestInviteRegistrationHTTP(t *testing.T) {
	svc := newTestService(t)
	if _, err := svc.AdminUpdateRegistrationSettings(inviteAdminContext(), UpdateRegistrationSettingsReq{InviteEnabled: true, InviteCode: "Invite_123"}); err != nil {
		t.Fatal(err)
	}
	h := &handler{svc: svc, inviteLimits: newLoginLimiter()}
	mux := http.NewServeMux()
	(&Module{svc: svc, h: h}).RegisterRoutes(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/users/registration-options", nil))
	if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), "Hash") || strings.Contains(rec.Body.String(), "Invite_123") || strings.Contains(rec.Body.String(), "hasInviteCode") {
		t.Fatalf("公开配置异常: %s", rec.Body.String())
	}
	rec = httptest.NewRecorder()
	body := `{"phone":"13800001234","password":"Writer123","inviteCode":"Invite_123"}`
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/users/register/invite", strings.NewReader(body)))
	if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), "token") {
		t.Fatalf("注册响应异常: %s", rec.Body.String())
	}
	cookies := rec.Result().Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly || cookies[0].Path != "/api/" {
		t.Fatal("注册必须设置安全会话 Cookie")
	}
	if _, err := svc.ValidateToken(context.Background(), cookies[0].Value); err != nil {
		t.Fatalf("Cookie 无法登录: %v", err)
	}
	for i := 0; i <= accountFailLimit; i++ {
		rec = httptest.NewRecorder()
		body = `{"phone":"13900001234","password":"Writer123","inviteCode":"Wrong_123"}`
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/users/register/invite", strings.NewReader(body)))
	}
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("连续错误应限流: %d", rec.Code)
	}
	var payload struct {
		Code int `json:"code"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil || payload.Code != 20022 {
		t.Fatalf("限流错误码异常: %s", rec.Body.String())
	}
}
