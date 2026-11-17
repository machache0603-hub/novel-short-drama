package billing

import "backend/internal/pkg/rating"

type PriceDTO struct {
	Offering    rating.Offering    `json:"offering"`
	Draft       *rating.Version    `json:"draft,omitempty"`
	Revision    string             `json:"revision"`
	Published   *rating.Version    `json:"published,omitempty"`
	Description rating.Description `json:"description"`
}
type PriceListDTO struct {
	List    []PriceDTO      `json:"list"`
	Metrics []rating.Metric `json:"metrics"`
}
type DraftReq struct {
	Revision string         `json:"revision"`
	Draft    rating.Version `json:"draft"`
}
type PublishReq struct {
	Revision string `json:"revision"`
}
type RecordDTO struct {
	FundingIDs                []string           `json:"-"`
	ID                        string             `json:"id"`
	UserID                    int64              `json:"userId"`
	Label                     string             `json:"label"`
	Settlement                rating.Settlement  `json:"settlement"`
	CreatedAt                 string             `json:"createdAt"`
	UpdatedAt                 string             `json:"updatedAt"`
	DispatchIntent            bool               `json:"dispatchIntent"`
	DispatchAllowed           bool               `json:"dispatchAllowed"`
	Finished                  bool               `json:"finished"`
	PendingActions            int                `json:"pendingActions"`
	Fingerprint               string             `json:"fingerprint"`
	Authorizations            []AuthorizationDTO `json:"authorizations,omitempty"`
	EffectiveAuthorizedMicros int64              `json:"effectiveAuthorizedMicros"`
	AdditionalRequiredMicros  int64              `json:"additionalRequiredMicros"`
}
type AuthorizationDTO struct {
	AmountMicros int64  `json:"amountMicros"`
	CreatedAt    string `json:"createdAt"`
}
type AuthorizeReq struct {
	Fingerprint      string `json:"fingerprint"`
	AdditionalMicros int64  `json:"additionalMicros"`
	IdempotencyKey   string `json:"idempotencyKey"`
}
type ReviewReq struct {
	Fingerprint string `json:"fingerprint"`
	Action      string `json:"action"`
	Reason      string `json:"reason"`
}
type RecordQuery struct {
	Page     int
	PageSize int
	Status   string
	Search   string
}
type PersonalPriceDTO struct {
	Offering       rating.Offering    `json:"offering"`
	Revision       string             `json:"revision"`
	ReferencePrice *rating.Version    `json:"referencePrice,omitempty"`
	Description    rating.Description `json:"description"`
}
type PersonalPriceReq struct {
	Revision string         `json:"revision"`
	Price    rating.Version `json:"price"`
}
type RecordListDTO struct {
	List     []RecordDTO `json:"list"`
	Total    int         `json:"total"`
	Page     int         `json:"page"`
	PageSize int         `json:"pageSize"`
}
