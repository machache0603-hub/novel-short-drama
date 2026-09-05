package middleware

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/pkg/ctxutil"
)

type testSessionValidator struct{}

func (testSessionValidator) ValidateToken(_ context.Context, token string) (ctxutil.User, error) {
	if token == "valid-token" {
		return ctxutil.User{ID: 7, Name: "测试用户", Role: "user"}, nil
	}
	return ctxutil.User{}, context.Canceled
}

func TestAuthCookieAndRequireAuth(t *testing.T) {
	var gotUser ctxutil.User
	inner := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotUser, _ = ctxutil.CurrentUser(r.Context())
		w.WriteHeader(http.StatusNoContent)
	})
	h := Auth(testSessionValidator{})(RequireAuth(inner))

	req := httptest.NewRequest(http.MethodGet, "/api/workflows", nil)
	req.AddCookie(&http.Cookie{Name: ctxutil.SessionCookieName, Value: "valid-token"})
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent || gotUser.ID != 7 {
		t.Fatalf("Cookie 会话未写入上下文: status=%d user=%+v", rec.Code, gotUser)
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/workflows", nil))
	if rec.Code != http.StatusUnauthorized || !strings.Contains(rec.Body.String(), `"code":10004`) {
		t.Fatalf("匿名请求应返回统一 401: status=%d body=%s", rec.Code, rec.Body.String())
	}
}

func TestRequireAdmin(t *testing.T) {
	called := false
	inner := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		called = true
		w.WriteHeader(http.StatusNoContent)
	})
	h := RequireAdmin(inner)

	userReq := httptest.NewRequest(http.MethodGet, "/api/admin/stats", nil)
	userReq = userReq.WithContext(ctxutil.WithCurrentUser(userReq.Context(), ctxutil.User{ID: 2, Role: "user"}))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, userReq)
	if rec.Code != http.StatusForbidden || called {
		t.Fatalf("普通用户不得进入管理路由: status=%d called=%v", rec.Code, called)
	}

	adminReq := httptest.NewRequest(http.MethodGet, "/api/admin/stats", nil)
	adminReq = adminReq.WithContext(ctxutil.WithCurrentUser(adminReq.Context(), ctxutil.User{ID: 1, Role: "admin"}))
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, adminReq)
	if rec.Code != http.StatusNoContent || !called {
		t.Fatalf("管理员应正常通过: status=%d called=%v", rec.Code, called)
	}
}

func TestCORSAllowlistBlocksRequestsBeforeHandler(t *testing.T) {
	called := false
	inner := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		called = true
		w.WriteHeader(http.StatusNoContent)
	})
	h := CORS([]string{"https://app.example.com"})(inner)

	allowed := httptest.NewRequest(http.MethodPost, "/api/workflows", nil)
	allowed.Header.Set("Origin", "https://app.example.com")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, allowed)
	if rec.Code != http.StatusNoContent || rec.Header().Get("Access-Control-Allow-Origin") != "https://app.example.com" || rec.Header().Get("Access-Control-Allow-Credentials") != "true" {
		t.Fatalf("白名单 CORS 响应错误: status=%d headers=%v", rec.Code, rec.Header())
	}

	called = false
	blocked := httptest.NewRequest(http.MethodPost, "/api/workflows", nil)
	blocked.Header.Set("Origin", "https://evil.example.com")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, blocked)
	if rec.Code != http.StatusForbidden || called {
		t.Fatalf("非白名单来源必须在业务处理前拦截: status=%d called=%v", rec.Code, called)
	}
}

func TestSecurityHeaders(t *testing.T) {
	rec := httptest.NewRecorder()
	SecurityHeaders(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/health", nil))
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" || rec.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatalf("缺少 API 安全响应头: %v", rec.Header())
	}
}
