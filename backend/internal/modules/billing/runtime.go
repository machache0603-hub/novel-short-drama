package billing

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"backend/internal/pkg/chat"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
)

// LegacyWallet 只隔离已经存在的旧扣费记录，不能替新任务创建第二份旧预留。
type LegacyWallet interface {
	LegacyCharge(context.Context, int64, string) (meter.Usage, bool, error)
	Begin(context.Context, int64, string, string) error
	BeginQuoted(context.Context, int64, string, string, meter.Usage) error
	BeginText(context.Context, int64, string, string, meter.Usage) error
	Reserve(context.Context, int64, string, meter.Usage) error
	ReserveUnknown(context.Context, int64, string, meter.Usage) error
	EnsureQuoted(context.Context, int64, string, string, meter.Usage) (meter.Usage, error)
	Observe(context.Context, int64, string, meter.Usage) error
	Finish(context.Context, int64, string) error
	Refund(context.Context, int64, string) (meter.Usage, error)
}

type runtime struct {
	svc    *service
	money  Money
	legacy LegacyWallet
}

// Runtime 供组装点注入工作流；价格与用量决策归计费模块，旧钱包只解释旧身份。
func (m *Module) Runtime(legacy LegacyWallet) *runtime {
	return &runtime{svc: m.svc, money: m.svc.money, legacy: legacy}
}

func (r *runtime) legacyCharge(ctx context.Context, uid int64, id string) (meter.Usage, bool, error) {
	if r.legacy == nil {
		return meter.Usage{}, false, nil
	}
	u, exists, err := r.legacy.LegacyCharge(ctx, uid, id)
	if err != nil {
		return meter.Usage{}, false, fmt.Errorf("读取历史扣费身份: %w", err)
	}
	return u, exists, nil
}

func (r *runtime) Begin(ctx context.Context, uid int64, id, label string) error {
	if _, old, err := r.legacyCharge(ctx, uid, id); err != nil {
		return err
	} else if old {
		return r.legacy.Begin(ctx, uid, id, label)
	}
	return r.begin(ctx, uid, id, label, meter.Usage{})
}

func (r *runtime) BeginQuoted(ctx context.Context, uid int64, id, label string, u meter.Usage) error {
	if _, old, err := r.legacyCharge(ctx, uid, id); err != nil {
		return err
	} else if old {
		return r.legacy.BeginQuoted(ctx, uid, id, label, u)
	}
	return r.begin(ctx, uid, id, label, u)
}

func (r *runtime) BeginText(ctx context.Context, uid int64, id, label string, u meter.Usage) error {
	if _, old, err := r.legacyCharge(ctx, uid, id); err != nil {
		return err
	} else if old {
		return r.legacy.BeginText(ctx, uid, id, label, u)
	}
	return r.begin(ctx, uid, id, label, u)
}

func (r *runtime) begin(ctx context.Context, uid int64, id, label string, u meter.Usage) error {
	if u.Settled || u.ActualCost != "" || u.RefundedCost != "" {
		return ErrInvalid
	}
	b, err := runtimeQuote(ctx, id, u)
	if err != nil {
		return err
	}
	q := b.Quote
	if q.AuthorizedMicros < 0 || q.AuthorizedMicros > rating.MaxMoney || q.ReservedMicros < 0 || q.ReservedMicros > rating.MaxMoney {
		return ErrInvalid
	}
	if q.LegacyUnknownExposure || q.LegacyAuthorizationCeiling != nil {
		if !q.Version.Legacy || q.LegacyAuthorizationCeiling != nil && (*q.LegacyAuthorizationCeiling < 0 || *q.LegacyAuthorizationCeiling > rating.MaxMoney) {
			return ErrInvalid
		}
	}
	if q.AuthorizationCeilingMicros != nil && (*q.AuthorizationCeilingMicros < 0 || *q.AuthorizationCeilingMicros > rating.MaxMoney) {
		return ErrInvalid
	}
	if q.AuthorizationSource != "" && q.AuthorizationSource != "known_quote" && q.AuthorizationSource != "available_balance" && q.AuthorizationSource != "explicit_authorization" {
		return ErrInvalid
	}
	if !q.EstimateKnown && rating.IsFree(q.Version) {
		q.EstimateKnown, q.EstimatedMicros, q.ReservedMicros, q.AuthorizedMicros = true, 0, 0, 0
		q.AuthorizationSource = "known_quote"
	}
	unknown := !q.EstimateKnown
	legacyExposure := q.Version.Legacy && q.LegacyUnknownExposure
	if (unknown || legacyExposure) && (b.Payer == "site" || b.Payer == "") {
		if prior, readErr := r.svc.Record(ctx, uid, id); readErr == nil {
			if prior.Settlement.Quote == nil {
				return ErrInvalid
			}
			q.AuthorizedMicros, q.ReservedMicros = prior.Settlement.Quote.AuthorizedMicros, prior.Settlement.Quote.ReservedMicros
			q.AuthorizationSource = prior.Settlement.Quote.AuthorizationSource
		} else if !errors.Is(readErr, ErrNotFound) {
			return readErr
		} else {
			budget := q.AuthorizedMicros
			if budget == 0 && q.AuthorizationSource != "explicit_authorization" || legacyExposure && q.AuthorizationSource != "explicit_authorization" {
				available, readErr := r.money.AvailableBalance(ctx, uid)
				if readErr != nil {
					return readErr
				}
				budget = 0
				if strings.HasPrefix(available, "-") {
					if _, readErr = rating.LegacyMicros(strings.TrimPrefix(available, "-")); readErr != nil {
						return readErr
					}
				} else if budget, readErr = rating.LegacyMicros(available); readErr != nil {
					return readErr
				}
				q.AuthorizationSource = "available_balance"
			} else {
				q.AuthorizationSource = "explicit_authorization"
			}
			if q.LegacyAuthorizationCeiling != nil && budget > *q.LegacyAuthorizationCeiling {
				budget = *q.LegacyAuthorizationCeiling
			}
			if q.AuthorizationCeilingMicros != nil && budget > *q.AuthorizationCeilingMicros {
				budget = *q.AuthorizationCeilingMicros
			}
			if ceiling, limited := chat.CostCeiling(ctx); limited && budget > max(ceiling, 0) {
				budget = max(ceiling, 0)
			}
			q.AuthorizedMicros = budget
			if !q.EstimateKnown {
				q.ReservedMicros = budget
			}
			if q.ReservedMicros > budget || !q.EstimateKnown && budget == 0 {
				return ErrReview
			}
		}
	}
	if q.AuthorizationSource == "" && q.EstimateKnown {
		q.AuthorizationSource = "known_quote"
	}
	record, err := r.svc.Begin(ctx, uid, id, label, b)
	if err != nil {
		return err
	}
	if !record.DispatchAllowed {
		return fmt.Errorf("原任务已经受理，只能核对原请求，不能再次派发: %w", ErrConflict)
	}
	return nil
}

func (r *runtime) EnsureQuoted(ctx context.Context, uid int64, id, label string, u meter.Usage) (meter.Usage, error) {
	if _, old, err := r.legacyCharge(ctx, uid, id); err != nil {
		return meter.Usage{}, err
	} else if old {
		return r.legacy.EnsureQuoted(ctx, uid, id, label, u)
	}
	if current, err := r.svc.Record(ctx, uid, id); err == nil {
		if current.Settlement.Status == "rejected" {
			return meter.Usage{}, ErrReview
		}
		if current.Label != label {
			return meter.Usage{}, ErrConflict
		}
		// 恢复仅查询原任务，不按当前配置重新报价，不给调用方第二次派发许可。
		return r.Receipt(ctx, uid, id)
	} else if !errors.Is(err, ErrNotFound) {
		return meter.Usage{}, err
	}
	if err := r.begin(ctx, uid, id, label, u); err != nil {
		return meter.Usage{}, err
	}
	return r.Receipt(ctx, uid, id)
}

func (r *runtime) Reserve(ctx context.Context, uid int64, id string, u meter.Usage) error {
	if _, old, err := r.legacyCharge(ctx, uid, id); err != nil {
		return err
	} else if old {
		return r.legacy.Reserve(ctx, uid, id, u)
	}
	if u.Settled || u.ActualCost != "" || u.RefundedCost != "" {
		return ErrInvalid
	}
	b, err := runtimeQuote(ctx, id, u)
	if err != nil {
		return err
	}
	_, err = r.svc.Requote(ctx, uid, id, *b.Quote)
	return err
}

func (r *runtime) ReserveUnknown(ctx context.Context, uid int64, id string, u meter.Usage) error {
	if _, old, err := r.legacyCharge(ctx, uid, id); err != nil {
		return err
	} else if old {
		return r.legacy.ReserveUnknown(ctx, uid, id, u)
	}
	if u.EstimatedCost != "" || u.Settled || u.ActualCost != "" || u.RefundedCost != "" {
		return ErrInvalid
	}
	b, err := runtimeQuote(ctx, id, u)
	if err != nil {
		return err
	}
	current, err := r.svc.Record(ctx, uid, id)
	if err != nil || current.Settlement.Quote == nil {
		if err == nil {
			err = ErrInvalid
		}
		return err
	}
	if current.Settlement.Quote.AuthorizedMicros <= 0 && !rating.IsFree(b.Quote.Version) {
		return ErrReview
	}
	if current.Settlement.Quote.Version.Legacy {
		// 旧未知候选占用受理时已冻结的授权，不在切换时重新获取余额或提高上限。
		b.Quote.EstimateKnown = false
		b.Quote.ReservedMicros = current.Settlement.Quote.AuthorizedMicros
	}
	_, err = r.svc.Requote(ctx, uid, id, *b.Quote)
	return err
}

func (r *runtime) Observe(ctx context.Context, uid int64, id string, u meter.Usage) error {
	if _, old, err := r.legacyCharge(ctx, uid, id); err != nil {
		return err
	} else if old {
		return r.legacy.Observe(ctx, uid, id, u)
	}
	current, err := r.svc.Record(ctx, uid, id)
	if err != nil {
		return err
	}
	b, err := runtimeFacts(current, u)
	if err != nil {
		return err
	}
	updated, err := r.svc.Observe(ctx, uid, id, b)
	if err != nil {
		return err
	}
	if updated.Settlement.Status == "review" || updated.PendingActions > 0 {
		return ErrReview
	}
	return nil
}

func (r *runtime) Finish(ctx context.Context, uid int64, id string) error {
	if _, old, err := r.legacyCharge(ctx, uid, id); err != nil {
		return err
	} else if old {
		return r.legacy.Finish(ctx, uid, id)
	}
	record, err := r.svc.Finish(ctx, uid, id, false)
	if err != nil {
		return err
	}
	if record.Settlement.Status == "review" || record.PendingActions > 0 {
		return ErrReview
	}
	return nil
}

func (r *runtime) Refund(ctx context.Context, uid int64, id string) (meter.Usage, error) {
	if _, old, err := r.legacyCharge(ctx, uid, id); err != nil {
		return meter.Usage{}, err
	} else if old {
		return r.legacy.Refund(ctx, uid, id)
	}
	current, err := r.svc.Record(ctx, uid, id)
	if err != nil || current.Settlement.Quote == nil {
		if err == nil {
			err = ErrInvalid
		}
		return meter.Usage{}, err
	}
	plan := current.Settlement.Quote.Version
	status := current.Settlement.ExecutionStatus
	refund := plan.Legacy || status == "failed" || status == "refunded" || status == "succeeded_storage_failed" && plan.Policy.StorageFailure == "refund"
	// 本站停止等待不证明上游未消费；新版已成功且约定保存失败仍收费时也不能自动退款。
	updated, err := r.svc.Finish(ctx, uid, id, refund)
	if err != nil {
		return meter.Usage{}, err
	}
	u, err := r.Receipt(ctx, uid, id)
	if err == nil && (updated.Settlement.Status == "review" || updated.PendingActions > 0) {
		err = ErrReview
	}
	return u, err
}

// Receipt 按钱包已提交的资金状态投影，不把计算成功或授权外实际用量冒充已扣款。
func (r *runtime) Receipt(ctx context.Context, uid int64, id string) (meter.Usage, error) {
	if u, old, err := r.legacyCharge(ctx, uid, id); err != nil || old {
		return u, err
	}
	stored, err := r.svc.record(ctx, uid, id)
	if err != nil {
		return meter.Usage{}, err
	}
	record := publicRecord(stored)
	b := record.Settlement
	u := meter.Usage{Billing: &b, Status: b.ExecutionStatus, CostSource: "configured_price"}
	if stored.Disposition == "rejected" {
		u.Settled = true
		u.ActualCost = rating.Yuan(0)
		u.Status = "not_billed"
		return u, nil
	}
	if b.Quote != nil {
		q := b.Quote
		if q.EstimateKnown {
			u.EstimatedCost = rating.Yuan(q.EstimatedMicros)
		}
		u.Resolution = q.Specification["resolution"]
		u.PricingMode = "items"
		if q.Version.Legacy {
			u.PricingMode = q.Version.LegacyMode
		}
		for _, item := range q.Version.Items {
			matches := true
			for _, condition := range item.Conditions {
				found := false
				for _, value := range condition.Values {
					found = found || q.Specification[condition.Field] == value
				}
				matches = matches && found
			}
			if !matches {
				continue
			}
			switch item.Metric {
			case rating.InvocationCount, rating.RequestedDuration:
				u.UnitPrice = rating.Yuan(item.RateMicros)
			case rating.InputTokens:
				u.InputPrice = rating.Yuan(item.RateMicros)
			case rating.OutputTokens:
				u.OutputPrice = rating.Yuan(item.RateMicros)
			case rating.LegacyReportedCost:
				u.CostSource = "provider"
			}
		}
		if duration, exists := q.Expected[rating.RequestedDuration]; exists {
			u.DurationMS = &duration
			u.DurationSec = int(duration / 1000)
		}
	}
	if b.Payer != "site" {
		u.Settled, u.ActualCost = true, rating.Yuan(0)
		return u, nil
	}
	identities := record.FundingIDs
	debited, refunded := int64(0), int64(0)
	complete, released := true, true
	seen := map[string]bool{}
	for _, business := range identities {
		if seen[business] {
			continue
		}
		seen[business] = true
		_, charged, returned, state, readErr := r.money.FundsState(ctx, uid, business)
		if readErr != nil {
			return u, fmt.Errorf("读取已提交资金状态: %w", readErr)
		}
		if charged < 0 || returned < 0 || returned > charged || charged > rating.MaxMoney-debited || returned > rating.MaxMoney-refunded {
			return u, ErrReview
		}
		debited, refunded = debited+charged, refunded+returned
		complete = complete && (state == "settled" || state == "partially_refunded" || state == "refunded" || state == "released")
		released = released && state == "released"
	}
	u.Settled = complete
	if complete || debited > 0 {
		u.ActualCost = rating.Yuan(debited - refunded)
	}
	if refunded > 0 {
		u.RefundedCost = rating.Yuan(refunded)
		if debited == refunded && complete {
			u.Status = "refunded"
		}
	}
	if released {
		u.Status = "not_billed"
	} else if !complete && (b.Status == "review" || record.Finished) {
		u.Status = "待核对"
	}
	return u, nil
}

func legacyPlaceholder(value string) bool { return value == "" || strings.HasPrefix(value, "legacy:") }

func runtimeQuote(ctx context.Context, id string, u meter.Usage) (rating.Settlement, error) {
	b := rating.Settlement{OperationID: rating.Operation(ctx), InvocationID: id, Payer: "site", Purpose: "user"}
	if u.Billing != nil {
		b = *u.Billing
		b.Facts = append([]rating.Fact(nil), u.Billing.Facts...)
	}
	if legacyPlaceholder(b.OperationID) {
		b.OperationID = rating.Operation(ctx)
		if b.OperationID == "" {
			b.OperationID = id
		}
	}
	b.InvocationID = id
	if b.Quote != nil {
		q := rating.CloneQuote(*b.Quote)
		b.Quote = &q
		return b, nil
	}
	subject := "legacy:" + id
	var v rating.Version
	var err error
	if u.PricingMode != "" {
		v, err = rating.BuildTemplate(rating.Template{Mode: u.PricingMode, UnitPrice: u.UnitPrice, InputPrice: u.InputPrice, OutputPrice: u.OutputPrice, DurationMetric: rating.RequestedDuration}, subject, "retail", "legacy")
		if err != nil {
			return b, fmt.Errorf("解释旧价目: %w", err)
		}
	} else {
		v = rating.Version{Subject: subject, Scope: "retail", Kind: "legacy", Currency: "CNY", Schema: rating.SchemaVersion, Semantics: rating.SemanticsVersion, Policy: rating.DefaultPolicy(), Items: []rating.Item{{ID: "reported", Metric: rating.LegacyReportedCost, Basis: 1, RateMicros: 1}}}
	}
	v.Legacy, v.LegacyMode, v.Policy.Success, v.Policy.Auxiliary = true, u.PricingMode, "legacy_terminal", "user"
	if v.LegacyMode == "" {
		v.LegacyMode = "provider_passthrough"
	}
	v.ID = "legacy_" + rating.Fingerprint(v)
	expected := map[string]int64{rating.InvocationCount: 1}
	if u.DurationMS != nil && *u.DurationMS >= 0 {
		expected[rating.RequestedDuration] = *u.DurationMS
	} else if u.DurationSec > 0 {
		expected[rating.RequestedDuration] = int64(u.DurationSec) * 1000
	}
	spec := rating.Specification{}
	if u.Resolution != "" {
		spec["resolution"] = u.Resolution
	}
	q := rating.Quote{Subject: subject, Version: v, Specification: spec, Expected: expected}
	if u.EstimatedCost != "" {
		amount, parseErr := rating.LegacyMicros(u.EstimatedCost)
		if parseErr != nil {
			return b, parseErr
		}
		q.EstimateKnown, q.EstimatedMicros, q.ReservedMicros, q.AuthorizedMicros = true, amount, amount, amount
	} else if result, evaluateErr := rating.Evaluate(rating.Evaluation{Version: v, Specification: spec, Quantities: expected, Reserve: true}); evaluateErr == nil && (result.Status == "ready" || rating.IsFree(v)) {
		q, err = rating.MakeQuote(v, spec, expected, result.TotalMicros)
		if err != nil {
			return b, err
		}
	}
	b.Quote = &q
	return b, nil
}

func runtimeFacts(current RecordDTO, u meter.Usage) (rating.Settlement, error) {
	b := rating.Settlement{OperationID: current.Settlement.OperationID, InvocationID: current.ID, Payer: current.Settlement.Payer, Purpose: current.Settlement.Purpose}
	if u.Billing != nil {
		b = *u.Billing
		b.Facts = append([]rating.Fact(nil), u.Billing.Facts...)
		if !legacyPlaceholder(b.OperationID) && b.OperationID != current.Settlement.OperationID || !legacyPlaceholder(b.InvocationID) && b.InvocationID != current.ID {
			return b, ErrConflict
		}
		if b.Quote != nil && current.Settlement.Quote != nil && b.Quote.Version.ID != current.Settlement.Quote.Version.ID {
			return b, ErrConflict
		}
	}
	b.OperationID, b.InvocationID = current.Settlement.OperationID, current.ID
	if current.Settlement.Quote == nil {
		return b, ErrInvalid
	}
	q := rating.CloneQuote(*current.Settlement.Quote)
	b.Quote, b.ExecutionStatus = &q, u.Status
	if b.Cost != nil && b.Cost.Status == "actual" && (b.Cost.Currency != "CNY" || b.Cost.ActualMicros == nil || *b.Cost.ActualMicros < 0 || *b.Cost.ActualMicros > rating.MaxMoney) {
		cost := *b.Cost
		cost.Status, cost.ActualMicros = "unknown", nil
		b.Cost = &cost
	}
	if legacyPlaceholder(b.AttemptID) {
		b.AttemptID = current.Settlement.AttemptID
		if legacyPlaceholder(b.AttemptID) {
			b.AttemptID = "attempt:" + current.ID
		}
	}
	terminal := u.Status == "succeeded" || u.Status == "succeeded_storage_failed" || u.Status == "failed" || u.Status == "refunded" || u.Status == "expired"
	version := u.ReceiptVersion
	if version <= 0 {
		version = 1
		if terminal {
			version = 2
		}
	}
	receipt := u.ReceiptID
	if receipt == "" {
		receipt = "receipt:" + current.ID + ":" + b.AttemptID
	}
	facts := make([]rating.Fact, 0, len(b.Facts)+4)
	seen := map[string]bool{}
	for _, fact := range b.Facts {
		if fact.Metric == rating.RequestedDuration {
			continue // 请求时长只能从受理快照重建，回执不能替换它。
		}
		if legacyPlaceholder(fact.OperationID) {
			fact.OperationID = b.OperationID
		}
		if legacyPlaceholder(fact.InvocationID) {
			fact.InvocationID = b.InvocationID
		}
		if legacyPlaceholder(fact.AttemptID) {
			fact.AttemptID = b.AttemptID
		}
		if fact.Kind == "" {
			fact.Kind = "cumulative"
		}
		if fact.Kind == "cumulative" && u.ReceiptID == "" {
			// 上游分配TaskID前后可能变化，它不是本站累计流的稳定身份。
			fact.ReceiptID = "receipt:" + current.ID + ":" + fact.AttemptID
		} else if legacyPlaceholder(fact.ReceiptID) || fact.ReceiptID == "final" {
			fact.ReceiptID = receipt
		}
		if fact.Version <= 0 {
			fact.Version = version
		}
		facts = append(facts, fact)
		seen[fact.Metric] = true
	}
	add := func(metric string, quantity int64, source string, final bool, receiptID string, receiptVersion int64) {
		if seen[metric] {
			return
		}
		facts = append(facts, rating.Fact{OperationID: b.OperationID, InvocationID: b.InvocationID, AttemptID: b.AttemptID, Metric: metric, Quantity: quantity, Source: source, ReceiptID: receiptID, Version: receiptVersion, Kind: "cumulative", Final: final})
		seen[metric] = true
	}
	if u.Status == "succeeded" || u.Status == "succeeded_storage_failed" {
		add(rating.InvocationCount, 1, rating.SourceSuccess, true, receipt, version)
	}
	if u.InputTokens != nil {
		add(rating.InputTokens, int64(*u.InputTokens), rating.SourceProvider, terminal, receipt, version)
	}
	if u.OutputTokens != nil {
		add(rating.OutputTokens, int64(*u.OutputTokens), rating.SourceProvider, terminal, receipt, version)
	}
	if quantity, exists := q.Expected[rating.RequestedDuration]; exists {
		add(rating.RequestedDuration, quantity, rating.SourceRequest, true, "request:"+current.ID, 1)
	}
	if u.OutputDurationMS != nil {
		add(rating.OutputDuration, *u.OutputDurationMS, rating.SourceProvider, terminal, receipt, version)
	}
	if u.BilledDurationMS != nil {
		add(rating.ProviderDuration, *u.BilledDurationMS, rating.SourceProvider, terminal, receipt, version)
	}
	for _, item := range q.Version.Items {
		if item.Metric == rating.LegacyReportedCost && q.Version.Legacy && u.Settled && u.ActualCost != "" && terminal {
			amount, err := rating.LegacyMicros(u.ActualCost)
			if err != nil {
				return b, err
			}
			add(rating.LegacyReportedCost, amount, rating.SourceLegacy, true, receipt, version)
		}
	}
	b.Facts = facts
	return b, nil
}
