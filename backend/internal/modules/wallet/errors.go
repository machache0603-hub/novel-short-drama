package wallet

import "backend/internal/pkg/errs"

var errAmount = errs.InvalidParam(140001, "金额须为非零数字，最多六位小数，单次不超过 100 万元")
var errInsufficient = errs.Conflict(140002, "可用余额不足，请充值或等待当前任务结算；待核对消费请联系管理员处理")
var errConflict = errs.Conflict(140003, "重复请求的金额或备注不一致")
var errReviewRequired = errs.Conflict(140013, "有已结束任务的费用待核对，暂不能提交费用未知的任务；已明确报价且可用余额足够的任务仍可提交，请联系管理员核对旧账单。")

// 新资金接口的哨兵错误供组装层映射，不包含模型、上游或计量规则。
var ErrFundsConflict = errs.Conflict(140014, "资金动作幂等键的内容冲突，请核对原记录")
var ErrFundsAmount = errs.InvalidParam(140015, "资金金额或业务身份无效")
var ErrFundsAuthorization = errs.Conflict(140016, "实际金额超过已授权上限，请核对差额后重新授权")
var ErrFundsState = errs.Conflict(140017, "资金记录状态不允许此操作，请核对原记录")
