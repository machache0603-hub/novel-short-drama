package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"context"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"
)

const (
	usageDay   = 24 * time.Hour
	usageMonth = 30 * usageDay

	// 使用已落盘的缓存用量标识，兼容未启用分项缓存价的后端源码版本。
	usageCacheSemantics = "rating-token-cache-v1"
	usageCacheRead      = "cache_read_tokens"
	usageCacheWrite     = "cache_creation_tokens"
)

type usageRecordReport struct {
	Category         string       `json:"category"`
	Channel          string       `json:"channel,omitempty"`
	InputTokens      *int64       `json:"inputTokens,omitempty"`
	OutputTokens     *int64       `json:"outputTokens,omitempty"`
	CacheReadTokens  *int64       `json:"cacheReadTokens,omitempty"`
	CacheWriteTokens *int64       `json:"cacheWriteTokens,omitempty"`
	TotalTokens      *int64       `json:"totalTokens,omitempty"`
	Images           *int64       `json:"images,omitempty"`
	RequestedMS      *int64       `json:"requestedMs,omitempty"`
	OutputMS         *int64       `json:"outputMs,omitempty"`
	BilledMS         *int64       `json:"billedMs,omitempty"`
	Payment          usagePayment `json:"payment"`
}

type usagePayment struct {
	Status              string `json:"status"`
	NetMicros           *int64 `json:"netMicros,omitempty"`
	RefundedMicros      *int64 `json:"refundedMicros,omitempty"`
	ReservedQuoteMicros *int64 `json:"reservedQuoteMicros,omitempty"`
}

type usageRecordView struct {
	domain.UsageRecord
	Report usageRecordReport `json:"report"`
}

func usageQuantity(value *int) *int64 {
	if value == nil || *value < 0 {
		return nil
	}
	n := int64(*value)
	return &n
}

func settledUsagePayment(r domain.UsageRecord, category, channel string) usagePayment {
	u := r.Usage
	if category == "system" {
		return usagePayment{Status: "not_applicable"}
	}
	if strings.HasPrefix(r.Model, "user:") || channel == "db2" || channel == "db3" || channel == "db4" || r.ExecutionMode == "canvas_protocol_personal" {
		return usagePayment{Status: "user_owned"}
	}
	if u != nil && u.Billing != nil {
		switch u.Billing.Payer {
		case "user_owned", "platform":
			return usagePayment{Status: u.Billing.Payer}
		}
		if u.Billing.Status == "rejected" {
			return usagePayment{Status: "not_billed"}
		}
	}
	if r.Status == "rejected" && !r.WalletTracked {
		return usagePayment{Status: "not_billed"}
	}
	out := usagePayment{Status: "not_recorded"}
	// 仅使用标记接入钱包的终态回执。ActualCost 是钱包净扣金额，
	// 已扣退款时原回执已扣除退款，不能再减一次。
	if r.WalletTracked && u != nil && terminalUsage(r.Status) && u.Settled {
		if net, err := rating.Micros(u.ActualCost); err == nil {
			out.Status, out.NetMicros = "settled", &net
			if net == 0 && u.Status == "not_billed" {
				out.Status = "not_billed"
			}
		}
		if refunded, err := rating.Micros(u.RefundedCost); err == nil && refunded > 0 {
			out.RefundedMicros = &refunded
			if out.NetMicros != nil && *out.NetMicros == 0 {
				out.Status = "refunded"
			}
		}
	}
	review := r.Status == "review_required" || u != nil && (u.Status == "待核对" || u.Status == "退款待处理" || u.Status == "submission_unknown" || u.Billing != nil && u.Billing.Status == "review")
	if out.NetMicros == nil && review {
		out.Status = "review"
	} else if out.NetMicros == nil && r.WalletTracked && !terminalUsage(r.Status) {
		out.Status = "pending"
	}
	if (out.Status == "review" || out.Status == "pending") && u != nil && u.Billing != nil && u.Billing.Quote != nil && u.Billing.Quote.ReservedMicros > 0 {
		quote := u.Billing.Quote.ReservedMicros
		out.ReservedQuoteMicros = &quote
	}
	return out
}

func terminalUsage(state string) bool {
	switch state {
	case "succeeded", "failed", "cancelled", "interrupted", "rejected", "skipped", "review_required":
		return true
	default:
		return false
	}
}

func describeUsage(r domain.UsageRecord) usageRecordReport {
	out := usageRecordReport{Category: r.Category(), Channel: r.VideoChannel()}
	out.Payment = settledUsagePayment(r, out.Category, out.Channel)
	u := r.Usage
	if out.Category == "image" && r.Status == "succeeded" {
		// 图片使用记录按生成结果所在节点记账，成功时已保存一张图。
		one := int64(1)
		out.Images = &one
	}
	if u == nil {
		return out
	}
	if out.Category == "text" && terminalUsage(r.Status) {
		readTextUsage(&out, u)
	}
	if out.Category == "video" {
		out.RequestedMS = u.DurationMS
		if out.RequestedMS == nil && u.DurationSec > 0 {
			requested := int64(u.DurationSec) * 1000
			out.RequestedMS = &requested
		}
		if terminalUsage(r.Status) {
			out.OutputMS = u.OutputDurationMS
			out.BilledMS = billedUsageDuration(u, out.RequestedMS)
		}
	}
	return out
}

func readTextUsage(out *usageRecordReport, u *meter.Usage) {
	// 使用记录只投影当前调用保存的用量，不叠加流式回执、工具日志或备用尝试。
	out.InputTokens, out.OutputTokens = usageQuantity(u.InputTokens), usageQuantity(u.OutputTokens)
	out.CacheReadTokens, out.CacheWriteTokens = usageQuantity(u.CacheReadTokens), usageQuantity(u.CacheCreationTokens)
	b := u.Billing
	if b != nil && b.Quote != nil && b.AttemptID != "" && len(b.Facts) > 0 {
		quantities, err := rating.QuantitiesFor(b.Quote.Version, b.Facts, b.OperationID, b.InvocationID, b.AttemptID)
		if err != nil {
			out.InputTokens, out.OutputTokens, out.CacheReadTokens, out.CacheWriteTokens = nil, nil, nil, nil
			return
		}
		out.InputTokens, out.OutputTokens = reportedQuantity(quantities, rating.InputTokens), reportedQuantity(quantities, rating.OutputTokens)
		if b.Quote.Version.Semantics == usageCacheSemantics {
			out.CacheReadTokens, out.CacheWriteTokens = reportedQuantity(quantities, usageCacheRead), reportedQuantity(quantities, usageCacheWrite)
		} else if out.InputTokens == nil || u.InputTokens == nil || *out.InputTokens != int64(*u.InputTokens) {
			out.CacheReadTokens, out.CacheWriteTokens = nil, nil
		}
	}
	if out.InputTokens != nil {
		input := *out.InputTokens
		if out.CacheReadTokens != nil && *out.CacheReadTokens > input || out.CacheWriteTokens != nil && *out.CacheWriteTokens > input ||
			out.CacheReadTokens != nil && out.CacheWriteTokens != nil && *out.CacheReadTokens > input-*out.CacheWriteTokens {
			out.CacheReadTokens, out.CacheWriteTokens = nil, nil
		}
		if out.OutputTokens != nil && *out.OutputTokens <= math.MaxInt64-input {
			total := input + *out.OutputTokens
			out.TotalTokens = &total
		}
	}
}

func reportedQuantity(quantities map[string]int64, metric string) *int64 {
	if n, ok := quantities[metric]; ok {
		return &n
	}
	return nil
}

func billedUsageDuration(u *meter.Usage, requested *int64) *int64 {
	if b := u.Billing; b != nil && b.Result != nil {
		var result *int64
		for _, line := range b.Result.Lines {
			switch line.Metric {
			case rating.RequestedDuration, rating.OutputDuration, rating.ProviderDuration:
				if result != nil && *result != line.BillableQuantity {
					return nil
				}
				n := line.BillableQuantity
				result = &n
			}
		}
		return result
	}
	if u.PricingMode == "per_second" && u.Settled {
		return requested
	}
	return nil
}

type usageTotal struct {
	Total    int64 `json:"total"`
	Reported int   `json:"reported"`
}

type usageWindow struct {
	From             time.Time  `json:"from"`
	Records          int        `json:"records"`
	Succeeded        int        `json:"succeeded"`
	Rejected         int        `json:"rejected"`
	SaveFailed       int        `json:"saveFailed"`
	Review           int        `json:"review"`
	InputTokens      usageTotal `json:"inputTokens"`
	OutputTokens     usageTotal `json:"outputTokens"`
	CacheReadTokens  usageTotal `json:"cacheReadTokens"`
	CacheWriteTokens usageTotal `json:"cacheWriteTokens"`
	TotalTokens      usageTotal `json:"totalTokens"`
	Images           usageTotal `json:"images"`
	OutputMS         usageTotal `json:"outputMs"`
	SuccessRequestMS usageTotal `json:"successRequestMs"`
	NetMicros        usageTotal `json:"netMicros"`
	RefundedMicros   usageTotal `json:"refundedMicros"`
}

func (w *usageWindow) add(r domain.UsageRecord, report usageRecordReport) error {
	w.Records++
	var successRequestMS *int64
	switch r.Status {
	case "succeeded":
		w.Succeeded++
		successRequestMS = report.RequestedMS
	case "rejected":
		if isUsageCanvasSaveFailure(r) {
			w.SaveFailed++
		} else {
			w.Rejected++
		}
	}
	if report.Payment.Status == "review" {
		w.Review++
	}
	for _, entry := range [...]struct {
		value *int64
		total *usageTotal
	}{
		{report.InputTokens, &w.InputTokens},
		{report.OutputTokens, &w.OutputTokens},
		{report.CacheReadTokens, &w.CacheReadTokens},
		{report.CacheWriteTokens, &w.CacheWriteTokens},
		{report.TotalTokens, &w.TotalTokens},
		{report.Images, &w.Images},
		{report.OutputMS, &w.OutputMS},
		{successRequestMS, &w.SuccessRequestMS},
		{report.Payment.NetMicros, &w.NetMicros},
		{report.Payment.RefundedMicros, &w.RefundedMicros},
	} {
		if entry.value == nil || *entry.value < 0 {
			continue
		}
		if *entry.value > math.MaxInt64-entry.total.Total {
			return fmt.Errorf("usage window total overflow")
		}
		entry.total.Total += *entry.value
		entry.total.Reported++
	}
	return nil
}

func isUsageCanvasSaveFailure(r domain.UsageRecord) bool {
	return r.Kind == "workflow" && r.Title == "画布图片版本校验" &&
		r.InternalReason != "" && r.WorkflowID != "" && !r.Historical && !r.WalletTracked &&
		r.Usage == nil && r.Model == "" && r.Provider == "" && r.NodeID == "" && r.RunID == "" &&
		r.ExecutionMode == "" && r.Browser == nil && r.Canvas == nil && r.ImageDelivery == nil
}

type usageSummary struct {
	AsOf   time.Time   `json:"asOf"`
	Day    usageWindow `json:"day"`
	Month  usageWindow `json:"month"`
	Models []string    `json:"models"`
}

func (s *service) summarizeUsage(ctx context.Context, f domain.UsageFilter, now time.Time) (usageSummary, error) {
	out := usageSummary{
		AsOf:   now.UTC(),
		Day:    usageWindow{From: now.UTC().Add(-usageDay)},
		Month:  usageWindow{From: now.UTC().Add(-usageMonth)},
		Models: []string{},
	}
	// 日期只控制下方明细，两张卡始终使用滚动窗口。建议型号使用相同筛选但忽略型号自身。
	model := f.Model
	f.From, f.To, f.Model = out.Month.From.Format(time.RFC3339Nano), out.AsOf.Format(time.RFC3339Nano), ""
	models := map[string]struct{}{}
	err := s.usage.VisitSummaries(ctx, f, func(r domain.UsageRecord) error {
		if r.Model != "" {
			models[r.Model] = struct{}{}
		}
		if model != "" && r.Model != model {
			return nil
		}
		report := describeUsage(r)
		if err := out.Month.add(r, report); err != nil {
			return err
		}
		created, _ := time.Parse(time.RFC3339Nano, r.CreatedAt)
		if !created.Before(out.Day.From) {
			return out.Day.add(r, report)
		}
		return nil
	})
	for name := range models {
		out.Models = append(out.Models, name)
	}
	slices.Sort(out.Models)
	return out, err
}
