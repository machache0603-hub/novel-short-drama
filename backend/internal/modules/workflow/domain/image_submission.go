package domain

import "backend/internal/modules/workflow/internal/task/contract"
import "backend/internal/pkg/rating"

// ImageSubmission is private execution state, separate from public workflow
// snapshots. Delivery contains the immutable request/history identity, so later
// canvas edits or provider configuration changes cannot alter a resumed job.
type ImageSubmission struct {
	Delivery      ImageDelivery                `json:"delivery"`
	Submission    contract.ImageTaskSubmission `json:"submission"`
	ProviderID    string                       `json:"providerId"`
	ProviderName  string                       `json:"providerName"`
	Price         *ImageSubmissionPrice        `json:"price,omitempty"`
	TerminalError string                       `json:"terminalError,omitempty"`
}

// Snapshot the retail tariff rather than reloading a newly edited price.
type ImageSubmissionPrice struct {
	Plan             *rating.Version   `json:"plan,omitempty"`
	ResolutionPrices map[string]string `json:"resolutionPrices,omitempty"`
	Mode             string            `json:"mode"`
	UnitPrice        string            `json:"unitPrice,omitempty"`
	InputPrice       string            `json:"inputPrice,omitempty"`
	OutputPrice      string            `json:"outputPrice,omitempty"`
}
