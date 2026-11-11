package domain

type BrowserBatchSnapshot struct {
	Jobs         []BrowserVideoJob `json:"jobs"`
	PrepareLimit int               `json:"prepareLimit"`
}

type BrowserBatchSubmitEntry struct {
	ID      string `json:"id"`
	Attempt uint64 `json:"attempt"`
	NodeID  string `json:"nodeId"`
}

type BrowserBatchSubmitRequest struct {
	Permit  string                    `json:"permit"`
	Entries []BrowserBatchSubmitEntry `json:"entries"`
}

type BrowserBatchSubmitReceipt struct {
	Dispatch bool `json:"dispatch"`
}
