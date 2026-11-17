package billing

import (
	"backend/internal/pkg/rating"
	"encoding/json"
)

type document struct {
	Key      string          `json:"key"`
	Revision int64           `json:"revision"`
	Data     json.RawMessage `json:"data"`
}
type priceDocument struct {
	Draft     *rating.Version  `json:"draft,omitempty"`
	Published string           `json:"published,omitempty"`
	Versions  []rating.Version `json:"versions"`
}
type moneyAction struct {
	Kind        string `json:"kind"`
	BusinessID  string `json:"businessId"`
	Key         string `json:"key"`
	Amount      int64  `json:"amount"`
	Authorized  int64  `json:"authorized"`
	Fingerprint string `json:"fingerprint"`
	Done        bool   `json:"done"`
	Cancelled   bool   `json:"cancelled,omitempty"`
	Error       string `json:"error,omitempty"`
}
type reviewEntry struct {
	ActorID     int64  `json:"actorId"`
	Action      string `json:"action"`
	Reason      string `json:"reason"`
	Fingerprint string `json:"fingerprint"`
	CreatedAt   string `json:"createdAt"`
}
type authorization struct {
	Key                string `json:"key"`
	RequestFingerprint string `json:"requestFingerprint"`
	ResultFingerprint  string `json:"resultFingerprint"`
	Amount             int64  `json:"amountMicros"`
	BusinessID         string `json:"businessId"`
	CreatedAt          string `json:"createdAt"`
}
type record struct {
	HasPendingActions   bool                `json:"hasPendingActions"`
	ID                  string              `json:"id"`
	UserID              int64               `json:"userId"`
	Label               string              `json:"label"`
	Settlement          rating.Settlement   `json:"settlement"`
	Actions             []moneyAction       `json:"actions"`
	CreatedAt           string              `json:"createdAt"`
	UpdatedAt           string              `json:"updatedAt"`
	DispatchIntent      bool                `json:"dispatchIntent"`
	OriginalFingerprint string              `json:"originalFingerprint"`
	Finished            bool                `json:"finished"`
	Disposition         string              `json:"disposition,omitempty"`
	Authorizations      []authorization     `json:"authorizations,omitempty"`
	Reviews             []reviewEntry       `json:"reviews,omitempty"`
	Conflicts           []rating.Settlement `json:"conflicts,omitempty"`
}
