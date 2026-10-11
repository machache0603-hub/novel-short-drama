package admin

import (
	"context"
	"net/http"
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

// RegisterUserViewRoutes mounts the same business handlers used by the user
// app below an administrator-only, read-only namespace. The whitelist is
// deliberately kept here so a future mutating endpoint cannot become
// available merely because it was added to the shared mux.
func RegisterUserViewRoutes(mux *http.ServeMux, downstream http.Handler, resolve UserViewResolver) {
	mux.HandleFunc("/api/admin/users/{id}/view/{rest...}", func(w http.ResponseWriter, r *http.Request) {
		targetPath := "/api/" + strings.TrimPrefix(r.PathValue("rest"), "/")
		if !allowedViewRequest(r.Method, targetPath) {
			response.Error(w, errs.Forbidden(10003, "管理员查看模式为只读"))
			return
		}
		id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil || id <= 0 || resolve(r.Context(), id) != nil {
			response.Error(w, errs.NotFound(10004, "用户不存在"))
			return
		}
		ctx := ctxutil.WithReadOnly(ctxutil.WithCurrentUser(r.Context(), ctxutil.User{ID: id, Role: "user"}), true)
		req := r.Clone(ctx)
		req.URL.Path = targetPath
		req.RequestURI = ""
		downstream.ServeHTTP(w, req)
	})
}

func allowedViewRequest(method, path string) bool {
	if method == http.MethodPost {
		return viewOutputPath.MatchString(path)
	}
	if method != http.MethodGet {
		return false
	}
	return path == "/api/users/me" ||
		path == "/api/wallet" ||
		strings.HasPrefix(path, "/api/workspace/") ||
		path == "/api/workflows" || strings.HasPrefix(path, "/api/workflows/") ||
		path == "/api/assets" || strings.HasPrefix(path, "/api/assets/") ||
		strings.HasPrefix(path, "/api/presets/")
}
