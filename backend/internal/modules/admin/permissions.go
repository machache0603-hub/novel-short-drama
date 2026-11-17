package admin

import (
	"context"
	"net/http"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/response"
)

// PermissionModeUniform 表示尚未建立角色系统：所有经服务端验证的管理员同权。
// 后台写操作仍逐一由各接口的管理员校验决定，这里的结果只用于前端显示。
const PermissionModeUniform = "uniform"

// MyPermissionsDTO 当前管理员的后台权限（GET /api/admin/me/permissions）。
// 现阶段 mode=uniform、superAdmin=true、permissions 为空数组：不伪造逐项授权或角色。
type MyPermissionsDTO struct {
	RoleID      string   `json:"roleId"`
	RoleName    string   `json:"roleName"`
	SuperAdmin  bool     `json:"superAdmin"`
	Permissions []string `json:"permissions"`
	Mode        string   `json:"mode"`
}

// MyPermissions 只依据服务端会话中的当前用户：未登录 401；非管理员或只读代看会话 403。
// 不读取客户端提交的任何角色字段。
func (s *service) MyPermissions(ctx context.Context) (MyPermissionsDTO, error) {
	if err := requireAdmin(ctx); err != nil {
		return MyPermissionsDTO{}, err
	}
	if ctxutil.IsReadOnly(ctx) {
		return MyPermissionsDTO{}, ErrForbidden
	}
	return MyPermissionsDTO{RoleID: "admin", RoleName: "管理员", SuperAdmin: true, Permissions: []string{}, Mode: PermissionModeUniform}, nil
}

func (h *handler) myPermissions(w http.ResponseWriter, r *http.Request) {
	dto, err := h.svc.MyPermissions(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}
