package domain

import (
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"context"
	"time"
)

type browserAttemptKey struct{}
type browserRetryCapabilityKey struct{}
type browserNativeReferencesKey struct{}
type browserBatchCapabilityKey struct{}
type browserPreparationWindowKey struct{}
type browserBatchAllKey struct{}

func WithBrowserBatchAll(ctx context.Context) context.Context {
	return context.WithValue(WithBrowserBatchCapability(ctx), browserBatchAllKey{}, true)
}
func BrowserBatchAllCapable(ctx context.Context) bool {
	v, _ := ctx.Value(browserBatchAllKey{}).(bool)
	return v
}

func WithBrowserPreparationWindow(ctx context.Context) context.Context {
	return context.WithValue(ctx, browserPreparationWindowKey{}, true)
}
func BrowserPreparationWindowCapable(ctx context.Context) bool {
	v, _ := ctx.Value(browserPreparationWindowKey{}).(bool)
	return v && BrowserBatchCapable(ctx)
}

func WithBrowserBatchCapability(ctx context.Context) context.Context {
	return context.WithValue(ctx, browserBatchCapabilityKey{}, true)
}
func BrowserBatchCapable(ctx context.Context) bool {
	v, _ := ctx.Value(browserBatchCapabilityKey{}).(bool)
	return v
}

// 批次指令只由网站调度器设置；prepared/verified 是原节点的持久回执。
type BrowserVideoBatch struct {
	// 新批次整批发送；准备窗口不截断发送名单，旧批次保持原协议。
	SubmitAll    bool   `json:"submitAll,omitempty"`
	SubmitPermit string `json:"submitPermit,omitempty"`
	RetryEach    bool   `json:"retryEach,omitempty"`
	PrepareUntil int64  `json:"prepareUntil,omitempty"`
	PrepareLimit int    `json:"prepareLimit,omitempty"`
	ID           string `json:"id"`
	Order        int    `json:"order"`
	Command      string `json:"command"`
	Prepared     bool   `json:"prepared,omitempty"`
	Verified     bool   `json:"verified,omitempty"`
	LastClaim    int64  `json:"lastClaim,omitempty"`
	SourceHash   string `json:"sourceHash,omitempty"`
	Resume       uint64 `json:"resume,omitempty"`
	// 本站画布上的行列，扩展按统一间距在豆包画布排成同样的网格。
	Layout bool   `json:"layout,omitempty"`
	Row    int    `json:"row,omitempty"`
	Col    int    `json:"col,omitempty"`
	Shape  string `json:"shape,omitempty"`
	Refs   bool   `json:"refs,omitempty"`
	// 持久：整批成片目标与本项已自动重试次数；目标为 0 时不自动重试。
	RetryTarget int `json:"retryTarget,omitempty"`
	Retries     int `json:"retries,omitempty"`
	// 仅在领取/查询回执中计算，不代表持久状态。
	Retry        bool                     `json:"retry,omitempty"`
	RetryLeft    int                      `json:"retryLeft,omitempty"`
	RetryJobs    []string                 `json:"retryJobs,omitempty"`
	Peers        []string                 `json:"peers,omitempty"`
	PreparePeers []BrowserPreparationPeer `json:"preparePeers,omitempty"`
}

type BrowserPreparationPeer struct {
	ID      string `json:"id"`
	Attempt uint64 `json:"attempt,omitempty"`
}

func WithBrowserNativeReferences(ctx context.Context) context.Context {
	return context.WithValue(ctx, browserNativeReferencesKey{}, true)
}
func BrowserNativeReferencesCapable(ctx context.Context) bool {
	v, _ := ctx.Value(browserNativeReferencesKey{}).(bool)
	return v
}

func WithBrowserRetryCapability(ctx context.Context) context.Context {
	return context.WithValue(ctx, browserRetryCapabilityKey{}, true)
}
func BrowserRetryCapable(ctx context.Context) bool {
	v, _ := ctx.Value(browserRetryCapabilityKey{}).(bool)
	return v
}

func WithBrowserAttempt(ctx context.Context, attempt uint64) context.Context {
	return context.WithValue(ctx, browserAttemptKey{}, attempt)
}
func BrowserAttempt(ctx context.Context) uint64 {
	v, _ := ctx.Value(browserAttemptKey{}).(uint64)
	return v
}

// Browser credentials authorize only the paired account's browser-video queue.
// No browser cookies, passwords or provider credentials are stored here.
type BrowserVideoDevice struct {
	RemovalPending     bool                    `json:"removalPending,omitempty"`
	Hosted             bool                    `json:"hosted,omitempty"`
	HostProvisioned    bool                    `json:"hostProvisioned,omitempty"`
	HostRequestID      string                  `json:"hostRequestId,omitempty"`
	HostControlUntil   time.Time               `json:"hostControlUntil,omitempty"`
	HostSwitchUntil    time.Time               `json:"hostSwitchUntil,omitempty"`
	HostSession        HostedSession           `json:"hostSession,omitempty"`
	HostLoginInvalidAt int64                   `json:"hostLoginInvalidAt,omitempty"`
	ID                 string                  `json:"id"`
	Name               string                  `json:"name"`
	TokenHash          string                  `json:"tokenHash,omitempty"`
	LastSeen           time.Time               `json:"lastSeen"`
	Revoked            bool                    `json:"revoked,omitempty"`
	CanvasCache        BrowserVideoCanvasCache `json:"canvasCache"`
	Pool               *BrowserPoolAccount     `json:"pool,omitempty"`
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
	SHA256  string `json:"sha256,omitempty"`
}

type BrowserPromptPart struct {
	Text    string `json:"text,omitempty"`
	AssetID string `json:"assetId,omitempty"`
}

// Private browser receipt. It is never exposed in public workflow responses.
type BrowserVideoTarget struct {
	GenerationKey     string `json:"generationKey,omitempty"`
	CanvasURL         string `json:"canvasUrl"`
	NodeID            string `json:"nodeId"`
	GenerationVersion string `json:"generationVersion,omitempty"`
}

type BrowserVideoJob struct {
	// Negotiated once at first claim. Existing/partially prepared jobs keep
	// their original attachment path, even after an extension upgrade.
	ReferenceMode      string                   `json:"referenceMode,omitempty"`
	PromptParts        []BrowserPromptPart      `json:"promptParts,omitempty"`
	Target             *BrowserVideoTarget      `json:"target,omitempty"`
	RetryOf            string                   `json:"retryOf,omitempty"`
	RetryGenerationKey string                   `json:"retryGenerationKey,omitempty"`
	RetriedBy          string                   `json:"retriedBy,omitempty"`
	OwnerID            int64                    `json:"ownerId,omitempty"`
	Pool               bool                     `json:"pool,omitempty"`
	Attempt            uint64                   `json:"attempt,omitempty"`
	QuotaDay           string                   `json:"quotaDay,omitempty"`
	Billing            *BrowserPoolBilling      `json:"billing,omitempty"`
	ID                 string                   `json:"id"`
	WorkflowID         string                   `json:"workflowId"`
	NodeID             string                   `json:"nodeId"`
	DeviceID           string                   `json:"deviceId"`
	Title              string                   `json:"title"`
	Batch              *BrowserVideoBatch       `json:"batch,omitempty"`
	Model              string                   `json:"model"`
	Prompt             string                   `json:"prompt"`
	Params             VideoParamsDTO           `json:"params"`
	References         []BrowserVideoReference  `json:"references"`
	Phase              string                   `json:"phase"`
	GenerationPercent  *float64                 `json:"generationPercent,omitempty"`
	SubmissionStarted  bool                     `json:"submissionStarted,omitempty"`
	SessionURL         string                   `json:"sessionUrl,omitempty"`
	ErrorCode          string                   `json:"errorCode,omitempty"`
	Preparation        *BrowserVideoPreparation `json:"preparation,omitempty"`
	Delivery           *BrowserVideoDelivery    `json:"delivery,omitempty"`
	DeliveryStartedAt  string                   `json:"deliveryStartedAt,omitempty"`
	Revision           uint64                   `json:"revision"`
	Run                RunDTO                   `json:"run"`
	ResultAssetID      string                   `json:"resultAssetId,omitempty"`
	ResultName         string                   `json:"resultName,omitempty"`
	Published          bool                     `json:"published,omitempty"`
	// Server-only durable audit checkpoint, omitted from worker claim responses.
	UsageRecord *UsageRecord `json:"usageRecord,omitempty"`
	// Populated only in the claim response; persisted on the device, not the job.
	CanvasCache      *BrowserVideoCanvasCache `json:"canvasCache,omitempty"`
	ReferenceUploads []BrowserReferenceUpload `json:"referenceUploads,omitempty"`
}

type BrowserVideoState struct {
	Pool        *BrowserPoolSettings `json:"pool,omitempty"`
	PairHash    string               `json:"pairHash,omitempty"`
	PairExpires time.Time            `json:"pairExpires"`
	Devices     []BrowserVideoDevice `json:"devices"`
	Jobs        []BrowserVideoJob    `json:"jobs"`
}

// 网站账号池独立保存；每日计数为本站调度上限，不代表网页实际余额。
type BrowserPoolSettings struct {
	PrepareConcurrency int               `json:"prepareConcurrency"`
	Enabled            bool              `json:"enabled"`
	Concurrency        int               `json:"concurrency"`
	Revision           uint64            `json:"revision"`
	Prices             map[string]string `json:"prices"`
}

type BrowserPoolAccount struct {
	Enabled       bool     `json:"enabled"`
	DailyLimit    int      `json:"dailyLimit"`
	Priority      int      `json:"priority"`
	Models        []string `json:"models"`
	Day           string   `json:"day,omitempty"`
	Submitted     int      `json:"submitted"`
	BlockedReason string   `json:"blockedReason,omitempty"`
	BlockedUntil  string   `json:"blockedUntil,omitempty"`
}

type BrowserPoolBilling struct {
	Plan      *rating.Version `json:"plan,omitempty"`
	Price     string          `json:"price"`
	Ready     bool            `json:"ready"`
	Finalized bool            `json:"finalized"`
	Usage     *meter.Usage    `json:"usage,omitempty"`
}

type BrowserPoolAccountUpdate struct {
	Revision   uint64   `json:"revision"`
	Name       string   `json:"name"`
	Enabled    bool     `json:"enabled"`
	DailyLimit int      `json:"dailyLimit"`
	Priority   int      `json:"priority"`
	Models     []string `json:"models"`
}

type BrowserPoolAccountDTO struct {
	RemovalPending      bool                          `json:"removalPending,omitempty"`
	DeleteBlockedReason string                        `json:"deleteBlockedReason,omitempty"`
	Statistics          *BrowserPoolAccountStatistics `json:"statistics,omitempty"`
	HostSession         HostedSession                 `json:"hostSession"`
	Hosted              bool                          `json:"hosted"`
	HostProvisioned     bool                          `json:"hostProvisioned"`
	ID                  string                        `json:"id"`
	Name                string                        `json:"name"`
	LastSeen            time.Time                     `json:"lastSeen"`
	Online              bool                          `json:"online"`
	Status              string                        `json:"status"`
	Reserved            int                           `json:"reserved"`
	Remaining           int                           `json:"remaining"`
	QuotaStatus         string                        `json:"quotaStatus"` // unknown / exhausted / recheck；remaining=-1 表示无法预知。
	CanvasCache         BrowserVideoCanvasCache       `json:"canvasCache"`
	BrowserPoolAccount
}

type BrowserPoolDTO struct {
	PriceDescriptions     map[string]rating.Description `json:"priceDescriptions,omitempty"`
	PricedModels          []string                      `json:"pricedModels,omitempty"`
	StatisticsSince       string                        `json:"statisticsSince,omitempty"`
	StatisticsUntil       string                        `json:"statisticsUntil,omitempty"`
	StatisticsError       string                        `json:"statisticsError,omitempty"`
	UnattributedSuccesses int                           `json:"unattributedSuccesses,omitempty"`
	BrowserPoolSettings
	Timezone  string                  `json:"timezone"`
	NextReset string                  `json:"nextReset"`
	Accounts  []BrowserPoolAccountDTO `json:"accounts"`
	Queued    int                     `json:"queued"`
	Active    int                     `json:"active"`
}

type BrowserPoolAccountStatistics struct {
	Succeeded30Days int    `json:"succeeded30Days"`
	SucceededToday  int    `json:"succeededToday"`
	LastSucceededAt string `json:"lastSucceededAt,omitempty"`
}

type BrowserVideoPairing struct {
	Code      string    `json:"code"`
	ExpiresAt time.Time `json:"expiresAt"`
}

type BrowserVideoEvent struct {
	Target            *BrowserVideoTarget      `json:"target,omitempty"`
	ResumeDelivery    bool                     `json:"resumeDelivery,omitempty"`
	GenerationPercent *float64                 `json:"generationPercent,omitempty"`
	Phase             string                   `json:"phase"`
	SessionURL        string                   `json:"sessionUrl,omitempty"`
	ErrorCode         string                   `json:"errorCode,omitempty"`
	Preparation       *BrowserVideoPreparation `json:"preparation,omitempty"`
	Delivery          *BrowserVideoDelivery    `json:"delivery,omitempty"`
	// 原节点自动重试的累计次数，只增不减。
	Retries int `json:"retries,omitempty"`
}

// Only fixed stages and byte counts cross the browser boundary. URLs and
// transfer credentials remain in the browser; UpdatedAt is server generated.
type BrowserVideoDelivery struct {
	Stage         string `json:"stage"`
	ReceivedBytes int64  `json:"receivedBytes,omitempty"`
	TotalBytes    int64  `json:"totalBytes,omitempty"`
	UpdatedAt     string `json:"updatedAt,omitempty"`
}

// Fixed step identifiers and counts only; never persist raw browser exceptions,
// prompts, asset names, page addresses or credentials in diagnostics.
type BrowserVideoPreparation struct {
	ReferenceTimings []ReferenceTiming `json:"referenceTimings,omitempty"`
	Step             string            `json:"step"`
	Reason           string            `json:"reason,omitempty"`
	ReloadCount      int               `json:"reloadCount,omitempty"`
	ReferenceNumber  int               `json:"referenceNumber,omitempty"`
	ReceivedBytes    int64             `json:"receivedBytes,omitempty"`
	TotalBytes       int64             `json:"totalBytes,omitempty"`
}
