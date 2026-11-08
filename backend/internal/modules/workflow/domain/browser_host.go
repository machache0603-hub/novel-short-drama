package domain

type HostedAccountRequest struct {
	Name      string `json:"name"`
	RequestID string `json:"requestId"`
}
type HostedAccountResult struct {
	ID string `json:"id"`
}

type HostedControl struct {
	SessionID string `json:"sessionId,omitempty"`
}
