package admin

import "backend/internal/pkg/errs"

var (
	ErrUnauthorized       = errs.Unauthorized(100001, "未登录或会话已过期")
	ErrForbidden          = errs.Forbidden(100002, "仅管理员可执行此操作")
	ErrInvalidUser        = errs.InvalidParam(100003, "用户 id 无效")
	ErrInvalidDays        = errs.InvalidParam(100004, "days 参数无效")
	ErrContentUnavailable = errs.Internal(100005, "用户内容查看暂不可用")
)
