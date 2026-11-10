package domain

type TrashedWorkflow struct {
	WorkflowListItem
	TrashedAt string `json:"trashedAt"`
}
