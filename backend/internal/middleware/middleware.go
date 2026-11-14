// Package middleware 横切中间件:请求日志、panic 恢复、CORS、会话鉴权。
package middleware

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
)

// Chain 依次包裹中间件,列表中靠前的在最外层执行。
func Chain(h http.Handler, mws ...func(http.Handler) http.Handler) http.Handler {
	for i := len(mws) - 1; i >= 0; i-- {
		h = mws[i](h)
	}
	return h
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *statusWriter) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

// RequestLog 为每个请求生成 request id 注入 ctx,并记录结构化访问日志。
func RequestLog(logger *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			id := newRequestID()
			sw := &statusWriter{ResponseWriter: w, status: http.StatusOK}
			start := time.Now()
			next.ServeHTTP(sw, r.WithContext(ctxutil.WithRequestID(r.Context(), id)))
			logger.Info("http request",
				slog.String("requestID", id),
				slog.String("method", r.Method),
				slog.String("path", r.URL.Path),
				slog.Int("status", sw.status),
				slog.Duration("cost", time.Since(start)),
			)
		})
	}
}

// Recover 捕获 handler panic,返回 500 并记录日志。
func Recover(logger *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			defer func() {
				if rec := recover(); rec != nil {
					logger.Error("panic recovered",
						slog.String("requestID", ctxutil.RequestID(r.Context())),
						slog.String("path", r.URL.Path),
						slog.Any("panic", rec),
					)
					response.Error(w, errs.ErrInternal)
				}
			}()
			next.ServeHTTP(w, r)
		})
	}
}

// CORS 仅允许白名单来源携带会话 Cookie 跨域访问 API。
func CORS(origins []string) func(http.Handler) http.Handler {
	allowed := make(map[string]struct{}, len(origins))
	for _, origin := range origins {
		origin = strings.TrimSpace(origin)
		if origin != "" && origin != "*" {
			allowed[origin] = struct{}{}
		}
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			origin := r.Header.Get("Origin")
			// Extension workers have no cookie privileges. Only the dedicated
			// narrow-token routes accept extension origins; normal APIs retain
			// the configured site whitelist.
			extensionWorker := (strings.HasPrefix(r.URL.Path, "/api/browser-video/") || strings.HasPrefix(r.URL.Path, "/api/canvas-video/")) && validExtensionOrigin(origin)
			if origin != "" {
				if _, ok := allowed[origin]; !ok && !extensionWorker {
					response.Error(w, errs.Forbidden(10005, "不允许的跨域来源"))
					return
				} else {
					w.Header().Set("Access-Control-Allow-Origin", origin)
					if !extensionWorker {
						w.Header().Set("Access-Control-Allow-Credentials", "true")
					}
					w.Header().Add("Vary", "Origin")
				}
			}
			w.Header().Set("Access-Control-Allow-Methods", "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-Remote-Session")
			if extensionWorker {
				w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Canvas-Job-Attempt, X-Canvas-References-Version, X-Canvas-Client-Version, X-Canvas-Retry-Version, X-Canvas-Session-ID, X-Canvas-Worker-ID, X-Browser-Job-Attempt, X-Browser-Pool-Version, X-Browser-Review-Retry-Version, X-Browser-Native-References-Version, X-Browser-Batch-Version")
			}
			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func validExtensionOrigin(origin string) bool {
	const prefix = "chrome-extension://"
	if !strings.HasPrefix(origin, prefix) || len(origin) != len(prefix)+32 {
		return false
	}
	for _, ch := range strings.TrimPrefix(origin, prefix) {
		if ch < 'a' || ch > 'p' {
			return false
		}
	}
	return true
}

// SecurityHeaders 为所有 API 响应设置浏览器安全基线。
func SecurityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		next.ServeHTTP(w, r)
	})
}

// SessionValidator 会话校验能力(消费者定义接口,由 user 模块的 Service 天然满足)。
type SessionValidator interface {
	ValidateToken(ctx context.Context, token string) (ctxutil.User, error)
}

// Auth 优先解析 Authorization: Bearer 令牌，并兼容浏览器 HttpOnly Cookie；
// 校验通过后把当前用户与令牌写入 ctx。是否必须登录由路由上的 RequireAuth 决定。
func Auth(v SessionValidator) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			token := ""
			legacyAdmin := false
			if !strings.HasPrefix(r.URL.Path, "/api/admin/") {
				if value, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer "); ok {
					token = value
				}
			}
			if token == "" {
				if strings.HasPrefix(r.URL.Path, "/api/admin/") {
					token, legacyAdmin = adminCookieToken(r)
				} else if cookie, err := r.Cookie(ctxutil.SessionCookieName); err == nil {
					token = cookie.Value
				}
			}
			if token != "" {
				if u, err := v.ValidateToken(r.Context(), token); err == nil {
					if legacyAdmin && u.Role == "admin" && !strings.HasSuffix(r.URL.Path, "/logout") {
						migrateAdminCookie(w, token)
					}
					ctx := ctxutil.WithCurrentUser(r.Context(), u)
					ctx = ctxutil.WithAuthToken(ctx, token)
					r = r.WithContext(ctx)
				}
			}
			next.ServeHTTP(w, r)
		})
	}
}

// RequireAuth 拒绝未通过 Auth 中间件认证的请求。
func RequireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, ok := ctxutil.CurrentUser(r.Context()); !ok {
			response.Error(w, errs.Unauthorized(10004, "未登录或会话已过期"))
			return
		}
		next.ServeHTTP(w, r)
	})
}

// RequireAdmin 仅允许管理员访问管理端接口；调用前仍需经过 Auth。
func RequireAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u, ok := ctxutil.CurrentUser(r.Context())
		if !ok {
			response.Error(w, errs.Unauthorized(10004, "未登录或会话已过期"))
			return
		}
		if u.Role != "admin" {
			response.Error(w, errs.Forbidden(10005, "无权限执行此操作"))
			return
		}
		next.ServeHTTP(w, r)
	})
}

func newRequestID() string {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return "unknown"
	}
	return hex.EncodeToString(b)
}
