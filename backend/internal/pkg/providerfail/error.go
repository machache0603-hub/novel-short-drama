// Package providerfail distinguishes safe failover from ambiguous paid submissions.
package providerfail

import (
	"errors"
	"fmt"
	"net"
)

type Error struct {
	Message      string
	Fault, Retry bool
}

func (e *Error) Error() string { return e.Message }
func HTTP(code int, submit bool) error {
	fault := code == 401 || code == 403 || code == 404 || code == 429 || code >= 500
	// 5xx may be returned after upstream acceptance; never blindly resubmit elsewhere.
	retry := submit && (code == 401 || code == 403 || code == 404 || code == 429)
	return &Error{fmt.Sprintf("生成 API HTTP %d，请检查服务商配置或任务记录", code), fault, retry}
}
func Network(err error, submit bool) error {
	var op *net.OpError
	safe := submit && errors.As(err, &op) && op.Op == "dial"
	return &Error{"生成 API 网络异常；提交状态不明时请核对服务商任务记录", true, safe}
}
func Classify(err error) (fault, retry bool) {
	var e *Error
	if errors.As(err, &e) {
		return e.Fault, e.Retry
	}
	return false, false
}
