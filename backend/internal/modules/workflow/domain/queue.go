package domain

// QueueStatusDTO contains only live aggregate position/count. It never identifies
// other users or providers and is cleared when execution starts or is canceled.
type QueueStatusDTO struct {
	Position int `json:"position"`
	Total    int `json:"total"`
}
