package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/providers/ai"
	"backend/internal/pkg/chat"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"context"
	"math/big"
	"strings"
)

// AgentModels 复用用户可见目录，能力取实际候选协议及管理员覆盖的交集。
func (m *Module) AgentModels(ctx context.Context) ([]chat.ModelInfo, error) {
	models, err := m.svc.Models(ctx)
	if err != nil {
		return nil, err
	}
	out := []chat.ModelInfo{}
	for _, model := range models {
		info := chat.ModelInfo{Ref: model.Ref, Name: model.Name, Source: model.Source, Capabilities: chat.Capabilities{Tools: true, Vision: true}}
		info.PriceDescription = model.PriceDescription
		if strings.HasPrefix(model.Ref, "route-text:") {
			// 路由组能力与后台分组页同一实现：参与路由的候选（含配置校验与管理员工具开关）取交集；
			// 没有可用候选或配置都无效时不默认支持工具和图片。
			info.Capabilities = chat.Capabilities{}
			if g, ok := m.svc.routes.Find("text", model.Model); ok {
				rc := m.svc.textRouteCapabilities(g)
				info.Capabilities = chat.Capabilities{Tools: rc.Tools, Vision: rc.Vision}
			}
		} else if p := m.svc.rawProviderFor(ctx, model.Ref); p != nil {
			if c, e := ai.ChatFromProvider(p, nil); e == nil {
				info.Capabilities = c.Capabilities()
			}
		}
		if model.Price != nil {
			if model.Price.Input != nil {
				info.InputPrice = model.Price.Input.Min
				if model.Price.Input.Max != model.Price.Input.Min {
					info.InputPrice += "～" + model.Price.Input.Max
				}
			}
			if model.Price.Output != nil {
				info.OutputPrice = model.Price.Output.Min
				if model.Price.Output.Max != model.Price.Output.Min {
					info.OutputPrice += "～" + model.Price.Output.Max
				}
			}
		}
		out = append(out, info)
	}
	return out, nil
}

// AgentStream 每次仅执行冻结受理路由的一次模型调用。工具调用在模块外循环。
func (m *Module) AgentStream(ctx context.Context, ref string, req chat.Request, ceiling int64, emit func(chat.Event)) (result chat.Result, err error) {
	s := m.svc
	visible, err := s.Models(ctx)
	if err != nil {
		return result, err
	}
	found := false
	for _, v := range visible {
		if v.Ref == ref {
			found = true
		}
	}
	if !found {
		return result, ErrModelNotFound
	}
	admission, err := s.admitRouteRef(ctx, "text", ref)
	if err != nil {
		return result, err
	}
	if admission != nil {
		defer admission.release()
		ctx = withAdmission(ctx, admission)
		result.PriceSnapshots = map[string]rating.Version{}
		for _, target := range admission.targets {
			if target.Price != nil && target.Price.Plan != nil {
				result.PriceSnapshots[target.ID] = *target.Price.Plan
			}
		}
		if len(admission.targets) > 0 && admission.targets[0].Price != nil && admission.targets[0].Price.Plan != nil {
			snapshot := *admission.targets[0].Price.Plan
			result.PriceSnapshot = &snapshot
			ctx = rating.WithSnapshot(ctx, snapshot)
		}
	}
	trace, err := s.beginUsage(ctx, "agent", "智能助手", ref, "", "", "")
	if err != nil {
		return result, err
	}
	ctx = withUsage(ctx, trace)
	if trace != nil {
		if link, ok := chat.TraceFrom(ctx); ok && link.ThreadID != "" {
			trace.mu.Lock()
			trace.r.Agent = &domain.AgentUsage{ThreadID: link.ThreadID, MessageID: link.MessageID, Round: link.Round}
			trace.mu.Unlock()
		}
		result.UsageID = trace.r.ID
	}
	trace.running()
	defer func() { trace.finish(usageOutcome(err), nil, nil, !strings.HasPrefix(ref, "user:")) }()
	ctx = chat.WithCostCeiling(ctx, ceiling)
	ctx = meter.WithObserver(ctx, func(u meter.Usage) error {
		result.Billing = u.Billing
		// 以最后一次回执为准：已结算取实际费用；未结算（待核对）取本笔预留报价并标记 Pending，
		// 由对话分别累计为“已结算”和“待核对”，前端不把预留显示成已扣费用。
		value := u.ActualCost
		result.Pending = !u.Settled
		if !u.Settled {
			value = u.EstimatedCost
		}
		if v, ok := new(big.Rat).SetString(value); ok {
			v.Mul(v, big.NewRat(1000000, 1))
			result.CostMicros = new(big.Int).Quo(v.Num(), v.Denom()).Int64()
		}
		trace.receipt(u)
		return nil
	})
	provider := s.rawProviderFor(ctx, ref)
	invoke := func(c context.Context, p AIProvider, tools *bool) (string, int, error) {
		model, e := ai.ChatFromProvider(p, tools)
		if e != nil {
			return "", 0, e
		}
		req.MaxOutput = ai.MaxOutputTokens(c, "")
		out, e := model.Stream(c, req, func(ev chat.Event) {
			if ev.Type == "text_delta" {
				emit(ev)
			}
		})
		result.Message, result.Usage = out.Message, out.Usage
		tokens := 0
		a, b := out.Usage.Counts()
		if a != nil && b != nil {
			tokens = *a + *b
		}
		return out.Message.Content, tokens, e
	}
	call := func(c context.Context) (string, int, error) {
		if route, ok := provider.(routedText); ok {
			var text string
			var tokens int
			e := s.executeRoute(c, "text", route.model, func(attempt context.Context, t routeTarget) error {
				var e error
				attempt, e = s.reserveTextTarget(attempt, t)
				if e != nil {
					return e
				}
				var tools *bool
				tools = textExecutionFor(t).SupportsTools
				text, tokens, e = invoke(attempt, textProvider(t, route.model), tools)
				return e
			})
			return text, tokens, e
		}
		return invoke(c, provider, nil)
	}
	if strings.HasPrefix(ref, "user:") {
		_, _, err = call(s.personalTextContext(ai.WithMaxOutputTokens(ctx, s.textMaxOutputTokens), ref, provider))
		result.CostMicros, result.Pending = 0, false
		return result, err
	}
	// 三种协议报价取最大的实际请求体（含工具定义与续轮状态），另加 framing；不使用 Token 猜测结算。
	req.MaxOutput = 65536
	budget := ai.WireBudget(ctx, req, provider.Name()) + 1024
	_, _, err = (billedText{s: s, provider: provider, ref: ref}).generate(ctx, budget, call)
	return result, err
}

// AgentCanvas 核对画布归属并返回名称，供助手对话标注所属画布。
func (m *Module) AgentCanvas(ctx context.Context, id string) (string, error) {
	if id == "" {
		return "", nil
	}
	detail, err := m.svc.Get(ctx, id)
	return detail.Workflow.Name, err
}

// AgentCanvasNames 返回当前用户全部画布的名称（只读列表摘要，不加载画布内容）。
func (m *Module) AgentCanvasNames(ctx context.Context) (map[string]string, error) {
	items, err := m.svc.List(ctx)
	if err != nil {
		return nil, err
	}
	names := make(map[string]string, len(items))
	for _, item := range items {
		names[item.ID] = item.Name
	}
	return names, nil
}

// AgentTools 只写白名单工具名称和结果状态，不保存正文或工具返回数据。
func (m *Module) AgentTools(ctx context.Context, model string, names []string, status string) error {
	trace, err := m.svc.beginUsage(ctx, "agent", "智能助手 · 工具", model, "", "", "")
	if err != nil {
		return err
	}
	for _, name := range names {
		trace.event("info", name)
	}
	trace.finish(status, nil, nil, false)
	return nil
}

// 保持模型能力覆盖随原有价格 JSON 持久化，无需独立表。
