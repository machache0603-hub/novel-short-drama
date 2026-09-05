package user

import (
	"crypto/tls"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/pkg/ctxutil"
)

func TestAuthRespDoesNotExposeToken(t *testing.T) {
	data, err := json.Marshal(AuthResp{Token: "secret-token", User: UserDTO{ID: 1}})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), "secret-token") || strings.Contains(string(data), "token") {
		t.Fatalf("原始会话令牌不得进入 JSON 响应: %s", data)
	}
}

func TestSessionCookieSecurity(t *testing.T) {
	h := &handler{cookieSecure: true}
	rec := httptest.NewRecorder()
	h.setSessionCookie(rec, httptest.NewRequest(http.MethodPost, "/api/users/login", nil), "token", 60)
	cookies := rec.Result().Cookies()
	if len(cookies) != 1 {
		t.Fatalf("Set-Cookie 数量异常: %d", len(cookies))
	}
	cookie := cookies[0]
	if cookie.Name != ctxutil.SessionCookieName || !cookie.HttpOnly || !cookie.Secure || cookie.SameSite != http.SameSiteLaxMode || cookie.Path != "/api/" {
		t.Fatalf("Cookie 安全属性异常: %+v", cookie)
	}

	// 即使配置为本地开发模式，后端直接终止 TLS 时也必须自动设置 Secure。
	rec = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/users/login", nil)
	req.TLS = &tls.ConnectionState{}
	(&handler{}).setSessionCookie(rec, req, "token", 60)
	if !rec.Result().Cookies()[0].Secure {
		t.Fatal("TLS 请求的会话 Cookie 必须设置 Secure")
	}
}
