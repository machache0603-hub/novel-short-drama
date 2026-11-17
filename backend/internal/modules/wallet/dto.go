package wallet

type EntryDTO struct {
	ID        string `json:"id"`
	Amount    string `json:"amount"`
	Balance   string `json:"balance"`
	Kind      string `json:"kind"`
	Reason    string `json:"reason"`
	ActorID   int64  `json:"actorId"`
	CreatedAt string `json:"createdAt"`
}
type AccountDTO struct {
	Available           string      `json:"available"`
	Held                string      `json:"held"`
	UnpricedReviewCount int         `json:"unpricedReviewCount"`
	Charges             []ChargeDTO `json:"charges"`
	Balance             string      `json:"balance"`
	Currency            string      `json:"currency"`
	Entries             []EntryDTO  `json:"entries"`
	Funds               []FundsDTO  `json:"funds,omitempty"`
}

// FundsDTO 为新账单展示资金状态，不包含模型用量或价格规则。
type FundsDTO struct {
	BusinessID       string `json:"businessId"`
	Label            string `json:"label"`
	AuthorizedMicros int64  `json:"authorizedMicros"`
	ReservedMicros   int64  `json:"reservedMicros"`
	DebitedMicros    int64  `json:"debitedMicros"`
	RefundedMicros   int64  `json:"refundedMicros"`
	State            string `json:"state"`
	CreatedAt        string `json:"createdAt"`
}

// BalanceDTO 是余额推送的内容：只有余额数字，不含流水和扣费明细。
type BalanceDTO struct {
	Available           string `json:"available"`
	Held                string `json:"held"`
	Balance             string `json:"balance"`
	UnpricedReviewCount int    `json:"unpricedReviewCount"`
	Currency            string `json:"currency"`
}
type AdjustReq struct {
	Amount    string `json:"amount"`
	Reason    string `json:"reason"`
	RequestID string `json:"requestId"`
}
