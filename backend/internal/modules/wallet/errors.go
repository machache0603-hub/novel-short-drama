package wallet

import "backend/internal/pkg/errs"

var errAmount = errs.InvalidParam(140001, "金额须为非零数字，最多六位小数，单次不超过 100 万元")
var errInsufficient = errs.Conflict(140002, "可用余额不足，请充值或等待当前任务结算；待核对消费请联系管理员处理")
var errConflict = errs.Conflict(140003, "重复请求的金额或备注不一致")
var errReviewRequired = errs.Conflict(140013, "有已结束任务的费用待核对，暂不能提交费用未知的任务；已明确报价且可用余额足够的任务仍可提交，请联系管理员核对旧账单。")
