package main

import (
	"backend/internal/middleware"
	"backend/internal/modules/admin"
	"backend/internal/modules/user"
	"backend/internal/pkg/ctxutil"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// GET /api/admin/me/permissions 沿用 main.go 的后台链路：AdminBoundary（独立后台来源）→ Auth（只认后台 Cookie）
// → RequireAdmin；结果只由服务端会话决定，不受客户端提交的角色字段影响。
func TestAdminPermissionsRequireVerifiedAdminSession(t *testing.T) {
	users, err := user.New(t.TempDir(), nil, nil, slog.New(slog.DiscardHandler), true, false, "admin@example.com", "Admin12345")
	if err != nil {
		t.Fatal(err)
	}
	code, err := users.Service().SendCode(context.Background(), user.SendCodeReq{Target: "writer@example.com", Scene: "register"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = users.Service().Register(context.Background(), user.RegisterReq{Account: "writer@example.com", Code: code.DevCode, Password: "Writer12345"}); err != nil {
		t.Fatal(err)
	}
	writer, err := users.Service().Login(context.Background(), user.LoginReq{Mode: "password", Account: "writer@example.com", Password: "Writer12345"})
	if err != nil {
		t.Fatal(err)
	}
	adminLogin, err := users.Service().Login(context.Background(), user.LoginReq{Mode: "password", Account: "admin@example.com", Password: "Admin12345"})
	if err != nil {
		t.Fatal(err)
	}

	mux, protected := http.NewServeMux(), http.NewServeMux()
	users.RegisterRoutes(mux)
	admin.New(nil).RegisterRoutes(protected)
	mux.Handle("/api/admin/", middleware.RequireAdmin(protected))
	const adminOrigin = "https://admin.example.test"
	handler := middleware.Chain(mux, middleware.AdminBoundary(adminOrigin), middleware.Auth(users.Service()))

	call := func(t *testing.T, prepare func(*http.Request)) (int, map[string]any) {
		t.Helper()
		req := httptest.NewRequest("GET", "https://admin.example.test/api/admin/me/permissions?role=superadmin", nil)
		req.Header.Set("X-Admin-Role", "superadmin")
		if prepare != nil {
			prepare(req)
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		var body map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &body)
		return rec.Code, body
	}
	adminCookie := func(token string) func(*http.Request) {
		return func(r *http.Request) {
			r.AddCookie(&http.Cookie{Name: ctxutil.AdminSessionCookieName, Value: token})
		}
	}

	cases := []struct {
		name    string
		prepare func(*http.Request)
		status  int
	}{
		{"未登录", nil, 401},
		{"普通用户的站内 Cookie 不用于后台", func(r *http.Request) {
			r.AddCookie(&http.Cookie{Name: ctxutil.SessionCookieName, Value: writer.Token})
		}, 401},
		{"普通用户的 Bearer 令牌不用于后台", func(r *http.Request) { r.Header.Set("Authorization", "Bearer "+writer.Token) }, 401},
		{"普通用户会话放入后台 Cookie", adminCookie(writer.Token), 403},
		{"管理员会话但来自其他来源", func(r *http.Request) {
			adminCookie(adminLogin.Token)(r)
			r.Header.Set("Origin", "https://evil.example.test")
		}, 403},
		{"管理员会话但跨站请求", func(r *http.Request) {
			adminCookie(adminLogin.Token)(r)
			r.Header.Set("Sec-Fetch-Site", "cross-site")
		}, 403},
		{"失效的后台令牌", adminCookie("not-a-session"), 401},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			status, body := call(t, c.prepare)
			if status != c.status {
				t.Fatalf("status %d want %d body %v", status, c.status, body)
			}
			if data, ok := body["data"].(map[string]any); ok && data != nil {
				t.Fatalf("拒绝时不得返回权限：%v", data)
			}
		})
	}

	status, body := call(t, func(r *http.Request) {
		adminCookie(adminLogin.Token)(r)
		r.Header.Set("Origin", adminOrigin)
	})
	if status != 200 {
		t.Fatalf("管理员读取权限 status %d body %v", status, body)
	}
	data := body["data"].(map[string]any)
	if data["mode"] != admin.PermissionModeUniform || data["superAdmin"] != true || data["roleId"] != "admin" {
		t.Fatalf("应明确返回“所有管理员同权”模式：%v", data)
	}
	if list, ok := data["permissions"].([]any); !ok || len(list) != 0 {
		t.Fatalf("尚无角色系统时不逐项授予：%v", data["permissions"])
	}
	if strings.Contains(fmtJSON(body), "superadmin") {
		t.Fatal("客户端提交的角色字段不得进入结果")
	}
}

// 只读代看会话即使携带管理员身份也不能读取后台权限。
func TestAdminPermissionsRejectReadOnlyViewContext(t *testing.T) {
	svc := admin.New(nil).Service()
	ctx := ctxutil.WithReadOnly(ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"}), true)
	if _, err := svc.MyPermissions(ctx); !errors.Is(err, admin.ErrForbidden) {
		t.Fatalf("只读会话应被拒绝：%v", err)
	}
	ctx = ctxutil.WithReadOnly(ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2, Role: "user"}), true)
	if _, err := svc.MyPermissions(ctx); !errors.Is(err, admin.ErrForbidden) {
		t.Fatalf("代看的普通用户身份应被拒绝：%v", err)
	}
}

func fmtJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}
