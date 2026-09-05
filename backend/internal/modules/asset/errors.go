package asset

import "backend/internal/pkg/errs"

// 错误码分段 7xxxx(登记于 internal/pkg/errs 包注释)。
var (
	ErrNotFound      = errs.NotFound(70001, "资产不存在")
	ErrInvalidPath   = errs.InvalidParam(70002, "路径不合法")
	ErrExists        = errs.InvalidParam(70003, "同名文件或目录已存在")
	ErrTooLarge      = errs.InvalidParam(70004, "文件超过大小上限(200MB)")
	ErrEmptyUpload   = errs.InvalidParam(70005, "没有收到可上传的文件")
	ErrInvalidName   = errs.InvalidParam(70006, "名称不合法")
	ErrUnauthorized  = errs.Unauthorized(70007, "未登录或会话已过期")
	ErrBatchTooLarge = errs.InvalidParam(70008, "整批上传超过大小上限(256MB)")
)
