package domain

import "time"

// Browser credentials authorize only the paired account's browser-video queue.
// No browser cookies, passwords or provider credentials are stored here.
type BrowserVideoDevice struct {
	ID          string                  `json:"id"`
	Name        string                  `json:"name"`
	TokenHash   string                  `json:"tokenHash,omitempty"`
	LastSeen    time.Time               `json:"lastSeen"`
	Revoked     bool                    `json:"revoked,omitempty"`
	CanvasCache BrowserVideoCanvasCache `json:"canvasCache"`
}

// A reusable canvas belongs to one saved connection. It is not a video
// submission receipt, and must be checked against the browser's current login.
type BrowserVideoCanvasCache struct {
	URL       string `json:"url"`
	Revision  uint64 `json:"revision"`
	UpdatedAt string `json:"updatedAt,omitempty"`
}

type BrowserVideoCanvasUpdate struct {
	JobID            string `json:"jobId"`
	URL              string `json:"url"`
	ExpectedRevision uint64 `json:"expectedRevision"`
}

type BrowserVideoReference struct {
	AssetID string `json:"assetId"`
	Name    string `json:"name"`
	Mime    string `json:"mime"`
}

type BrowserVideoJob struct {
	ID                string                   `json:"id"`
	WorkflowID        string                   `json:"workflowId"`
	NodeID            string                   `json:"nodeId"`
	DeviceID          string                   `json:"deviceId"`
	Title             string                   `json:"title"`
	Model             string                   `json:"model"`
	Prompt            string                   `json:"prompt"`
	Params            VideoParamsDTO           `json:"params"`
	References        []BrowserVideoReference  `json:"references"`
	Phase             string                   `json:"phase"`
	GenerationPercent *float64                 `json:"generationPercent,omitempty"`
	SubmissionStarted bool                     `json:"submissionStarted,omitempty"`
	SessionURL        string                   `json:"sessionUrl,omitempty"`
	ErrorCode         string                   `json:"errorCode,omitempty"`
	Preparation       *BrowserVideoPreparation `json:"preparation,omitempty"`
	Revision          uint64                   `json:"revision"`
	Run               RunDTO                   `json:"run"`
	ResultAssetID     string                   `json:"resultAssetId,omitempty"`
	ResultName        string                   `json:"resultName,omitempty"`
	Published         bool                     `json:"published,omitempty"`
	// Server-only durable audit checkpoint, omitted from worker claim responses.
	UsageRecord *UsageRecord `json:"usageRecord,omitempty"`
	// Populated only in the claim response; persisted on the device, not the job.
	CanvasCache      *BrowserVideoCanvasCache `json:"canvasCache,omitempty"`
	ReferenceUploads []BrowserReferenceUpload `json:"referenceUploads,omitempty"`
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
	GenerationPercent *float64                 `json:"generationPercent,omitempty"`
	Phase             string                   `json:"phase"`
	SessionURL        string                   `json:"sessionUrl,omitempty"`
	ErrorCode         string                   `json:"errorCode,omitempty"`
	Preparation       *BrowserVideoPreparation `json:"preparation,omitempty"`
}

// Fixed step identifiers and counts only; never persist raw browser exceptions,
// prompts, asset names, page addresses or credentials in diagnostics.
type BrowserVideoPreparation struct {
	Step            string `json:"step"`
	ReferenceNumber int    `json:"referenceNumber,omitempty"`
	ReceivedBytes   int64  `json:"receivedBytes,omitempty"`
	TotalBytes      int64  `json:"totalBytes,omitempty"`
}
