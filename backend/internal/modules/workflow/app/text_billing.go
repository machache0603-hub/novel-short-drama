package app

import (
	"context"
	"fmt"
	"math/big"
	"net/http/httptrace"
	"sync/atomic"
	"time"

	"backend/internal/pkg/meter"
)

// Billing is attached to the provider boundary, so every text caller (including
// helper/classification requests) must reserve before it can use a platform key.
type billedText struct {
	s        *service
	provider AIProvider
}
type textBillingKey struct{}
type textBillingReservation struct {
	owner int64
	id    string
}

func (p billedText) Name() string { return p.provider.Name() }
func (p billedText) Generate(ctx context.Context, instruction, input string) (string, int, error) {
	return p.generate(ctx, func(c context.Context) (string, int, error) { return p.provider.Generate(c, instruction, input) })
}
func (p billedText) GenerateWithImages(ctx context.Context, instruction, input string, images []imageInput) (string, int, error) {
	v, ok := p.provider.(visionCapable)
	if !ok {
		return "", 0, fmt.Errorf("文本服务商不支持图片输入")
	}
	return p.generate(ctx, func(c context.Context) (string, int, error) {
		return v.GenerateWithImages(c, instruction, input, images)
	})
}

func (p billedText) generate(ctx context.Context, invoke func(context.Context) (string, int, error)) (out string, tokens int, err error) {
	user, err := workflowUser(ctx)
	if err != nil {
		return "", 0, err
	}
	id, label := "text_"+randHex(16), "文本生成 · "+p.Name()
	trace := usageFrom(ctx)
	if trace != nil {
		trace.mu.Lock()
		id, label = "text_"+trace.r.ID, trace.r.Title
		trace.mu.Unlock()
	}
	// Token totals are unknown before execution. The wallet's unknown-price
	// reservation occupies available funds and disallows a second unpriced call.
	price := p.initialPrice(ctx)
	quote := meter.Usage{Status: "pending"}
	if price != nil && price.Validate(price.Mode) == nil {
		quote = price.Receipt(quote)
		if price.Mode == "per_token" && zeroTextPrice(price.InputPrice) && zeroTextPrice(price.OutputPrice) {
			quote.EstimatedCost = "0"
		}
	}
	billing, ok := p.s.billing.(interface {
		BeginText(context.Context, int64, string, string, meter.Usage) error
	})
	if !ok {
		return "", 0, fmt.Errorf("文本计费预留服务尚未配置")
	}
	if err = billing.BeginText(ctx, user.ID, id, label, quote); err != nil {
		return "", 0, err
	}
	if trace != nil {
		trace.mu.Lock()
		trace.r.WalletTracked = true
		_ = trace.persistLocked()
		trace.mu.Unlock()
	}
	var receipt *meter.Usage
	var wrote atomic.Bool
	callCtx := httptrace.WithClientTrace(ctx, &httptrace.ClientTrace{WroteRequest: func(httptrace.WroteRequestInfo) { wrote.Store(true) }})
	callCtx = context.WithValue(callCtx, textBillingKey{}, textBillingReservation{user.ID, id})
	callCtx = meter.WithObserver(callCtx, func(u meter.Usage) error {
		copy := u
		receipt = &copy
		observeCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer cancel()
		var observeErr error
		for attempt := 0; attempt < 3; attempt++ {
			observeErr = p.s.billing.Observe(observeCtx, user.ID, id, u)
			if observeErr == nil || observeCtx.Err() != nil {
				break
			}
		}
		if observeErr != nil {
			receipt.Settled = false
			receipt.ActualCost = ""
			receipt.Status = "待核对"
			return observeErr
		}
		return meter.Observe(ctx, u)
	})
	defer func() {
		// Refund only when no request was written or a definitive no-charge receipt
		// exists. Timeout/cancellation after sending is not proof of non-consumption.
		refund := err != nil && (!wrote.Load() || receipt != nil && receipt.Settled && zeroTextPrice(receipt.ActualCost))
		final := p.s.finishGenerationBilling(ctx, user.ID, id, receipt, refund)
		if final != nil {
			_ = meter.Observe(ctx, *final)
			trace.receipt(*final)
		}
	}()
	if _, routed := p.provider.(routedText); !routed {
		if price == nil || price.Validate(price.Mode) != nil {
			return "", 0, fmt.Errorf("请管理员配置该文本模型的本站售价")
		}
		parent := callCtx
		callCtx = meter.WithObserver(callCtx, func(u meter.Usage) error { return meter.Observe(parent, price.Receipt(u)) })
	}
	return invoke(callCtx)
}

func zeroTextPrice(value string) bool {
	n, ok := new(big.Rat).SetString(value)
	return ok && n.Sign() == 0
}
func (p billedText) initialPrice(ctx context.Context) *modelPrice {
	if routed, ok := p.provider.(routedText); ok {
		if a := admissionFrom(ctx, "text"); a != nil && len(a.targets) > 0 {
			return a.targets[0].Price
		}
		_, targets := p.s.routeCandidates("text", routed.model)
		if len(targets) > 0 {
			return targets[0].Price
		}
		return nil
	}
	return p.s.directTextPrice(p.provider)
}

func (s *service) directTextPrice(provider AIProvider) *modelPrice {
	base := ""
	switch p := provider.(type) {
	case *openAIProvider:
		base = p.BaseURL()
	case *anthropicProvider:
		base = p.BaseURL()
	}
	if base == "" || s.textProviders == nil {
		return nil
	}
	s.textProviders.mu.Lock()
	defer s.textProviders.mu.Unlock()
	for _, p := range s.textProviders.managed {
		if p.Enabled && p.Base == base {
			if price := priceForModel(p.Prices, provider.Name()); price != nil {
				return price
			}
		}
	}
	return nil
}

func (s *service) reserveTextTarget(ctx context.Context, target routeTarget) error {
	reservation, billed := ctx.Value(textBillingKey{}).(textBillingReservation)
	if !billed {
		return nil
	}
	if target.Price == nil || target.Price.Validate(target.Price.Mode) != nil {
		return routeNotSubmitted(ctx, fmt.Errorf("请管理员配置该文本模型的本站售价"))
	}
	// A fixed per-request quote can narrow the unknown hold; every failover must
	// reserve its own tariff before the next provider is contacted.
	quote := target.Price.Receipt(meter.Usage{Status: "pending"})
	if target.Price.Mode == "per_token" && zeroTextPrice(target.Price.InputPrice) && zeroTextPrice(target.Price.OutputPrice) {
		quote.EstimatedCost = "0"
	}
	return s.reserveImageBilling(ctx, reservation.owner, reservation.id, quote)
}
