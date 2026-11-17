// Package rating 定义无业务模块依赖的计量契约与精确计价内核。
package rating

import "context"

const (
	SchemaVersion     = 1
	SemanticsVersion  = "rating-v1"
	InvocationCount   = "invocation_count"
	InputTokens       = "input_tokens_total"
	OutputTokens      = "output_tokens_total"
	RequestedDuration = "requested_duration_ms"
	OutputDuration    = "output_duration_ms"
	ProviderDuration  = "provider_billed_duration_ms"
	// LegacyReportedCost 仅解释旧回执透传金额，不作为新版价格模板的可选指标。
	LegacyReportedCost = "legacy_reported_cost_micros"
	SourceRequest      = "validated_request"
	SourceProvider     = "provider_receipt"
	SourceSuccess      = "server_success"
	SourceLegacy       = "legacy_receipt"
)

type Specification map[string]string
type Metric struct {
	ID          string   `json:"id"`
	Unit        string   `json:"unit"`
	Sources     []string `json:"sources"`
	Aggregation string   `json:"aggregation"`
	Includes    []string `json:"includes,omitempty"`
	LegacyOnly  bool     `json:"legacyOnly,omitempty"`
}

// Fact 只有整数基础单位；Final=false 的预估/中间回执不用于实际收费。
type Fact struct {
	OperationID  string `json:"operationId"`
	InvocationID string `json:"invocationId"`
	AttemptID    string `json:"attemptId"`
	Metric       string `json:"metric"`
	Quantity     int64  `json:"quantity"`
	Source       string `json:"source"`
	ReceiptID    string `json:"receiptId"`
	Version      int64  `json:"version"`
	Kind         string `json:"kind"` // cumulative / delta
	Final        bool   `json:"final"`
}
type Condition struct {
	Field  string   `json:"field"`
	Op     string   `json:"op"`
	Values []string `json:"values"`
}
type Item struct {
	ID         string      `json:"id"`
	Metric     string      `json:"metric"`
	Basis      int64       `json:"basis"`
	RateMicros int64       `json:"rateMicros"`
	Step       int64       `json:"step,omitempty"`
	Minimum    int64       `json:"minimum,omitempty"`
	Conditions []Condition `json:"conditions,omitempty"`
}
type ChargePolicy struct {
	Success             string `json:"success"`             // logical_success / legacy_terminal
	StorageFailure      string `json:"storageFailure"`      // charge / refund
	Auxiliary           string `json:"auxiliary"`           // platform / user (legacy)
	QuantityRounding    string `json:"quantityRounding"`    // ceiling
	SettlementRounding  string `json:"settlementRounding"`  // half_up
	ReservationRounding string `json:"reservationRounding"` // ceiling
}
type Version struct {
	ID          string              `json:"id"`
	Subject     string              `json:"subject"`
	Scope       string              `json:"scope"` // retail / cost / personal_reference
	Kind        string              `json:"kind"`  // text / image / video / browser_pool
	Currency    string              `json:"currency"`
	Schema      int                 `json:"schema"`
	Semantics   string              `json:"semantics"`
	Items       []Item              `json:"items"`
	Policy      ChargePolicy        `json:"policy"`
	Domains     map[string][]string `json:"domains,omitempty"`
	Legacy      bool                `json:"legacy,omitempty"`
	LegacyMode  string              `json:"legacyMode,omitempty"`
	CreatedAt   string              `json:"createdAt,omitempty"`
	PublishedAt string              `json:"publishedAt,omitempty"`
}
type Offering struct {
	Subject       string              `json:"subject"`
	Kind          string              `json:"kind"`
	Model         string              `json:"model"`
	Title         string              `json:"title"`
	Scope         string              `json:"scope"`
	Metrics       []string            `json:"metrics"`
	Domains       map[string][]string `json:"domains,omitempty"`
	Candidates    []Candidate         `json:"candidates,omitempty"`
	Legacy        *Version            `json:"legacy,omitempty"`
	Compatibility string              `json:"compatibility,omitempty"`
}
type Candidate struct {
	ID      string   `json:"id"`
	Model   string   `json:"model"`
	Metrics []string `json:"metrics"`
	Active  bool     `json:"active"`
	Reason  string   `json:"reason,omitempty"`
}
type Line struct {
	ItemID           string `json:"itemId"`
	Metric           string `json:"metric"`
	ActualQuantity   int64  `json:"actualQuantity"`
	BillableQuantity int64  `json:"billableQuantity"`
	Basis            int64  `json:"basis"`
	RateMicros       int64  `json:"rateMicros"`
	ExactMicros      string `json:"exactMicros"`
	AmountMicros     int64  `json:"amountMicros"`
}
type Result struct {
	VersionID   string   `json:"versionId"`
	Semantics   string   `json:"semantics"`
	Lines       []Line   `json:"lines"`
	TotalMicros int64    `json:"totalMicros"`
	Status      string   `json:"status"` // ready / review / exempt
	Reasons     []string `json:"reasons,omitempty"`
	Fingerprint string   `json:"fingerprint"`
}
type Quote struct {
	EstimateKnown bool `json:"estimateKnown"`
	// 仅兼容旧价组：首选有价但备用依赖回执时，在受理边界另行冻结保守授权，不改变首选预留。
	LegacyUnknownExposure      bool             `json:"legacyUnknownExposure,omitempty"`
	LegacyAuthorizationCeiling *int64           `json:"legacyAuthorizationCeilingMicros,omitempty"`
	AuthorizationSource        string           `json:"authorizationSource,omitempty"`
	AuthorizationCeilingMicros *int64           `json:"authorizationCeilingMicros,omitempty"`
	ID                         string           `json:"id"`
	OperationID                string           `json:"operationId"`
	InvocationID               string           `json:"invocationId"`
	Subject                    string           `json:"subject"`
	Version                    Version          `json:"version"`
	Specification              Specification    `json:"specification"`
	Expected                   map[string]int64 `json:"expected"`
	EstimatedMicros            int64            `json:"estimatedMicros"`
	ReservedMicros             int64            `json:"reservedMicros"`
	AuthorizedMicros           int64            `json:"authorizedMicros"`
	ExecutionFingerprint       string           `json:"executionFingerprint,omitempty"`
	Fingerprint                string           `json:"fingerprint"`
}
type Settlement struct {
	OperationID     string  `json:"operationId"`
	InvocationID    string  `json:"invocationId"`
	AttemptID       string  `json:"attemptId"`
	Purpose         string  `json:"purpose"`
	Payer           string  `json:"payer"` // site / user_owned / platform
	Quote           *Quote  `json:"quote,omitempty"`
	Facts           []Fact  `json:"facts,omitempty"`
	Result          *Result `json:"result,omitempty"`
	ExecutionStatus string  `json:"executionStatus"`
	UsageStatus     string  `json:"usageStatus"`
	Eligibility     string  `json:"eligibility"`
	Status          string  `json:"status"`
	ReviewReason    string  `json:"reviewReason,omitempty"`
	Cost            *Cost   `json:"cost,omitempty"`
}

// Attempt 记录一次具体渠道执行；零售只选择有效尝试，失败尝试仍可保留平台成本。
type Attempt struct {
	ID           string   `json:"id"`
	OperationID  string   `json:"operationId"`
	InvocationID string   `json:"invocationId"`
	Channel      string   `json:"channel"`
	Model        string   `json:"model"`
	Status       string   `json:"status"`
	Facts        []Fact   `json:"facts,omitempty"`
	Cost         *Cost    `json:"cost,omitempty"`
	CostVersion  *Version `json:"costVersion,omitempty"`
}

type Cost struct {
	Status          string  `json:"status"`
	Currency        string  `json:"currency,omitempty"`
	ReportedAmount  string  `json:"reportedAmount,omitempty"`
	ReferenceMicros *int64  `json:"referenceMicros,omitempty"`
	EstimatedMicros *int64  `json:"estimatedMicros,omitempty"`
	ActualMicros    *int64  `json:"actualMicros,omitempty"`
	Channel         string  `json:"channel,omitempty"`
	Model           string  `json:"model,omitempty"`
	Result          *Result `json:"result,omitempty"`
}
type Description struct {
	Status    string `json:"status"`
	Label     string `json:"label"`
	Detail    string `json:"detail,omitempty"`
	VersionID string `json:"versionId,omitempty"`
	Scope     string `json:"scope,omitempty"`
	Legacy    bool   `json:"legacy,omitempty"`
}
type Evaluation struct {
	Version       Version          `json:"version"`
	Specification Specification    `json:"specification"`
	Quantities    map[string]int64 `json:"quantities"`
	Reserve       bool             `json:"reserve"`
}
type Template struct {
	Mode             string            `json:"mode"`
	UnitPrice        string            `json:"unitPrice,omitempty"`
	InputPrice       string            `json:"inputPrice,omitempty"`
	OutputPrice      string            `json:"outputPrice,omitempty"`
	DurationMetric   string            `json:"durationMetric,omitempty"`
	ResolutionPrices map[string]string `json:"resolutionPrices,omitempty"`
}
type operationKey struct{}
type snapshotKey struct{}

func WithOperation(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, operationKey{}, id)
}
func Operation(ctx context.Context) string { v, _ := ctx.Value(operationKey{}).(string); return v }
func WithSnapshot(ctx context.Context, v Version) context.Context {
	return context.WithValue(ctx, snapshotKey{}, CloneVersion(v))
}
func Snapshot(ctx context.Context) (Version, bool) {
	v, ok := ctx.Value(snapshotKey{}).(Version)
	return CloneVersion(v), ok
}
