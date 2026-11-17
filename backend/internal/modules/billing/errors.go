package billing

import "backend/internal/pkg/errs"

var (
	ErrConflict     = errs.Conflict(160001, "计费记录或价格已更新，请重新核对；未重复扣款")
	ErrNotFound     = errs.NotFound(160002, "计费记录不存在")
	ErrInvalid      = errs.InvalidParam(160003, "计费配置或用量无效")
	ErrUnauthorized = errs.Unauthorized(160004, "请先登录")
	ErrForbidden    = errs.Forbidden(160005, "无权访问这项计费信息")
	ErrReview       = errs.Conflict(160006, "费用需要核对，完整用量和原预留已保留")
)
