package app

import (
	"context"
	"fmt"
	"math/big"
	"net/http/httptrace"
	"slices"
	"sync/atomic"
	"time"

	"backend/internal/modules/workflow/providers/ai"
	"backend/internal/pkg/chat"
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
	owner       int64
	id          string
	inputTokens int
	quote       meter.Usage
}

func (p billedText) Name() string { return p.provider.Name() }
func (p billedText) Generate(ctx context.Context, instruction, input string) (string, int, error) {
	return p.generate(ctx, ai.InputTokenBudget(instruction, input, nil), func(c context.Context) (string, int, error) { return p.provider.Generate(c, instruction, input) })
}
func (p billedText) GenerateWithImages(ctx context.Context, instruction, input string, images []imageInput) (string, int, error) {
	v, ok := p.provider.(visionCapable)
	if !ok {
		return "", 0, fmt.Errorf("文本服务商不支持图片输入")
	}
	return p.generate(ctx, ai.InputTokenBudget(instruction, input, images), func(c context.Context) (string, int, error) {
		return v.GenerateWithImages(c, instruction, input, images)
	})
}

func (p billedText) generate(ctx context.Context, inputTokens int, invoke func(context.Context) (string, int, error)) (out string, tokens int, err error) {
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
	target := p.initialTarget(ctx)
	ctx, err = p.s.textTargetContext(ctx, target)
	if err != nil {
		return "", 0, err
	}
	price := target.Price
	quote, err := textPriceQuote(price, inputTokens, ai.MaxOutputTokens(ctx, target.Base))
	if err != nil {
		return "", 0, err
	}
	if ceiling, limited := chat.CostCeiling(ctx); limited && !textCostWithinQuote(quote.EstimatedCost, new(big.Rat).SetFrac(big.NewInt(ceiling), big.NewInt(1000000)).FloatString(6)) {
		return "", 0, fmt.Errorf("reserve agent request: %w", chat.ErrCostLimit)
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
	reservation := &textBillingReservation{owner: user.ID, id: id, inputTokens: inputTokens, quote: quote}
	var receipt *meter.Usage
	var wrote atomic.Bool
	callCtx := httptrace.WithClientTrace(ctx, &httptrace.ClientTrace{WroteRequest: func(httptrace.WroteRequestInfo) { wrote.Store(true) }})
	callCtx = context.WithValue(callCtx, textBillingKey{}, reservation)
	callCtx = meter.WithObserver(callCtx, func(u meter.Usage) error {
		// Keep the accepted quote even when an upstream receipt omits usage. A
		// nonstandard tokenizer/ignored limit must not silently overdraw the wallet.
		u.EstimatedCost = reservation.quote.EstimatedCost
		if u.Settled && !textCostWithinQuote(u.ActualCost, u.EstimatedCost) {
			u.Settled, u.ActualCost, u.Status = false, "", "待核对"
		}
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
		if receipt == nil {
			copy := reservation.quote
			receipt = &copy
		}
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
func (p billedText) initialTarget(ctx context.Context) routeTarget {
	if routed, ok := p.provider.(routedText); ok {
		if a := admissionFrom(ctx, "text"); a != nil && len(a.targets) > 0 {
			return a.targets[0]
		}
		_, targets := p.s.routeCandidates("text", routed.model)
		if len(targets) > 0 {
			return targets[0]
		}
		return routeTarget{}
	}
	target := routeTarget{Price: p.s.directTextPrice(p.provider)}
	if v, ok := p.provider.(interface{ Endpoint() textEndpoint }); ok {
		target.Base, target.TextSettings = v.Endpoint().Base, v.Endpoint().Settings
	}
	return target
}

func (s *service) directTextPrice(provider AIProvider) *modelPrice {
	base := ""
	if p, ok := provider.(interface{ Endpoint() textEndpoint }); ok {
		base = p.Endpoint().Base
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

func (s *service) textTargetContext(ctx context.Context, target routeTarget) (context.Context, error) {
	if target.Price == nil || target.Price.Validate("per_token") != nil {
		return ctx, fmt.Errorf("请管理员配置该文本模型的本站售价及输出上限")
	}
	// 输出上限默认值与可选字段按该型号实际配置的协议决定，报价与实际请求使用同一份设置。
	protocol := ai.ResolveProtocol(textEndpoint{Base: target.Base, Settings: target.TextSettings})
	settings := ai.DefaultOutputTokenSettingsFor(protocol, s.textMaxOutputTokens)
	if target.Price.MaxOutputTokens > 0 {
		settings.MaxTokens = target.Price.MaxOutputTokens
	}
	if target.Price.OutputTokenParameter != "" {
		settings.Parameter = target.Price.OutputTokenParameter
	}
	if !slices.Contains(ai.OutputTokenParametersFor(protocol), settings.Parameter) {
		return ctx, fmt.Errorf("该文本协议不支持所配置的输出上限参数")
	}
	return ai.WithOutputTokenSettings(ctx, settings), nil
}

func (s *service) reserveTextTarget(ctx context.Context, target routeTarget) (context.Context, error) {
	reservation, billed := ctx.Value(textBillingKey{}).(*textBillingReservation)
	if !billed {
		return ctx, nil
	}
	configured, err := s.textTargetContext(ctx, target)
	if err != nil {
		return ctx, routeNotSubmitted(ctx, err)
	}
	quote, err := textPriceQuote(target.Price, reservation.inputTokens, ai.MaxOutputTokens(configured, target.Base))
	if err == nil {
		if ceiling, limited := chat.CostCeiling(ctx); limited && !textCostWithinQuote(quote.EstimatedCost, new(big.Rat).SetFrac(big.NewInt(ceiling), big.NewInt(1000000)).FloatString(6)) {
			err = fmt.Errorf("reserve agent candidate: %w", chat.ErrCostLimit)
		}
	}
	if err == nil {
		err = s.reserveImageBilling(ctx, reservation.owner, reservation.id, quote)
	}
	if err != nil {
		return ctx, routeNotSubmitted(ctx, err)
	}
	reservation.quote = quote
	return configured, nil
}

// A site quote is separate from measured usage. Round upwards to one micro-yuan
// once, so a positive price never becomes a zero reservation through rounding.
func textPriceQuote(price *modelPrice, input, output int) (meter.Usage, error) {
	if price == nil || price.Mode != "per_token" || price.Validate("per_token") != nil || input < 0 || output <= 0 {
		return meter.Usage{}, fmt.Errorf("请管理员配置该文本模型的本站售价")
	}
	quote := price.Receipt(meter.Usage{Status: "pending"})
	sum := new(big.Rat)
	for _, part := range []struct {
		rate   string
		tokens int
	}{{price.InputPrice, input}, {price.OutputPrice, output}} {
		rate, _ := new(big.Rat).SetString(part.rate)
		sum.Add(sum, rate.Mul(rate, new(big.Rat).SetInt64(int64(part.tokens))))
	}
	micros, rest := new(big.Int), new(big.Int)
	micros.QuoRem(sum.Num(), sum.Denom(), rest)
	if rest.Sign() > 0 {
		micros.Add(micros, big.NewInt(1))
	}
	quote.EstimatedCost = new(big.Rat).SetFrac(micros, big.NewInt(1000000)).FloatString(6)
	return quote, nil
}

func textCostWithinQuote(actual, ceiling string) bool {
	a, aok := new(big.Rat).SetString(actual)
	b, bok := new(big.Rat).SetString(ceiling)
	return aok && bok && a.Sign() >= 0 && a.Cmp(b) <= 0
}
