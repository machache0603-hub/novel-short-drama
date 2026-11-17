// Package errs 定义统一的业务错误类型与错误码表。
//
// 错误码分段登记(新模块新增分段时必须在此登记):
//
//	0     成功
//	1xxxx 通用错误(参数、鉴权、内部错误等)
//	2xxxx user 模块
//	3xxxx 已废弃(原 novel 模块,分段保留不复用)
//	4xxxx 已废弃(原 drama 模块,分段保留不复用)
//	5xxxx 已废弃(原 workspace 编辑器模块，分段保留不复用)
//	6xxxx workflow 模块(分镜工作流编排)
//	7xxxx asset 模块(素材资产管理)
//	8xxxx remote 模块(远程 Linux 服务器 SSH/SFTP 接入)
//	9xxxx 已废弃(原 category 模块,分段保留不复用)
//	10xxxx admin 模块(管理后台聚合接口)
//	11xxxx 已废弃(原 community 模块,分段保留不复用)
//	12xxxx preset 模块(锦囊:预设提示词与角色卡)
//	14xxxx wallet 模块（用户余额与流水）
//	13xxxx mailsettings 模块（平台邮件配置）
//	15xxxx agent 模块（智能助手）
//	16xxxx billing 模块（统一计量、价格版本与结算）
package errs

import (
	"errors"
	"net/http"
)

// IsNotFound 识别消费者接口返回的标准不存在状态，不依赖其他业务模块的错误码。
func IsNotFound(err error) bool {
	var business *Error
	return errors.As(err, &business) && business.Status == http.StatusNotFound
}

// Error 业务错误,携带业务错误码与映射的 HTTP 状态码。
type Error struct {
	Code    int
	Message string
	Status  int
}

func (e *Error) Error() string { return e.Message }

// New 创建业务错误,默认映射 400。
func New(code int, message string) *Error {
	return withStatus(code, message, http.StatusBadRequest)
}

// InvalidParam 参数错误(400)。
func InvalidParam(code int, message string) *Error {
	return withStatus(code, message, http.StatusBadRequest)
}

// NotFound 资源不存在(404)。
func NotFound(code int, message string) *Error {
	return withStatus(code, message, http.StatusNotFound)
}

// Unauthorized 未登录或凭证无效(401)。
func Unauthorized(code int, message string) *Error {
	return withStatus(code, message, http.StatusUnauthorized)
}

// Forbidden 无权限(403)。
func Forbidden(code int, message string) *Error {
	return withStatus(code, message, http.StatusForbidden)
}

// Conflict 资源冲突(409)。
func Conflict(code int, message string) *Error {
	return withStatus(code, message, http.StatusConflict)
}

// TooManyRequests 请求过于频繁(429)。
func TooManyRequests(code int, message string) *Error {
	return withStatus(code, message, http.StatusTooManyRequests)
}

// ServiceUnavailable 依赖暂不可用(503)。
func ServiceUnavailable(code int, message string) *Error {
	return withStatus(code, message, http.StatusServiceUnavailable)
}

// Internal 服务器内部错误(500)。
func Internal(code int, message string) *Error {
	return withStatus(code, message, http.StatusInternalServerError)
}

func withStatus(code int, message string, status int) *Error {
	return &Error{Code: code, Message: message, Status: status}
}

// 通用错误(1xxxx)。
var (
	ErrInternal       = Internal(10000, "服务器内部错误")
	ErrBadRequestBody = InvalidParam(10001, "请求体格式错误")
	ErrNotReady       = ServiceUnavailable(10006, "服务依赖暂不可用")
)
