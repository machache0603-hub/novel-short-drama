package agent

import "backend/internal/pkg/errs"

var (
	ErrNotFound = errs.NotFound(150001, "对话不存在")
	ErrInvalid  = errs.InvalidParam(150002, "智能助手参数不合法")
	ErrReadOnly = errs.Forbidden(150003, "只读会话不能保存对话或操作画布")
	ErrBusy     = errs.New(150004, "当前对话正在回答，或已达到同时进行的两个对话上限")
	ErrConflict = errs.New(150005, "设置已更新，请重新加载后保存")
	ErrLimit    = errs.New(150006, "已达到本次对话费用上限，或剩余额度不足以预留请求")
	ErrTool     = errs.New(150007, "工具已过期、不可用或结果不合法")
)
