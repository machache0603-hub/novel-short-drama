package rating

func cloneResult(value *Result) *Result {
	if value == nil {
		return nil
	}
	copy := *value
	copy.Lines = append([]Line(nil), value.Lines...)
	copy.Reasons = append([]string(nil), value.Reasons...)
	return &copy
}

func cloneCost(value *Cost) *Cost {
	if value == nil {
		return nil
	}
	copy := *value
	if value.ReferenceMicros != nil {
		amount := *value.ReferenceMicros
		copy.ReferenceMicros = &amount
	}
	if value.EstimatedMicros != nil {
		amount := *value.EstimatedMicros
		copy.EstimatedMicros = &amount
	}
	if value.ActualMicros != nil {
		amount := *value.ActualMicros
		copy.ActualMicros = &amount
	}
	copy.Result = cloneResult(value.Result)
	return &copy
}

// PublicSettlement 是用户响应的显式投影，不改变后台审计及原始持久化结构。
func PublicSettlement(value *Settlement) *Settlement {
	if value == nil {
		return nil
	}
	copy := *value
	if value.Quote != nil {
		quote := CloneQuote(*value.Quote)
		copy.Quote = &quote
	}
	copy.AttemptID = ""
	copy.Facts = append([]Fact(nil), value.Facts...)
	for index := range copy.Facts {
		copy.Facts[index].AttemptID = ""
		copy.Facts[index].ReceiptID = ""
	}
	copy.Result = cloneResult(value.Result)
	copy.ReviewReason = publicReviewReason(value.ReviewReason)
	if copy.Result != nil {
		for index, reason := range copy.Result.Reasons {
			copy.Result.Reasons[index] = publicReviewReason(reason)
		}
	}
	copy.Cost = nil
	if value.Payer == "user_owned" {
		copy.Cost = cloneCost(value.Cost)
		if copy.Cost != nil {
			copy.Cost.Channel = ""
		}
	}
	return &copy
}

// 公开诊断只允许封闭状态码；原始内核、钱包或存储错误仅保留在后台审计。
func publicReviewReason(reason string) string {
	switch reason {
	case "", "billing_review_required", "exceeds_authorization", "interrupted_after_dispatch", "wallet_action_pending", "final_usage_missing", "execution_outcome_unknown", "usage_missing":
		return reason
	}
	return "billing_review_required"
}
