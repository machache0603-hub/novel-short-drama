package wallet

// fundHold 与 fundAction 一起保存在原钱包事务中，不构成第二份余额账本。
type fundHold struct {
	BusinessID       string `json:"businessId"`
	Label            string `json:"label"`
	Fingerprint      string `json:"fingerprint"`
	AuthorizedMicros int64  `json:"authorizedMicros"`
	ReservedMicros   int64  `json:"reservedMicros"`
	DebitedMicros    int64  `json:"debitedMicros"`
	RefundedMicros   int64  `json:"refundedMicros"`
	State            string `json:"state"`
	CreatedAt        string `json:"createdAt"`
	UpdatedAt        string `json:"updatedAt"`
}

type fundAction struct {
	Kind             string `json:"kind"`
	BusinessID       string `json:"businessId"`
	IdempotencyKey   string `json:"idempotencyKey"`
	Fingerprint      string `json:"fingerprint"`
	Label            string `json:"label"`
	AmountMicros     int64  `json:"amountMicros"`
	AuthorizedMicros int64  `json:"authorizedMicros"`
	CreatedAt        string `json:"createdAt"`
}

func (a fundAction) same(b fundAction) bool {
	return a.Kind == b.Kind && a.BusinessID == b.BusinessID && a.IdempotencyKey == b.IdempotencyKey &&
		a.Fingerprint == b.Fingerprint && a.Label == b.Label && a.AmountMicros == b.AmountMicros && a.AuthorizedMicros == b.AuthorizedMicros
}
