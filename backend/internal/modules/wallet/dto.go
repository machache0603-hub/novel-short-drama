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
}
type AdjustReq struct {
	Amount    string `json:"amount"`
	Reason    string `json:"reason"`
	RequestID string `json:"requestId"`
}
