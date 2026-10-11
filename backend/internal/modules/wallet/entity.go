package wallet

type entry struct {
	ID      string `json:"id"`
	Delta   int64  `json:"delta"`
	After   int64  `json:"after"`
	Kind    string `json:"kind"`
	Reason  string `json:"reason"`
	Actor   int64  `json:"actor"`
	Created string `json:"created"`
}
type account struct {
	Codes   map[string]redeemCode `json:"codes,omitempty"`
	Charges map[string]charge     `json:"charges,omitempty"`
	Balance int64                 `json:"balance"`
	Entries []entry               `json:"entries"`
}
