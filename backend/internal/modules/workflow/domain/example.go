package domain

// ExampleCanvas is an administrator-published snapshot, independent of its source.
type ExampleCanvas struct {
	Enabled          bool                    `json:"enabled"`
	SourceUserID     int64                   `json:"sourceUserId"`
	SourceWorkflowID string                  `json:"sourceWorkflowId"`
	Revision         string                  `json:"revision"`
	Detail           WorkflowDetail          `json:"detail"`
	Media            map[string]ExampleMedia `json:"media"`
}
type ExampleMedia struct {
	Name string `json:"name"`
	Mime string `json:"mime"`
	Data []byte `json:"data"`
}
