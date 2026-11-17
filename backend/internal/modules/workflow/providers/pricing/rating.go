package pricing

import (
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"encoding/json"
	"fmt"
)

// Compile 集中解释旧价目；新方案直接使用已冻结的不可变版本。
func (p Price) Compile(subject, kind string) (rating.Version, error) {
	if p.Plan != nil {
		raw, _ := json.Marshal(p.Plan)
		var v rating.Version
		_ = json.Unmarshal(raw, &v)
		return v, rating.Validate(v)
	}
	if subject == "" {
		subject = "legacy"
	}
	if kind == "" {
		kind = "image"
		if p.Mode == "per_token" {
			kind = "text"
		}
		if p.Mode == "per_second" {
			kind = "video"
		}
	}
	v, e := rating.BuildTemplate(rating.Template{Mode: p.Mode, UnitPrice: p.UnitPrice, InputPrice: p.InputPrice, OutputPrice: p.OutputPrice, ResolutionPrices: p.ResolutionPrices, DurationMetric: rating.RequestedDuration}, subject, "retail", kind)
	if e != nil {
		return v, e
	}
	v.Legacy = true
	v.LegacyMode = p.Mode
	v.Policy.Success = "legacy_terminal"
	v.Policy.Auxiliary = "user"
	v.ID = "legacy_" + rating.Fingerprint(v)
	return v, nil
}
func (p Price) Describe() rating.Description {
	v, e := p.Compile("legacy", "")
	if e != nil {
		return rating.Description{Status: "unpriced", Label: "未定价"}
	}
	return rating.Describe(v)
}
func (p Price) Quote(input, output int, durationMS int64, spec rating.Specification) (rating.Quote, error) {
	v, e := p.Compile("legacy", "")
	if e != nil {
		return rating.Quote{}, e
	}
	q := map[string]int64{rating.InvocationCount: 1}
	if input >= 0 {
		q[rating.InputTokens] = int64(input)
	}
	if output >= 0 {
		q[rating.OutputTokens] = int64(output)
	}
	if durationMS > 0 {
		q[rating.RequestedDuration] = durationMS
	}
	if rating.IsFree(v) {
		return rating.MakeQuote(v, spec, q, 0)
	}
	r, e := rating.Evaluate(rating.Evaluation{Version: v, Specification: spec, Quantities: q, Reserve: true})
	if e != nil {
		return rating.Quote{}, e
	}
	if r.Status != "ready" {
		unknown := rating.Quote{Version: v, Subject: v.Subject, Specification: spec, Expected: q, AuthorizationSource: "available_balance"}
		unknown.Fingerprint = rating.Fingerprint(unknown)
		unknown.ID = unknown.Fingerprint
		return unknown, nil
	}
	return rating.MakeQuote(v, spec, q, r.TotalMicros)
}

// Receipt 不再维护按次/秒/Token 三套算费；只把可靠用量转换成事实并委托同一内核。
func (p Price) Receipt(u meter.Usage) meter.Usage {
	providerFinal := u.Settled
	v, e := p.Compile("legacy", "")
	if u.Billing == nil {
		u.Billing = &rating.Settlement{Payer: "site", Purpose: "user"}
	} else {
		raw, _ := json.Marshal(u.Billing)
		var copy rating.Settlement
		_ = json.Unmarshal(raw, &copy)
		u.Billing = &copy
	}
	b := u.Billing
	if b.Quote != nil {
		v = b.Quote.Version
		e = rating.Validate(v)
	}
	if u.CostSource == "provider" && u.Settled && u.ActualCost != "" {
		b.Cost = &rating.Cost{Status: "unknown", Currency: u.CostCurrency, ReportedAmount: u.ActualCost}
		if u.CostCurrency == "CNY" {
			if n, err := rating.LegacyMicros(u.ActualCost); err == nil {
				b.Cost.Status = "actual"
				b.Cost.ActualMicros = &n
			}
		}
	}
	if e != nil {
		u.Settled = false
		u.ActualCost = ""
		b.Status, b.ReviewReason = "review", "missing_price"
		return u
	}
	spec := rating.Specification{}
	if b.Quote != nil {
		for k, v := range b.Quote.Specification {
			spec[k] = v
		}
	} else if u.Resolution != "" {
		spec["resolution"] = u.Resolution
	}
	u.CostSource = "configured_price"
	u.PricingMode = p.Mode
	u.UnitPrice = p.UnitPrice
	u.InputPrice = p.InputPrice
	u.OutputPrice = p.OutputPrice
	u.ActualCost = ""
	u.Settled = false
	if rate, ok := p.ResolutionPrices[u.Resolution]; ok {
		u.UnitPrice = rate
	}
	if p.Plan != nil && !p.Plan.Legacy {
		u.PricingMode = "items"
	}
	if b.Quote != nil {
		if b.Quote.EstimateKnown {
			u.EstimatedCost = rating.Yuan(b.Quote.EstimatedMicros)
		} else {
			u.EstimatedCost = ""
		}
	} else if quote, err := p.Quote(-1, -1, int64(u.DurationSec)*1000, spec); err == nil {
		b.Quote = &quote
		if quote.EstimateKnown {
			u.EstimatedCost = rating.Yuan(quote.EstimatedMicros)
		} else {
			u.EstimatedCost = ""
		}
	}
	if v.Legacy && p.Mode == "per_request" {
		u.EstimatedCost = u.UnitPrice
	}
	terminal := u.Status == "succeeded" || u.Status == "succeeded_storage_failed" || (u.Status == "failed" || u.Status == "expired" || u.Status == "cancelled") && (providerFinal || u.InputTokens != nil || u.OutputTokens != nil)
	receipt := u.ReceiptID
	if receipt == "" {
		receipt = u.TaskID
	}
	if receipt == "" {
		receipt = "final"
	}
	version := u.ReceiptVersion
	if version == 0 {
		version = 1
		if terminal {
			version = 2
		}
	}
	if b.InvocationID == "" {
		b.InvocationID = "legacy:" + receipt
	}
	if b.OperationID == "" {
		b.OperationID = b.InvocationID
	}
	if b.AttemptID == "" {
		b.AttemptID = b.InvocationID + ":direct"
	}
	facts := []rating.Fact{}
	add := func(metric string, n int64, source string) {
		facts = append(facts, rating.Fact{OperationID: b.OperationID, InvocationID: b.InvocationID, AttemptID: b.AttemptID, Metric: metric, Quantity: n, Source: source, ReceiptID: receipt, Version: version, Kind: "cumulative", Final: terminal})
	}
	if u.Status == "succeeded" || u.Status == "succeeded_storage_failed" {
		add(rating.InvocationCount, 1, rating.SourceSuccess)
	}
	if u.InputTokens != nil {
		add(rating.InputTokens, int64(*u.InputTokens), rating.SourceProvider)
	}
	if u.OutputTokens != nil {
		add(rating.OutputTokens, int64(*u.OutputTokens), rating.SourceProvider)
	}
	if b.Quote != nil {
		if n, ok := b.Quote.Expected[rating.RequestedDuration]; ok {
			add(rating.RequestedDuration, n, rating.SourceRequest)
		}
	} else if u.DurationSec > 0 {
		add(rating.RequestedDuration, int64(u.DurationSec)*1000, rating.SourceRequest)
	}
	frozenDuration := false
	if b.Quote != nil {
		_, frozenDuration = b.Quote.Expected[rating.RequestedDuration]
	}
	if !frozenDuration && u.DurationMS != nil {
		add(rating.RequestedDuration, *u.DurationMS, rating.SourceRequest)
	}
	if u.OutputDurationMS != nil {
		add(rating.OutputDuration, *u.OutputDurationMS, rating.SourceProvider)
	}
	if u.BilledDurationMS != nil {
		add(rating.ProviderDuration, *u.BilledDurationMS, rating.SourceProvider)
	}
	b.Facts = facts
	b.ExecutionStatus = u.Status
	result, err := rating.EvaluateFacts(v, spec, facts, b.AttemptID, u.Status)
	if err != nil {
		b.Status, b.ReviewReason = "review", err.Error()
		return u
	}
	b.Result = &result
	b.Status = result.Status
	b.UsageStatus = "complete"
	b.Eligibility = "eligible"
	if result.Status == "review" {
		b.UsageStatus = "incomplete"
		b.ReviewReason = fmt.Sprint(result.Reasons)
		return u
	}
	u.Settled = true
	u.ActualCost = rating.Yuan(result.TotalMicros)
	if result.Status == "exempt" {
		b.Eligibility = "exempt"
	}
	// 兼容字段保留旧金额字面形式；账本和计算内核始终使用同一个整数结果。
	if v.Legacy {
		if u.Status == "failed" {
			u.ActualCost = "0"
		}
		if p.Mode == "per_request" {
			u.EstimatedCost = u.UnitPrice
			if result.Status == "ready" {
				u.ActualCost = u.UnitPrice
			}
		}
	}
	return u
}
