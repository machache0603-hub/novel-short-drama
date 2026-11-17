package app

import (
	"context"
	"fmt"
	"slices"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/providers/ai"
	"backend/internal/pkg/chat"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
)

// RetailPriceSource 由工作流消费，具体价格版本存储在组装点注入。
type RetailPriceSource interface {
	ResolveRetail(context.Context, string, rating.Version, rating.Specification) (rating.Version, error)
}

func (m *Module) SetRetailPricing(source RetailPriceSource) { m.svc.retailPricing = source }

func routeRetailSubject(kind, model string) string { return "route-" + kind + ":" + model }

// freezeRetailAdmission 只在受理时查当前价格。已发布的组价覆盖各候选的零售价；
// 没有统一组价时逐候选保留兼容价格，不凭空选最低/最高/平均价。
func (s *service) freezeRetailAdmission(ctx context.Context, a *routeAdmission) error {
	if a == nil {
		return nil
	}
	subject := routeRetailSubject(a.group.Kind, a.group.Model)
	if snapshots := chat.PriceSnapshots(ctx); len(snapshots) > 0 {
		targets := a.targets[:0]
		for _, target := range a.targets {
			if v, ok := snapshots[target.ID]; ok && v.Subject == subject {
				target.Price = priceWithPlan(target.Price, v)
				targets = append(targets, target)
			}
		}
		a.targets = targets
		if len(targets) == 0 {
			return fmt.Errorf("本次发送已冻结的原渠道不可用，请结束本轮后重新发送")
		}
		return validateAcceptedPlan(a)
	}
	if snapshot, ok := rating.Snapshot(ctx); ok && snapshot.Subject == subject && !snapshot.Legacy {
		for i := range a.targets {
			a.targets[i].Price = priceWithPlan(a.targets[i].Price, snapshot)
		}
		return validateAcceptedPlan(a)
	}
	for i := range a.targets {
		p := &a.targets[i]
		fallback := rating.Version{Subject: subject, Scope: "retail", Kind: a.group.Kind}
		if p.Price != nil {
			if v, err := p.Price.Compile(subject, a.group.Kind); err == nil {
				fallback = v
			}
		}
		v := fallback
		if s.retailPricing != nil {
			resolved, err := s.retailPricing.ResolveRetail(ctx, subject, fallback, nil)
			if err != nil {
				return fmt.Errorf("冻结模型售价 %s: %w", subject, err)
			}
			v = resolved
		}
		if len(v.Items) == 0 {
			continue
		}
		if !v.Legacy {
			for j := range a.targets {
				a.targets[j].Price = priceWithPlan(a.targets[j].Price, v)
			}
			return validateAcceptedPlan(a)
		}
		p.Price = priceWithPlan(p.Price, v)
	}
	if s.retailPricing != nil {
		targets := a.targets[:0]
		for _, target := range a.targets {
			if target.Price != nil && target.Price.Validate(target.Price.Mode) == nil {
				targets = append(targets, target)
			}
		}
		a.targets = targets
		if len(targets) == 0 {
			return fmt.Errorf("该模型尚未配置有效本站售价，请联系管理员发布价格")
		}
	}
	return validateAcceptedPlan(a)
}

func admissionOffering(a *routeAdmission) rating.Offering {
	o := rating.Offering{Subject: routeRetailSubject(a.group.Kind, a.group.Model), Kind: a.group.Kind, Model: a.group.Model, Scope: "retail"}
	for _, target := range a.targets {
		metrics := billingTargetMetrics(o.Kind, o.Model, target)
		if o.Metrics == nil {
			o.Metrics = slices.Clone(metrics)
		} else {
			o.Metrics = metricIntersection(o.Metrics, metrics)
		}
		o.Candidates = append(o.Candidates, rating.Candidate{ID: target.ID, Model: o.Model, Metrics: metrics, Active: true})
		mergeBillingDomains(&o, target)
	}
	return o
}

func validateAcceptedPlan(a *routeAdmission) error {
	if a == nil || len(a.targets) == 0 {
		return nil
	}
	for _, target := range a.targets {
		if target.Price == nil || target.Price.Plan == nil || target.Price.Plan.Legacy {
			continue
		}
		if err := rating.ValidateOffering(*target.Price.Plan, admissionOffering(a)); err != nil {
			return fmt.Errorf("当前渠道与已发布售价的可靠计量不兼容: %w", err)
		}
		break
	}
	return nil
}

func (s *service) validateRoutePricing(ctx context.Context, g modelRoute) error {
	if s.retailPricing == nil {
		return nil
	}
	subject := routeRetailSubject(g.Kind, g.Model)
	v, err := s.retailPricing.ResolveRetail(ctx, subject, rating.Version{Subject: subject, Scope: "retail", Kind: g.Kind}, nil)
	if err != nil {
		return err
	}
	if len(v.Items) == 0 || v.Legacy {
		return nil
	}
	a := &routeAdmission{group: g}
	for _, member := range g.Members {
		if member.Blocked {
			continue
		}
		if target, ok := s.routeTarget(g, member.Provider); ok {
			target.Price = priceWithPlan(target.Price, v)
			a.targets = append(a.targets, target)
		}
	}
	if !g.Enabled && len(a.targets) == 0 {
		return nil
	}
	if len(a.targets) == 0 {
		return fmt.Errorf("已发布价格的模型分组必须保留可提供计量的有效候选")
	}
	return validateAcceptedPlan(a)
}

func priceWithPlan(p *modelPrice, plan rating.Version) *modelPrice {
	plan = rating.CloneVersion(plan)
	copy := modelPrice{}
	if p != nil {
		copy = *p
	}
	copy.Plan = &plan
	return &copy
}

type billingQuoteKey struct{}
type billingAttemptKey struct{}
type billingPurposeKey struct{}

func withBillingQuote(ctx context.Context, u meter.Usage) context.Context {
	if u.Billing == nil {
		return ctx
	}
	if rating.Operation(ctx) == "" && u.Billing.OperationID != "" {
		ctx = rating.WithOperation(ctx, u.Billing.OperationID)
	}
	return context.WithValue(ctx, billingQuoteKey{}, u.Billing)
}

func billingPurpose(ctx context.Context) string {
	purpose, _ := ctx.Value(billingPurposeKey{}).(string)
	if purpose == "" {
		return "user"
	}
	return purpose
}

// quoteUsage 的金额唯一来源为共享内核；预留、预计、授权分别保存。
func quoteUsage(ctx context.Context, id string, price *modelPrice, spec rating.Specification, input, output int, durationMS int64) (meter.Usage, error) {
	if price == nil {
		return meter.Usage{}, fmt.Errorf("请管理员配置模型的本站售价")
	}
	q, err := price.Quote(input, output, durationMS, spec)
	if err != nil {
		return meter.Usage{}, err
	}
	q.OperationID = rating.Operation(ctx)
	if q.OperationID == "" {
		q.OperationID = id
	}
	q.InvocationID, q.ID = id, "quote:"+id
	payer := "site"
	if q.Version.Scope == "personal_reference" {
		payer = "user_owned"
	}
	if billingPurpose(ctx) != "user" && !q.Version.Legacy && q.Version.Policy.Auxiliary == "platform" {
		payer = "platform"
	}
	settlement := &rating.Settlement{OperationID: q.OperationID, InvocationID: id, Purpose: billingPurpose(ctx), Payer: payer, Quote: &q, Status: "reserved"}
	u := meter.Usage{Status: "pending", Billing: settlement}
	if q.EstimateKnown {
		u.EstimatedCost = rating.Yuan(q.ReservedMicros)
	}
	u.PricingMode, u.UnitPrice, u.InputPrice, u.OutputPrice = price.Mode, price.UnitPrice, price.InputPrice, price.OutputPrice
	u.CostSource = "configured_price"
	if value, ok := price.ResolutionPrices[spec["resolution"]]; ok {
		u.UnitPrice = value
	}
	if q.Version.Legacy && q.Version.LegacyMode == "per_request" && q.EstimateKnown {
		u.EstimatedCost = u.UnitPrice
	}
	u.Resolution = spec["resolution"]
	if durationMS > 0 {
		u.DurationMS = &durationMS
		u.DurationSec = int(durationMS / 1000)
	}
	return u, nil
}

func bindQuoteIdentity(ctx context.Context, id string, u *meter.Usage) {
	if u == nil || u.Billing == nil || u.Billing.Quote == nil {
		return
	}
	b := u.Billing
	b.InvocationID = id
	if b.OperationID == "" {
		b.OperationID = rating.Operation(ctx)
		if b.OperationID == "" {
			b.OperationID = id
		}
	}
	b.Quote.ID, b.Quote.InvocationID, b.Quote.OperationID = "quote:"+id, id, b.OperationID
	b.Quote.Fingerprint = rating.Fingerprint(*b.Quote)
}

func videoSpecification(params videoParams) rating.Specification {
	spec := rating.Specification{"resolution": params.Resolution, "mode": params.Mode}
	if params.GenerateAudio != nil {
		spec["audio"] = fmt.Sprint(*params.GenerateAudio)
	}
	return spec
}

func (s *service) freezePoolPrice(ctx context.Context, model, value string) (*rating.Version, error) {
	subject := "browser:pool:" + model
	fallback := rating.Version{Subject: subject, Scope: "retail", Kind: "browser_pool"}
	if validPoolPrice(value) {
		v, err := (modelPrice{Mode: "per_request", UnitPrice: value}).Compile(subject, "browser_pool")
		if err != nil {
			return nil, err
		}
		fallback = v
	}
	if s.retailPricing != nil {
		v, err := s.retailPricing.ResolveRetail(ctx, subject, fallback, nil)
		if err != nil {
			return nil, err
		}
		fallback = v
	}
	if len(fallback.Items) == 0 {
		return nil, fmt.Errorf("网站账号池该型号未配置本站售价")
	}
	return &fallback, nil
}

// billingUsage 给适配器事实补上服务器确定的调用身份，不接受浏览器提供的计量。
func billingUsage(ctx context.Context, u meter.Usage) meter.Usage {
	if u.Billing == nil {
		if reservation, ok := ctx.Value(textBillingKey{}).(*textBillingReservation); ok && reservation.quote.Billing != nil {
			copy := *reservation.quote.Billing
			u.Billing = &copy
		}
	}
	if u.Billing == nil {
		if previous, ok := ctx.Value(billingQuoteKey{}).(*rating.Settlement); ok && previous != nil {
			copy := *previous
			u.Billing = &copy
		}
	}
	if u.Billing != nil {
		copy := *u.Billing
		u.Billing = &copy
		if attempt, ok := ctx.Value(billingAttemptKey{}).(string); ok {
			u.Billing.AttemptID = attempt
		}
	}
	return u
}

func textExecutionFor(target routeTarget) ai.ExecutionSettings {
	settings := ai.ExecutionSettings{}
	if target.Price != nil {
		settings = ai.ExecutionSettings{MaxOutputTokens: target.Price.MaxOutputTokens, OutputTokenParameter: target.Price.OutputTokenParameter, SupportsTools: target.Price.SupportsTools}
	}
	return settings.Merge(target.TextExecutionSettings)
}

func (s *service) attachPoolPrices(ctx context.Context, state domain.BrowserVideoState, out *domain.BrowserPoolDTO) {
	out.PriceDescriptions = map[string]rating.Description{}
	if state.Pool == nil {
		return
	}
	for _, model := range []string{"seedance-2.0", "seedance-2.0-fast"} {
		v, err := s.freezePoolPrice(ctx, model, state.Pool.Prices[model])
		if err != nil {
			out.PriceDescriptions[model] = rating.Description{Status: "unpriced", Label: "未定价"}
			continue
		}
		out.PriceDescriptions[model] = rating.Describe(*v)
		out.PricedModels = append(out.PricedModels, model)
	}
}

func (s *service) retailDescription(ctx context.Context, subject, kind string, fallback []*modelPrice) *rating.Description {
	v := rating.Version{Subject: subject, Kind: kind, Scope: "retail"}
	if len(fallback) > 0 && fallback[0] != nil {
		if compiled, e := fallback[0].Compile(subject, kind); e == nil {
			v = compiled
		}
	}
	if s.retailPricing != nil {
		if published, e := s.retailPricing.ResolveRetail(ctx, subject, v, nil); e == nil {
			v = published
		}
	}
	d := rating.Describe(v)
	if !v.Legacy && (kind == "image" || kind == "video") {
		for _, item := range v.Items {
			if item.Metric == rating.InputTokens || item.Metric == rating.OutputTokens {
				d.Detail = "未知预估以当前可用余额保守预留，上限在受理冻结；缺少实际用量时待核对"
				break
			}
		}
	}
	if v.Legacy && len(fallback) > 1 {
		d.Detail = "兼容旧渠道分别定价；管理员发布统一售价后切换"
		first := ""
		for _, price := range fallback {
			fingerprint := "unpriced"
			if price != nil {
				if value, e := price.Compile(subject, kind); e == nil {
					fingerprint = rating.Fingerprint(value)
				}
			}
			if first == "" {
				first = fingerprint
			} else if first != fingerprint {
				d.Status, d.Label = "priced", "按候选渠道原价收费（未统一）"
				break
			}
		}
	}
	return &d
}
