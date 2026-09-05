package preset

import "backend/internal/pkg/errs"

// 本模块错误码分段 12xxxx(已在 errs 包注释登记)。
var (
	ErrUnauthorized        = errs.Unauthorized(12001, "请先登录")
	ErrPromptNotFound      = errs.NotFound(12002, "提示词不存在")
	ErrCharacterNotFound   = errs.NotFound(12003, "角色不存在")
	ErrEmptyTitle          = errs.InvalidParam(12004, "请填写提示词标题")
	ErrEmptyName           = errs.InvalidParam(12005, "请填写角色名字")
	ErrNameTaken           = errs.Conflict(12006, "同名角色已存在")
	ErrTooLong             = errs.InvalidParam(12007, "内容超出长度限制")
	ErrTooManyImages       = errs.InvalidParam(12008, "形象数量超出上限")
	ErrEmptyAssetID        = errs.InvalidParam(12009, "形象缺少资产引用")
	ErrRelationNotFound    = errs.NotFound(12010, "角色关系不存在")
	ErrRelationSelf        = errs.InvalidParam(12011, "不能给同一个角色建立与自己的关系")
	ErrCanvasImageNotFound = errs.NotFound(12012, "画布参考图不存在")
	ErrEmptyCategory       = errs.InvalidParam(12013, "请填写角色卡分类名称")
	ErrInvalidCategory     = errs.InvalidParam(12014, "该角色卡分类名称不可用")
	ErrCategoryNotFound    = errs.NotFound(12015, "角色卡分类不存在")
	ErrCategoryTaken       = errs.Conflict(12016, "同名角色卡分类已存在")
	ErrEmptyLibraryScope   = errs.InvalidParam(12017, "资产目录作用域不能为空")
	ErrInvalidAssetPath    = errs.InvalidParam(12018, "本地资产目录路径不合法")
)
