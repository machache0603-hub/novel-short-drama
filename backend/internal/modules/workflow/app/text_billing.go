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
	"backend/internal/pkg/rating"
)

// Billing is attached to the provider boundary, so every text caller (including
// helper/classification requests) must reserve before it can use a platform key.
type billedText struct {
	s        *service
	provider AIProvider
	ref      string
}
type textBillingKey struct{}
type textBillingReservation struct {
	owner        int64
	id           string
	inputTokens  int
	outputTokens int
	quote        meter.Usage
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

// quote 按首个目标的本站售价与输出上限报价（与实际预留同一实现）；只计算，不预留、不写钱包。
// 返回带输出上限设置的 ctx，调用方必须用它发起请求，保证报价与请求一致。
func (p billedText) quote(ctx context.Context, id string, inputTokens int) (context.Context, *modelPrice, meter.Usage, error) {
	target := p.initialTarget(ctx)
	if _, routed := p.provider.(routedText); !routed && p.ref != "" && p.s.retailPricing != nil {
		fallback := rating.Version{Subject: p.ref, Scope: "retail", Kind: "text"}
		if target.Price != nil {
			if value, e := target.Price.Compile(p.ref, "text"); e == nil {
				fallback = value
			}
		}
		value, e := p.s.retailPricing.ResolveRetail(ctx, p.ref, fallback, nil)
		if e != nil {
			return ctx, nil, meter.Usage{}, e
		}
		if len(value.Items) > 0 {
			target.Price = priceWithPlan(target.Price, value)
		}
	}
	ctx, err := p.s.textTargetContext(ctx, target)
	if err != nil {
		return ctx, nil, meter.Usage{}, err
	}
	price := target.Price
	quote, err := quoteUsage(ctx, id, price, nil, inputTokens, ai.MaxOutputTokens(ctx, target.Base), 0)
	if err != nil {
		return ctx, nil, meter.Usage{}, err
	}
	if err = p.s.authorizeLegacyQuote(ctx, &quote, admissionFrom(ctx, "text"), inputTokens, ai.MaxOutputTokens(ctx, target.Base), 0); err != nil {
		return ctx, nil, meter.Usage{}, err
	}
	return ctx, price, quote, nil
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
	ctx, price, quote, err := p.quote(ctx, id, inputTokens)
	if err != nil {
		return "", 0, err
	}
	if ceiling, limited := chat.CostCeiling(ctx); limited && !zeroTextPrice(quote.EstimatedCost) && !textCostWithinQuote(quote.EstimatedCost, new(big.Rat).SetFrac(big.NewInt(ceiling), big.NewInt(1000000)).FloatString(6)) {
		return "", 0, fmt.Errorf("reserve agent request: %w", chat.ErrCostLimit)
	}
	if quote.Billing != nil && quote.Billing.Payer == "platform" {
		parent := withBillingQuote(ctx, quote)
		call := meter.WithObserver(parent, func(u meter.Usage) error {
			u = price.Receipt(billingUsage(parent, u))
			u.ActualCost, u.EstimatedCost, u.Settled = "0", "", true
			if u.Billing != nil {
				u.Billing.Status, u.Billing.Eligibility = "exempt", "platform"
			}
			return meter.Observe(ctx, u)
		})
		return invoke(call)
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
	reservation := &textBillingReservation{owner: user.ID, id: id, inputTokens: inputTokens, outputTokens: ai.MaxOutputTokens(ctx, ""), quote: quote} // ctx 已带报价时的输出上限设置
	var receipt *meter.Usage
	var wrote atomic.Bool
	callCtx := httptrace.WithClientTrace(withBillingQuote(ctx, quote), &httptrace.ClientTrace{WroteRequest: func(httptrace.WroteRequestInfo) { wrote.Store(true) }})
	callCtx = context.WithValue(callCtx, textBillingKey{}, reservation)
	callCtx = meter.WithObserver(callCtx, func(u meter.Usage) error {
		// Keep the accepted quote even when an upstream receipt omits usage. A
		// nonstandard tokenizer/ignored limit must not silently overdraw the wallet.
		u.EstimatedCost = reservation.quote.EstimatedCost
		_, unified := p.s.billing.(interface {
			Receipt(context.Context, int64, string) (meter.Usage, error)
		})
		if !unified && u.Settled && !textCostWithinQuote(u.ActualCost, u.EstimatedCost) {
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
		callCtx = meter.WithObserver(callCtx, func(u meter.Usage) error { return meter.Observe(parent, price.Receipt(billingUsage(parent, u))) })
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
		target.Base, target.TextSettings, target.TextExecutionSettings = v.Endpoint().Base, v.Endpoint().Settings, v.Endpoint().ExecutionSettings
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
	if target.Price == nil || target.Price.Validate(target.Price.Mode) != nil {
		return ctx, fmt.Errorf("请管理员配置该文本模型的本站售价及输出上限")
	}
	// 输出上限默认值与可选字段按该型号实际配置的协议决定，报价与实际请求使用同一份设置。
	protocol := ai.ResolveProtocol(textEndpoint{Base: target.Base, Settings: target.TextSettings})
	settings := ai.DefaultOutputTokenSettingsFor(protocol, s.textMaxOutputTokens)
	execution := textExecutionFor(target)
	if execution.MaxOutputTokens > 0 {
		settings.MaxTokens = execution.MaxOutputTokens
	}
	if execution.OutputTokenParameter != "" {
		settings.Parameter = execution.OutputTokenParameter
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
	if reservation.quote.Billing != nil && reservation.quote.Billing.Quote != nil && !reservation.quote.Billing.Quote.Version.Legacy {
		settings := ai.DefaultOutputTokenSettingsFor(ai.ResolveProtocol(textEndpoint{Base: target.Base, Settings: target.TextSettings}), reservation.outputTokens)
		settings.MaxTokens = reservation.outputTokens
		if parameter := textExecutionFor(target).OutputTokenParameter; parameter != "" {
			settings.Parameter = parameter
		}
		return ai.WithOutputTokenSettings(withBillingQuote(configured, reservation.quote), settings), nil
	}
	quote, err := quoteUsage(configured, reservation.id, target.Price, nil, reservation.inputTokens, ai.MaxOutputTokens(configured, target.Base), 0)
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
	return withBillingQuote(configured, quote), nil
}

// A site quote is separate from measured usage. Round upwards to one micro-yuan
// once, so a positive price never becomes a zero reservation through rounding.
func textPriceQuote(price *modelPrice, input, output int) (meter.Usage, error) {
	if price == nil || price.Validate(price.Mode) != nil || input < 0 || output <= 0 {
		return meter.Usage{}, fmt.Errorf("请管理员配置该文本模型的本站售价")
	}
	return quoteUsage(context.Background(), "", price, rating.Specification{}, input, output, 0)
}

func textCostWithinQuote(actual, ceiling string) bool {
	a, aok := new(big.Rat).SetString(actual)
	b, bok := new(big.Rat).SetString(ceiling)
	return aok && bok && a.Sign() >= 0 && a.Cmp(b) <= 0
}
