package admin

import (
	"context"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
)

// UserViewResolver verifies that a target account exists and returns the
// context used by the normal user services while the outer request remains an
// authenticated administrator request.
type UserViewResolver func(context.Context, int64) error

var viewOutputPath = regexp.MustCompile(`^/api/workflows/[^/]+/runs/[^/]+/outputs$`)
var viewAgentThread = regexp.MustCompile(`^/api/agent/threads/[a-f0-9]{32}$`)
var viewAgentAction = regexp.MustCompile(`^/api/agent/threads/[a-f0-9]{32}/(?:messages|tool-results|stop)$`)

func allowedAgentView(method, path string) bool {
	switch method {
	case http.MethodGet:
		return path == "/api/agent/skills" || path == "/api/agent/threads" || viewAgentThread.MatchString(path)
	case http.MethodPost:
		return path == "/api/agent/threads" || viewAgentAction.MatchString(path)
	case http.MethodDelete, http.MethodPatch:
		// 管理员本人的助手对话：删除与改名。
		return viewAgentThread.MatchString(path)
	}
	return false
}

// RegisterUserViewRoutes mounts the same business handlers used by the user
// app below an administrator-only, read-only namespace. The whitelist is
// deliberately kept here so a future mutating endpoint cannot become
// available merely because it was added to the shared mux.
func RegisterUserViewRoutes(mux *http.ServeMux, downstream http.Handler, resolve UserViewResolver) {
	mux.HandleFunc("/api/admin/users/{id}/view/{rest...}", func(w http.ResponseWriter, r *http.Request) {
		targetPath, valid := cleanViewPath(r.PathValue("rest"))
		if !valid || !allowedViewRequest(r.Method, targetPath) {
			response.Error(w, errs.Forbidden(10003, "管理员查看模式为只读"))
			return
		}
		id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil || id <= 0 || resolve(r.Context(), id) != nil {
			response.Error(w, errs.NotFound(10004, "用户不存在"))
			return
		}
		ctx := ctxutil.WithAuthToken(ctxutil.WithReadOnly(ctxutil.WithCurrentUser(r.Context(), ctxutil.User{ID: id, Role: "user"}), true), "")
		if strings.HasPrefix(targetPath, "/api/agent/") {
			actor, ok := ctxutil.CurrentUser(r.Context())
			if !ok || actor.Role != "admin" {
				response.Error(w, errs.Forbidden(10003, "需要管理员身份"))
				return
			}
			ctx = ctxutil.WithViewActor(ctx, actor)
		}
		req := r.Clone(ctx)
		req.URL.Path = targetPath
		req.URL.RawPath = ""
		req.RequestURI = ""
		downstream.ServeHTTP(w, req)
	})
}

func cleanViewPath(rest string) (string, bool) {
	// Reject encoded traversal too; do not depend on ServeMux's redirects.
	decoded := rest
	for i := 0; i < 3; i++ {
		if strings.ContainsAny(decoded, "\\\x00") {
			return "", false
		}
		for _, part := range strings.Split(decoded, "/") {
			if part == ".." || part == "." {
				return "", false
			}
		}
		next, err := url.PathUnescape(decoded)
		if err != nil {
			return "", false
		}
		if next == decoded {
			break
		}
		decoded = next
	}
	if strings.Contains(decoded, "%") {
		return "", false
	}
	if strings.ContainsAny(decoded, "\\\x00") {
		return "", false
	}
	for _, part := range strings.Split(decoded, "/") {
		if part == ".." || part == "." {
			return "", false
		}
	}
	return path.Clean("/api/" + strings.TrimPrefix(rest, "/")), true
}

func allowedViewRequest(method, path string) bool {
	if strings.HasPrefix(path, "/api/agent/") {
		return allowedAgentView(method, path)
	}
	// Read-only viewers refresh snapshots. Do not keep a stream alive past
	// revocation of the parent administrator session.
	if strings.HasSuffix(path, "/events") {
		return false
	}
	if method == http.MethodPost {
		return viewOutputPath.MatchString(path)
	}
	if method != http.MethodGet {
		return false
	}
	return path == "/api/users/me" ||
		path == "/api/wallet" ||
		path == "/api/workflows" || strings.HasPrefix(path, "/api/workflows/") ||
		path == "/api/assets" || strings.HasPrefix(path, "/api/assets/") ||
		strings.HasPrefix(path, "/api/presets/")
}
