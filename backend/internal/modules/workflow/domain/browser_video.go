package domain

import "time"

// Browser credentials authorize only the paired account's browser-video queue.
// No browser cookies, passwords or provider credentials are stored here.
type BrowserVideoDevice struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	TokenHash string    `json:"tokenHash,omitempty"`
	LastSeen  time.Time `json:"lastSeen"`
	Revoked   bool      `json:"revoked,omitempty"`
}

type BrowserVideoReference struct {
	AssetID string `json:"assetId"`
	Name    string `json:"name"`
	Mime    string `json:"mime"`
}

type BrowserVideoJob struct {
	ID                string                  `json:"id"`
	WorkflowID        string                  `json:"workflowId"`
	NodeID            string                  `json:"nodeId"`
	DeviceID          string                  `json:"deviceId"`
	Title             string                  `json:"title"`
	Model             string                  `json:"model"`
	Prompt            string                  `json:"prompt"`
	Params            VideoParamsDTO          `json:"params"`
	References        []BrowserVideoReference `json:"references"`
	Phase             string                  `json:"phase"`
	SubmissionStarted bool                    `json:"submissionStarted,omitempty"`
	SessionURL        string                  `json:"sessionUrl,omitempty"`
	ErrorCode         string                  `json:"errorCode,omitempty"`
	Revision          uint64                  `json:"revision"`
	Run               RunDTO                  `json:"run"`
	ResultAssetID     string                  `json:"resultAssetId,omitempty"`
	ResultName        string                  `json:"resultName,omitempty"`
	Published         bool                    `json:"published,omitempty"`
}

type BrowserVideoState struct {
	PairHash    string               `json:"pairHash,omitempty"`
	PairExpires time.Time            `json:"pairExpires"`
	Devices     []BrowserVideoDevice `json:"devices"`
	Jobs        []BrowserVideoJob    `json:"jobs"`
}

type BrowserVideoPairing struct {
	Code      string    `json:"code"`
	ExpiresAt time.Time `json:"expiresAt"`
}

type BrowserVideoEvent struct {
	Phase      string `json:"phase"`
	SessionURL string `json:"sessionUrl,omitempty"`
	ErrorCode  string `json:"errorCode,omitempty"`
}
