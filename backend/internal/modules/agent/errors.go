package agent

import "backend/internal/pkg/errs"

var (
	ErrNotFound = errs.NotFound(150001, "对话不存在")
	ErrInvalid  = errs.InvalidParam(150002, "智能助手参数不合法")
	ErrReadOnly = errs.Forbidden(150003, "只读会话不能保存对话或操作画布")
	ErrBusy     = errs.New(150004, "当前对话正在回答，或已达到同时进行的两个对话上限")
	ErrConflict = errs.New(150005, "设置已更新，请重新加载后保存")
	// 对话累计费用已到上限：这个对话不能再继续，前端据此提示新建对话。
	ErrLimit = errs.New(150006, "本对话已达到费用上限，请新建对话继续")
	ErrTool  = errs.New(150007, "工具已过期、不可用或结果不合法")
	// 对话剩余额度不够预留下一次模型请求（未到上限但余量太小）。
	ErrRemain = errs.New(150013, "本对话剩余费用额度不足以预留下一次请求，请新建对话继续")
	// 对话属于其他画布：只能查看，不改挂到当前画布。
	ErrCanvas = errs.New(150014, "这个对话属于其他画布，只能查看；请在原画布继续，或在当前画布新建对话")
// 参考图 AI 匹配（核对窗口里的一次性请求）。
	ErrMatchUnavailable = errs.New(150017, "当前服务未开启参考图 AI 匹配")
	ErrMatchVision      = errs.InvalidParam(150018, "所选模型不支持识别图片，请关闭“同时识别图片”或换用支持图片的模型")
	ErrMatchBusy        = errs.New(150019, "上一次 AI 匹配还在进行，请稍候")
	ErrMatchFailed      = errs.New(150020, "AI 匹配未完成，请核对模型和余额后重试；结果不明的请求不会自动重发")
	ErrMatchReserve     = errs.New(150021, "这次 AI 匹配的预估费用超过了单次预扣上限，请减少识别的图片或换用更便宜的模型")
	ErrMatchImages      = errs.InvalidParam(150022, "所选图片都无法生成缩略图，请关闭“同时识别图片”后重试")
	// 模型连续两次只给出不合法的工具调用。
	ErrToolLoop = errs.New(150015, "助手连续给出不合法的工具调用，本轮已中断；可以换个说法或换个模型后继续")
)
