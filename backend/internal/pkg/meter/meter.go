// Package meter transports provider-reported usage without depending on business modules.
package meter

import (
	"context"
	"encoding/json"
)

type Usage struct {
	Resolution    string `json:"resolution,omitempty"`
	DurationSec   int    `json:"durationSec,omitempty"`
	InputTokens   *int   `json:"inputTokens,omitempty"`
	OutputTokens  *int   `json:"outputTokens,omitempty"`
	PricingMode   string `json:"pricingMode,omitempty"`
	UnitPrice     string `json:"unitPrice,omitempty"`
	InputPrice    string `json:"inputPrice,omitempty"`
	OutputPrice   string `json:"outputPrice,omitempty"`
	CostSource    string `json:"costSource,omitempty"`
	TaskID        string `json:"taskId,omitempty"`
	Status        string `json:"status,omitempty"`
	EstimatedCost string `json:"estimatedCost,omitempty"`
	ActualCost    string `json:"actualCost,omitempty"`
	RefundedCost  string `json:"refundedCost,omitempty"`
	Tokens        *int   `json:"tokens,omitempty"`
	Settled       bool   `json:"settled"`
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
	u := Usage{InputTokens: input, OutputTokens: output, CostSource: "provider", TaskID: id, Status: status, EstimatedCost: b.Estimated.String(), Tokens: t.Total}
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
	if v.PricingMode != "" {
		u.PricingMode = v.PricingMode
		u.UnitPrice = v.UnitPrice
		u.InputPrice = v.InputPrice
		u.OutputPrice = v.OutputPrice
	}
}
