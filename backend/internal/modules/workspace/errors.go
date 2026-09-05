package workspace

import "backend/internal/pkg/errs"

// 本模块错误码使用 5xxxx 段(已在 errs 包注释中登记)。
var (
	ErrNotFound     = errs.NotFound(50001, "文件或目录不存在")
	ErrInvalidPath  = errs.InvalidParam(50002, "非法路径")
	ErrExists       = errs.Conflict(50003, "同名文件或目录已存在")
	ErrTooLarge     = errs.InvalidParam(50004, "文件过大,无法在线编辑")
	ErrUnsupported  = errs.InvalidParam(50005, "不支持在线编辑此类型文件")
	ErrInvalidQuery = errs.InvalidParam(50006, "搜索关键词为空或过长")
	ErrUnauthorized = errs.Unauthorized(50007, "未登录或会话已过期")
)
