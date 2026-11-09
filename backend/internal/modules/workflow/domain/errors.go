package domain

import (
	"backend/internal/pkg/errs"
	"fmt"
)

// 本模块错误码使用 6xxxx 段(已在 errs 包注释中登记)。
var (
	ErrInvalidRunScope       = errs.InvalidParam(60028, "请选择起始任务，仅支持运行当前任务或当前任务及下游")
	ErrImageModelUnavailable = errs.InvalidParam(60022, "请选择管理员已启用的生图模型，或先上传图片")
	ErrInvalidImage          = errs.InvalidParam(60023, "图片任务版本状态异常，请刷新画布；仍失败请联系客服并提供任务编号")
	ErrInvalidGroups         = errs.InvalidParam(60021, "画布分组不合法:名称需为1–80字，任务必须存在且只能属于一个分组")
	ErrNotFound              = errs.NotFound(60001, "工作流不存在")
	ErrInvalidGraph          = errs.InvalidParam(60002, "工作流图不合法:存在环、重复节点或悬空连线")
	ErrRunNotFound           = errs.NotFound(60003, "运行记录不存在")
	ErrAlreadyRun            = errs.Conflict(60004, "该工作流已在运行中")
	ErrEmptyName             = errs.InvalidParam(60005, "工作流名称不能为空")
	ErrInvalidAssist         = errs.InvalidParam(60006, "AI 助手请求不合法:模式不支持或缺少必要内容")
	ErrEmptyFlow             = errs.InvalidParam(60007, "工作流为空,请先添加任务节点")
	ErrInvalidModel          = errs.InvalidParam(60008, "模型配置不完整:名称、接口地址与模型 id 必填")
	ErrModelNotFound         = errs.NotFound(60009, "模型配置不存在")
	ErrInvalidTemplate       = errs.InvalidParam(60010, "模板不完整:标题与提示词必填")
	ErrTemplateNotFound      = errs.NotFound(60011, "任务模板不存在")
	ErrNodeNotFound          = errs.NotFound(60012, "任务节点不存在")
	ErrNoReusableRun         = errs.InvalidParam(60013, "上游任务尚无完整输出，请先运行上游任务")
	ErrUnauthorized          = errs.Unauthorized(60015, "未登录或会话已过期")
	ErrInvalidVideoModel     = errs.InvalidParam(60016, "视频模型配置不合法:名称、模型 id 必填,协议须为已支持的厂商,接口地址须为公网 HTTPS")
	ErrVideoModelNotFound    = errs.NotFound(60017, "视频模型配置不存在")
	ErrInvalidPorts          = errs.InvalidParam(60018, "输入/输出接口不合法:输入、输出各最多8个，名称1–40字，位置须为上/下/左/右，连线必须连接已存在的输出与输入接口")
	ErrVideoModelRequired    = errs.InvalidParam(60019, "视频任务尚未选择模型，请打开视频块配置 H3 和 ComfyUI Token；仅测试时请明确选择内置模拟")
)

// 60020 表示视频基础配置未就绪；保留内部错误链及可操作的安全提示。
func InvalidVideoConfiguration(err error) error {
	return fmt.Errorf("%w: %w", errs.InvalidParam(60020, "视频模型配置未就绪："+err.Error()), err)
}

func InvalidImageConfiguration(err error) error {
	return fmt.Errorf("%w: %w", errs.InvalidParam(60024, "图片生成配置不合法："+err.Error()), err)
}

func InvalidModelPricing(err error) error {
	return fmt.Errorf("%w: %w", errs.InvalidParam(60027, "模型价格配置不合法："+err.Error()), err)
}
