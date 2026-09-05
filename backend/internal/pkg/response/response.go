// Package response 统一的 HTTP 响应输出,禁止在 handler 里手写 json.NewEncoder。
package response

import (
	"encoding/json"
	"errors"
	"net/http"

	"backend/internal/pkg/errs"
)

type payload struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    any    `json:"data,omitempty"`
}

// OK 输出成功响应:{"code":0,"message":"ok","data":...}。
func OK(w http.ResponseWriter, data any) {
	writeJSON(w, http.StatusOK, payload{Code: 0, Message: "ok", Data: data})
}

// Error 输出错误响应:errs 错误映射对应 HTTP 状态与业务码,
// 其余一律按 500 返回笼统信息(内部错误详情只进日志,不下发客户端)。
func Error(w http.ResponseWriter, err error) {
	var be *errs.Error
	if errors.As(err, &be) {
		writeJSON(w, be.Status, payload{Code: be.Code, Message: be.Message})
		return
	}
	writeJSON(w, http.StatusInternalServerError, payload{Code: errs.ErrInternal.Code, Message: errs.ErrInternal.Message})
}

func writeJSON(w http.ResponseWriter, status int, p payload) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(p)
}
