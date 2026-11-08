package remote

import "backend/internal/pkg/errs"

// 错误码分段 8xxxx(登记于 internal/pkg/errs 包注释)。
var (
	ErrSessionLimit = errs.New(80009, "每个账号最多同时连接 3 个远程会话，请先断开其他连接")
	ErrConnect      = errs.New(80001, "连接服务器失败,请检查地址、端口与凭证")
	ErrSession      = errs.Unauthorized(80002, "连接已断开或过期,请重新连接服务器")
	ErrInvalidReq   = errs.InvalidParam(80003, "连接参数不完整:需要地址、用户名与密码或私钥")
	ErrPath         = errs.InvalidParam(80004, "路径不合法")
	ErrTooLarge     = errs.InvalidParam(80005, "文件超过大小上限")
	ErrRemote       = errs.New(80006, "服务器文件操作失败")
	ErrHostBlocked  = errs.Forbidden(80007, "目标地址不在允许的远程连接范围内")
	ErrHostKey      = errs.InvalidParam(80008, "未配置可信 SSH 主机指纹，无法安全连接")
)
