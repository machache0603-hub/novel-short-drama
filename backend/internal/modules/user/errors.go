package user

import (
	"errors"

	"backend/internal/pkg/errs"
)

// 业务错误,错误码分段 2xxxx(已在 errs 包登记)。
var (
	ErrLoginChallenge     = errs.TooManyRequests(20025, "请完成图形验证后再登录")
	ErrCodeChallenge      = errs.TooManyRequests(20023, "请完成图形验证后再发送验证码")
	ErrCodeSendLimited    = errs.TooManyRequests(20024, "验证码请求已达到限额，请稍后再试")
	ErrBadAccount         = errs.InvalidParam(20001, "手机号或邮箱格式不正确")
	ErrWeakPassword       = errs.InvalidParam(20002, "密码需 8–32 位,且同时包含字母和数字")
	ErrBadScene           = errs.InvalidParam(20003, "验证码场景无效")
	ErrAccountExists      = errs.Conflict(20004, "该账号已注册,可直接登录")
	ErrUserNotFound       = errs.NotFound(20005, "账号不存在")
	ErrBadCredentials     = errs.Unauthorized(20006, "账号或密码错误")
	ErrCodeInvalid        = errs.InvalidParam(20007, "验证码错误或已过期")
	ErrCodeTooOften       = errs.New(20008, "验证码发送过于频繁,请稍后再试")
	ErrChannelUnavailable = errs.New(20012, "该验证码通道暂不可用")
	ErrInvalidAdminUpdate = errs.InvalidParam(20013, "用户角色或状态不正确")
	ErrSelfProtection     = errs.Forbidden(20014, "不能停用自己或移除自己的管理员角色")
	ErrAccountDisabled    = errs.Forbidden(20015, "账号已被停用,请联系管理员")
	ErrInvalidAdminFilter = errs.InvalidParam(20016, "用户筛选条件不正确")
	ErrLoginTooOften      = errs.TooManyRequests(20017, "登录尝试过于频繁,请稍后再试")
	ErrInviteDisabled     = errs.Forbidden(20018, "邀请码注册暂未开启")
	ErrInviteInvalid      = errs.InvalidParam(20019, "邀请码错误，请联系管理员确认")
	ErrInviteSettings     = errs.InvalidParam(20020, "请设置 8–64 位邀请码，仅支持字母、数字、短横线和下划线")
	ErrInvitePhone        = errs.InvalidParam(20021, "邀请码注册请输入正确的 11 位手机号")
	ErrRegisterTooOften   = errs.TooManyRequests(20022, "注册尝试过于频繁，请稍后再试")
	ErrUnauthorized       = errs.Unauthorized(20009, "未登录或会话已过期")
	ErrForbidden          = errs.Forbidden(20010, "无权限执行此操作")
)

// 仓库层哨兵错误,service 负责映射为业务错误。
var (
	errRepoNotFound = errors.New("record not found")
	errRepoConflict = errors.New("account already exists")
)

// ErrChannelUnsupported 验证码发送器不支持该通道(如尚未接入短信服务商)时返回,
// service 收到后仅在显式开发模式下回落模拟验证码。供 main.go 的发送器适配器使用。
var ErrChannelUnsupported = errors.New("code channel unsupported")
