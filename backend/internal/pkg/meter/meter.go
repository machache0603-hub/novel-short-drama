// Package meter transports provider-reported usage without depending on business modules.
package meter

import (
	"backend/internal/pkg/rating"
	"context"
	"encoding/json"
)

type Usage struct {
	Billing          *rating.Settlement `json:"billing,omitempty"`
	DurationMS       *int64             `json:"durationMs,omitempty"`
	OutputDurationMS *int64             `json:"outputDurationMs,omitempty"`
	BilledDurationMS *int64             `json:"billedDurationMs,omitempty"`
	ReceiptID        string             `json:"receiptId,omitempty"`
	ReceiptVersion   int64              `json:"receiptVersion,omitempty"`
	CostCurrency     string             `json:"costCurrency,omitempty"`
	Resolution       string             `json:"resolution,omitempty"`
	DurationSec      int                `json:"durationSec,omitempty"`
	InputTokens      *int               `json:"inputTokens,omitempty"`
	OutputTokens     *int               `json:"outputTokens,omitempty"`
	PricingMode      string             `json:"pricingMode,omitempty"`
	UnitPrice        string             `json:"unitPrice,omitempty"`
	InputPrice       string             `json:"inputPrice,omitempty"`
	OutputPrice      string             `json:"outputPrice,omitempty"`
	CostSource       string             `json:"costSource,omitempty"`
	TaskID           string             `json:"taskId,omitempty"`
	Status           string             `json:"status,omitempty"`
	EstimatedCost    string             `json:"estimatedCost,omitempty"`
	ActualCost       string             `json:"actualCost,omitempty"`
	RefundedCost     string             `json:"refundedCost,omitempty"`
	Tokens           *int               `json:"tokens,omitempty"`
	Settled          bool               `json:"settled"`
	// 以下为对账依据（可选，旧记录没有）：实际调用协议，以及上游单独报告的缓存写入、缓存读取 Token。
	// Messages 协议的 InputTokens 已包含这两部分；其他协议的缓存部分本就计入输入，仅作记录。
	Protocol            string `json:"protocol,omitempty"`
	CacheCreationTokens *int   `json:"cacheCreationTokens,omitempty"`
	CacheReadTokens     *int   `json:"cacheReadTokens,omitempty"`
}
type Billing struct {
	Status    string      `json:"status"`
	Estimated json.Number `json:"estimated_cost"`
	Actual    json.Number `json:"customer_cost"`
}
type TokenUsage struct {
	Input      *int `json:"input_tokens"`
	Output     *int `json:"output_tokens"`
	Prompt     *int `json:"prompt_tokens"`
	Completion *int `json:"completion_tokens"`
	Total      *int `json:"total_tokens"`
	// 上游单独报告的缓存写入 / 读取 Token（Anthropic 字段名），只作对账记录，不参与 Counts。
	CacheCreation *int `json:"cache_creation_input_tokens,omitempty"`
	CacheRead     *int `json:"cache_read_input_tokens,omitempty"`
	// Protocol 由执行器在解析后写入，不从上游 JSON 读取。
	Protocol string `json:"-"`
}
type key struct{}
type Observer func(Usage) error

func WithObserver(ctx context.Context, fn Observer) context.Context {
	return context.WithValue(ctx, key{}, fn)
}
func Report(ctx context.Context, id, status string, b Billing, t TokenUsage) error {
	fn, _ := ctx.Value(key{}).(Observer)
	if fn == nil {
		return nil
	}
	input, output := t.Counts()
	u := Usage{InputTokens: input, OutputTokens: output, CostSource: "provider", TaskID: id, Status: status, EstimatedCost: b.Estimated.String(), Tokens: t.Total,
		Protocol: t.Protocol, CacheCreationTokens: t.CacheCreation, CacheReadTokens: t.CacheRead}
	// Queued image tasks may include customer_cost before settlement. Never debit it then.
	terminal := status == "succeeded" || status == "failed" || status == "expired" || status == "succeeded_storage_failed"
	if terminal && b.Status == "settled" && b.Actual != "" {
		u.ActualCost = b.Actual.String()
		u.Settled = true
	}
	if status == "failed" && b.Status == "not_billed" {
		u.ActualCost = "0"
		u.Settled = true
	}
	return fn(u)
}

// Observe forwards an already normalized receipt to the parent job.
func Observe(ctx context.Context, u Usage) error {
	fn, _ := ctx.Value(key{}).(Observer)
	if fn != nil {
		return fn(u)
	}
	return nil
}

func (t TokenUsage) Counts() (*int, *int) {
	input, output := t.Input, t.Output
	if input == nil {
		input = t.Prompt
	}
	if output == nil {
		output = t.Completion
	}
	return input, output
}

// CopyPricing retains the exact tariff and real token breakdown for later reconciliation.
func (u *Usage) CopyPricing(v Usage) {
	if v.Billing != nil {
		raw, _ := json.Marshal(v.Billing)
		var copy rating.Settlement
		if json.Unmarshal(raw, &copy) == nil {
			u.Billing = &copy
		}
	}
	if v.DurationMS != nil {
		u.DurationMS = v.DurationMS
	}
	if v.OutputDurationMS != nil {
		u.OutputDurationMS = v.OutputDurationMS
	}
	if v.BilledDurationMS != nil {
		u.BilledDurationMS = v.BilledDurationMS
	}
	if v.ReceiptID != "" {
		u.ReceiptID = v.ReceiptID
	}
	if v.ReceiptVersion > 0 {
		u.ReceiptVersion = v.ReceiptVersion
	}
	if v.CostCurrency != "" {
		u.CostCurrency = v.CostCurrency
	}
	if v.Resolution != "" {
		u.Resolution = v.Resolution
	}
	if v.DurationSec > 0 {
		u.DurationSec = v.DurationSec
	}
	if v.CostSource != "" {
		u.CostSource = v.CostSource
	}
	if v.InputTokens != nil {
		u.InputTokens = v.InputTokens
	}
	if v.OutputTokens != nil {
		u.OutputTokens = v.OutputTokens
	}
	if v.Protocol != "" {
		u.Protocol = v.Protocol
	}
	if v.CacheCreationTokens != nil {
		u.CacheCreationTokens = v.CacheCreationTokens
	}
	if v.CacheReadTokens != nil {
		u.CacheReadTokens = v.CacheReadTokens
	}
	if v.PricingMode != "" {
		u.PricingMode = v.PricingMode
		u.UnitPrice = v.UnitPrice
		u.InputPrice = v.InputPrice
		u.OutputPrice = v.OutputPrice
	}
}
