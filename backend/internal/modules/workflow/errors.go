package workflow

import "backend/internal/pkg/errs"

// 本模块错误码使用 6xxxx 段(已在 errs 包注释中登记)。
var (
	ErrNotFound           = errs.NotFound(60001, "工作流不存在")
	ErrInvalidGraph       = errs.InvalidParam(60002, "工作流图不合法:存在环、重复节点或悬空连线")
	ErrRunNotFound        = errs.NotFound(60003, "运行记录不存在")
	ErrAlreadyRun         = errs.Conflict(60004, "该工作流已在运行中")
	ErrEmptyName          = errs.InvalidParam(60005, "工作流名称不能为空")
	ErrInvalidAssist      = errs.InvalidParam(60006, "AI 助手请求不合法:模式不支持或缺少必要内容")
	ErrEmptyFlow          = errs.InvalidParam(60007, "工作流为空,请先添加任务节点")
	ErrInvalidModel       = errs.InvalidParam(60008, "模型配置不完整:名称、接口地址与模型 id 必填")
	ErrModelNotFound      = errs.NotFound(60009, "模型配置不存在")
	ErrInvalidTemplate    = errs.InvalidParam(60010, "模板不完整:标题与提示词必填")
	ErrTemplateNotFound   = errs.NotFound(60011, "任务模板不存在")
	ErrNodeNotFound       = errs.NotFound(60012, "任务节点不存在")
	ErrNoReusableRun      = errs.InvalidParam(60013, "上次运行没有可复用的完整输出,请整体运行")
	ErrEmptyMemoryKey     = errs.InvalidParam(60014, "记忆池键名不能为空")
	ErrUnauthorized       = errs.Unauthorized(60015, "未登录或会话已过期")
	ErrInvalidVideoModel  = errs.InvalidParam(60016, "视频模型配置不合法:名称、模型 id 必填,协议须为已支持的厂商,接口地址须为公网 HTTPS")
	ErrVideoModelNotFound = errs.NotFound(60017, "视频模型配置不存在")
)
