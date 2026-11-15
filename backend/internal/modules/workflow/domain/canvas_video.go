package domain

import (
	"context"
	"time"
)

// Canvas protocol jobs deliberately have no dependency on BrowserVideoState.
const CanvasVideoProtocol = "doubao-canvas-workspace"

type CanvasVideoDevice struct {
	State             string                `json:"state,omitempty"`
	PendingJobs       []CanvasConnectionJob `json:"pendingJobs,omitempty"`
	PendingJobCount   int                   `json:"pendingJobCount,omitempty"`
	ID                string                `json:"id"`
	Name              string                `json:"name"`
	Runtime           string                `json:"runtime"`
	Version           string                `json:"version"`
	LastSeen          time.Time             `json:"lastSeen"`
	TokenHash         string                `json:"tokenHash,omitempty"`
	Busy              bool                  `json:"busy,omitempty"`
	ReferencesVersion int                   `json:"referencesVersion,omitempty"`
	RetryVersion      int                   `json:"retryVersion,omitempty"`
	SchedulerVersion  int                   `json:"schedulerVersion,omitempty"`
	ProfileSequence   uint64                `json:"profileSequence,omitempty"`
}

// Connection controls expose task identity and state, never prompts or credentials.
type CanvasConnectionJob struct {
	ID         string `json:"id"`
	Attempt    uint64 `json:"attempt"`
	Title      string `json:"title"`
	Phase      string `json:"phase"`
	Submission string `json:"submission"`
}

type CanvasConnectionStatus struct {
	DeviceID          string                `json:"deviceId"`
	State             string                `json:"state"`
	PendingJobs       []CanvasConnectionJob `json:"pendingJobs"`
	PendingJobCount   int                   `json:"pendingJobCount"`
	UnsettledJobCount int                   `json:"unsettledJobCount"`
	CanForget         bool                  `json:"canForget"`
}

// Reference snapshots authorize only the bytes selected for this job. They
// contain no public URLs, credentials, or upstream upload authorization.
type CanvasVideoReference struct {
	AssetID        string `json:"assetId"`
	ReferenceIndex int    `json:"referenceIndex"`
	Kind           string `json:"kind"`
	Name           string `json:"name"`
	Mime           string `json:"mime"`
	Size           int64  `json:"size"`
	SHA256         string `json:"sha256"`
	MD5            string `json:"md5"`
	Width          int    `json:"width,omitempty"`
	Height         int    `json:"height,omitempty"`
}

// Upload and registration each have a separate durable intent/grant. Only
// stable upstream resource identities belong in receipts, never signed URLs.
type CanvasVideoReferenceCheckpoint struct {
	AssetID        string  `json:"assetId"`
	ReferenceIndex int     `json:"referenceIndex"`
	SHA256         string  `json:"sha256"`
	Phase          string  `json:"phase"`
	URI            string  `json:"uri,omitempty"`
	VID            string  `json:"vid,omitempty"`
	Width          int     `json:"width,omitempty"`
	Height         int     `json:"height,omitempty"`
	Format         string  `json:"format,omitempty"`
	Codec          string  `json:"codec,omitempty"`
	Duration       float64 `json:"duration,omitempty"`
	ResourceID     string  `json:"resourceId,omitempty"`
}

type CanvasVideoTaskIDs struct {
	CanvasID    string `json:"canvas_id,omitempty"`
	CanvasSubID string `json:"canvas_sub_id,omitempty"`
}

// Numeric protocol diagnostics only. Raw response text, exception messages and
// credential-bearing URLs must never cross the worker diagnostic boundary.
type CanvasVideoDiagnostic struct {
	FailureSource    string                    `json:"failureSource,omitempty"`
	ReferenceTimings []ReferenceTiming         `json:"referenceTimings,omitempty"`
	HTTPStatus       *int                      `json:"httpStatus,omitempty"`
	BusinessCode     *int64                    `json:"businessCode,omitempty"`
	Stage            string                    `json:"stage,omitempty"`
	AssetStatus      *int                      `json:"assetStatus,omitempty"`
	TaskCode         *int64                    `json:"taskCode,omitempty"`
	AssetCode        *int64                    `json:"assetCode,omitempty"`
	ReferenceIndex   *int                      `json:"referenceIndex,omitempty"`
	UploadState      string                    `json:"uploadState,omitempty"`
	UploadCode       *int64                    `json:"uploadCode,omitempty"`
	UploadStage      string                    `json:"uploadStage,omitempty"`
	UploadError      string                    `json:"uploadError,omitempty"`
	UploadRevision   *uint64                   `json:"uploadRevision,omitempty"`
	UploadSDKStatus  *int                      `json:"uploadSdkStatus,omitempty"`
	UploadFirst      *CanvasUploadObservation  `json:"uploadFirst,omitempty"`
	UploadHistory    []CanvasUploadObservation `json:"uploadHistory,omitempty"`
}

// Only closed stages and finite numeric codes may be persisted or projected.
func (d *CanvasVideoDiagnostic) Valid() bool {
	if d == nil {
		return true
	}
	switch d.FailureSource {
	case "", "checkpoint_save", "event_report", "receipt_save", "diagnostic_save":
	default:
		return false
	}
	if !ValidReferenceTimings(d.ReferenceTimings) {
		return false
	}
	if d.HTTPStatus != nil && *d.HTTPStatus != 0 && (*d.HTTPStatus < 100 || *d.HTTPStatus > 599) {
		return false
	}
	if d.AssetStatus != nil && (*d.AssetStatus < 0 || *d.AssetStatus > 3) {
		return false
	}
	if d.ReferenceIndex != nil && (*d.ReferenceIndex < 0 || *d.ReferenceIndex > 10) {
		return false
	}
	if !d.validUploadFields() {
		return false
	}
	if d.hasUploadFields() && d.Stage != "reference_upload" {
		return false
	}
	switch d.Stage {
	case "", "workspace_create", "workspace_read", "reference_upload", "reference_register", "node_create", "generation_submit", "generation_poll":
	default:
		return false
	}
	const maxSafeInteger int64 = 9007199254740991
	for _, code := range []*int64{d.BusinessCode, d.TaskCode, d.AssetCode, d.UploadCode} {
		if code != nil && (*code < -maxSafeInteger || *code > maxSafeInteger) {
			return false
		}
	}
	return true
}

func (d *CanvasVideoDiagnostic) Clone() *CanvasVideoDiagnostic {
	if d == nil {
		return nil
	}
	out := *d
	out.ReferenceTimings = MergeReferenceTimings(nil, d.ReferenceTimings)
	for _, value := range []struct {
		src *int
		dst **int
	}{{d.HTTPStatus, &out.HTTPStatus}, {d.AssetStatus, &out.AssetStatus}, {d.ReferenceIndex, &out.ReferenceIndex}} {
		if value.src != nil {
			copy := *value.src
			*value.dst = &copy
		}
	}
	for _, value := range []struct {
		src *int64
		dst **int64
	}{{d.BusinessCode, &out.BusinessCode}, {d.TaskCode, &out.TaskCode}, {d.AssetCode, &out.AssetCode}, {d.UploadCode, &out.UploadCode}} {
		if value.src != nil {
			copy := *value.src
			*value.dst = &copy
		}
	}
	d.cloneUploadFields(&out)
	return &out
}

// Only identity and closed protocol state may cross the worker checkpoint API.
// Cookies, page text, exception bodies and signed media URLs never belong here.
type CanvasVideoCheckpoint struct {
	SchemaVersion    int                              `json:"schemaVersion"`
	JobID            string                           `json:"jobId"`
	Attempt          uint64                           `json:"attempt"`
	Phase            string                           `json:"phase"`
	Stage            string                           `json:"stage"`
	Submission       string                           `json:"submission"`
	ConversationID   string                           `json:"conversationId,omitempty"`
	WorkspaceID      string                           `json:"workspaceId,omitempty"`
	WorkspaceVersion string                           `json:"workspaceVersion,omitempty"`
	IDGenSession     string                           `json:"idgenSession,omitempty"`
	ItemID           string                           `json:"itemId,omitempty"`
	RequestID        string                           `json:"requestId,omitempty"`
	TaskIDs          CanvasVideoTaskIDs               `json:"taskIds,omitempty"`
	DeadlineAt       int64                            `json:"deadlineAt"`
	References       []CanvasVideoReferenceCheckpoint `json:"references,omitempty"`
}

type CanvasVideoJob struct {
	RetrySource         *CanvasVideoRetrySource   `json:"retrySource,omitempty"`
	ReferenceRecovery   uint64                    `json:"referenceRecovery,omitempty"`
	ClaimHistory        []CanvasVideoClaimReceipt `json:"claimHistory,omitempty"`
	Paused              bool                      `json:"paused,omitempty"`
	BatchID             string                    `json:"batchId,omitempty"`
	SessionID           string                    `json:"sessionId,omitempty"`
	WorkerID            string                    `json:"workerId,omitempty"`
	ClaimID             string                    `json:"claimId,omitempty"`
	LeaseUntil          time.Time                 `json:"leaseUntil,omitzero"`
	ID                  string                    `json:"id"`
	Attempt             uint64                    `json:"attempt"`
	WorkflowID          string                    `json:"workflowId"`
	NodeID              string                    `json:"nodeId"`
	DeviceID            string                    `json:"deviceId"`
	Title               string                    `json:"title"`
	Prompt              string                    `json:"prompt"`
	Params              VideoParamsDTO            `json:"params"`
	References          []CanvasVideoReference    `json:"references,omitempty"`
	Phase               string                    `json:"phase"`
	Submission          string                    `json:"submission"`
	Reason              string                    `json:"reason,omitempty"`
	Diagnostic          *CanvasVideoDiagnostic    `json:"diagnostic,omitempty"`
	GenerationPercent   *float64                  `json:"generationPercent,omitempty"`
	GenerationStartedAt *time.Time                `json:"generationStartedAt,omitempty"`
	Checkpoint          *CanvasVideoCheckpoint    `json:"checkpoint,omitempty"`
	Revision            uint64                    `json:"revision"`
	BillingPolicy       string                    `json:"billingPolicy"`
	WriteGrants         map[string]bool           `json:"writeGrants,omitempty"`
	Run                 RunDTO                    `json:"run"`
	ResultAssetID       string                    `json:"resultAssetId,omitempty"`
	ResultName          string                    `json:"resultName,omitempty"`
	ResultHash          string                    `json:"resultHash,omitempty"`
	ResultWriteIntent   bool                      `json:"resultWriteIntent,omitempty"`
	Published           bool                      `json:"published,omitempty"`
	UsageRecord         *UsageRecord              `json:"usageRecord,omitempty"`
	UsageSyncPending    bool                      `json:"usageSyncPending,omitempty"`
}

type CanvasVideoClaimReceipt struct {
	ID       string `json:"id"`
	WorkerID string `json:"workerId"`
}

type CanvasVideoWork struct {
	RetrySource       *CanvasVideoRetrySource `json:"retrySource,omitempty"`
	ReferenceRecovery uint64                  `json:"referenceRecovery,omitempty"`
	Reclaimable       bool                    `json:"reclaimable"`
	Paused            bool                    `json:"paused,omitempty"`
	BatchID           string                  `json:"batchId,omitempty"`
	SessionID         string                  `json:"sessionId,omitempty"`
	ID                string                  `json:"id"`
	Attempt           uint64                  `json:"attempt"`
	DeviceID          string                  `json:"deviceId"`
	Title             string                  `json:"title"`
	Prompt            string                  `json:"prompt"`
	Params            VideoParamsDTO          `json:"params"`
	References        []CanvasVideoReference  `json:"references,omitempty"`
	Phase             string                  `json:"phase"`
	Submission        string                  `json:"submission"`
	Diagnostic        *CanvasVideoDiagnostic  `json:"diagnostic,omitempty"`
	Checkpoint        *CanvasVideoCheckpoint  `json:"checkpoint,omitempty"`
	Revision          uint64                  `json:"revision"`
}

type CanvasVideoEvent struct {
	Phase      string                 `json:"phase"`
	Reason     string                 `json:"reason,omitempty"`
	Diagnostic *CanvasVideoDiagnostic `json:"diagnostic,omitempty"`
	Checkpoint *CanvasVideoCheckpoint `json:"checkpoint,omitempty"`
	// Observed on the original native node; never an elapsed-time estimate.
	GenerationPercent *float64 `json:"generationPercent,omitempty"`
}

type CanvasVideoState struct {
	PairHash    string               `json:"pairHash,omitempty"`
	PairExpires time.Time            `json:"pairExpires"`
	Devices     []CanvasVideoDevice  `json:"devices"`
	Jobs        []CanvasVideoJob     `json:"jobs"`
	Sessions    []CanvasVideoSession `json:"sessions,omitempty"`
}

// 会话 ID 仅绑定客户端既有存储分区，不包含 Cookie、指纹或其他凭据。
// 计数在授予提交许可时持久递增，失败和丢失回执均不退回。
type CanvasVideoSession struct {
	RetryHoldUntil  time.Time `json:"retryHoldUntil,omitzero"`
	RetryJobID      string    `json:"retryJobId,omitempty"`
	ID              string    `json:"id"`
	DeviceID        string    `json:"deviceId"`
	Attempts        int       `json:"attempts"`
	Retired         bool      `json:"retired,omitempty"`
	ProfileSequence uint64    `json:"profileSequence,omitempty"`
	CreateRequestID string    `json:"createRequestId,omitempty"`
	Cleaning        bool      `json:"cleaning,omitempty"`
	Closed          bool      `json:"closed,omitempty"`
}

type CanvasVideoProfileRequest struct {
	RequestID string `json:"requestId"`
	Sequence  uint64 `json:"sequence"`
	Capacity  int    `json:"capacity"`
}

type CanvasVideoProfilePool struct {
	Sequence uint64               `json:"sequence"`
	Sessions []CanvasVideoSession `json:"sessions"`
}

type CanvasVideoClaim struct {
	RecoverOnly   bool     `json:"recoverOnly,omitempty"`
	RecoverJobIDs []string `json:"recoverJobIds,omitempty"`
	RequestID     string   `json:"requestId"`
	WorkerID      string   `json:"workerId"`
	SessionID     string   `json:"sessionId"`
	Active        []string `json:"active"`
}

type CanvasVideoClaimResult struct {
	Job     *CanvasVideoWork   `json:"job"`
	Session CanvasVideoSession `json:"session"`
}

type canvasWorkerKey struct{}
type CanvasVideoWorker struct{ SessionID, WorkerID string }

func WithCanvasWorker(ctx context.Context, sessionID, workerID string) context.Context {
	return context.WithValue(ctx, canvasWorkerKey{}, CanvasVideoWorker{sessionID, workerID})
}
func CanvasWorker(ctx context.Context) CanvasVideoWorker {
	worker, _ := ctx.Value(canvasWorkerKey{}).(CanvasVideoWorker)
	return worker
}

type canvasAttemptKey struct{}
type canvasClientKey struct{}

type CanvasVideoClient struct {
	Version           string
	ReferencesVersion int
	RetryVersion      int
}

// Explicit original-node resubmission only; never a new workspace or identity.
// The old terminal job and schema-1 checkpoint remain immutable.
type CanvasVideoRetrySource struct {
	JobID     string             `json:"jobId"`
	Attempt   uint64             `json:"attempt"`
	Marker    string             `json:"marker"`
	RequestID string             `json:"requestId"`
	TaskIDs   CanvasVideoTaskIDs `json:"taskIds"`
}

type CanvasVideoRetryStatus struct {
	Available bool      `json:"available"`
	Reason    string    `json:"reason,omitempty"`
	ExpiresAt time.Time `json:"expiresAt,omitzero"`
	RunID     string    `json:"runId,omitempty"`
}

func WithCanvasRetry(ctx context.Context, version int) context.Context {
	client := CanvasClient(ctx)
	client.RetryVersion = version
	return context.WithValue(ctx, canvasClientKey{}, client)
}

func WithCanvasClient(ctx context.Context, version string, referencesVersion int) context.Context {
	return context.WithValue(ctx, canvasClientKey{}, CanvasVideoClient{Version: version, ReferencesVersion: referencesVersion})
}
func CanvasClient(ctx context.Context) CanvasVideoClient {
	client, _ := ctx.Value(canvasClientKey{}).(CanvasVideoClient)
	return client
}
func CanvasReferencesCapable(ctx context.Context) bool {
	return CanvasClient(ctx).ReferencesVersion == 1
}

func WithCanvasAttempt(ctx context.Context, attempt uint64) context.Context {
	return context.WithValue(ctx, canvasAttemptKey{}, attempt)
}
func CanvasAttempt(ctx context.Context) uint64 {
	attempt, _ := ctx.Value(canvasAttemptKey{}).(uint64)
	return attempt
}
