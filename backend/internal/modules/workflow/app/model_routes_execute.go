package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	"backend/internal/modules/workflow/internal/task/video/xuetianai_com"
	"backend/internal/modules/workflow/providers/ai"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/providerfail"
	"backend/internal/pkg/rating"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

type routeTarget struct {
	ImageReferenceLimits                                 *contract.EffectiveImageReferenceLimits
	ID, Name, Base, Key, PublicBase, Protocol, UnitPrice string
	Price                                                *modelPrice
	Catalog                                              *contract.CatalogVideoModel
	// TextSettings 是文本型号生效的系列/协议/网关与能力配置（服务商默认 + 型号覆盖）。
	TextSettings          textSettings
	TextExecutionSettings ai.ExecutionSettings
}

// textProvider 按路由目标的配置构造文本执行器；配置无效时调用即失败，不退回其他协议。
func textProvider(t routeTarget, model string) AIProvider {
	return newTextEndpointProvider(textEndpoint{Base: t.Base, Key: t.Key, Model: model, Settings: t.TextSettings, ExecutionSettings: t.TextExecutionSettings})
}

func (s *service) routeTarget(g modelRoute, id string) (routeTarget, bool) {
	if g.Kind == "text" {
		if s.textProviders == nil {
			return routeTarget{}, false
		}
		s.textProviders.mu.Lock()
		defer s.textProviders.mu.Unlock()
		for _, p := range s.textProviders.managed {
			if p.ID != id || !p.Enabled || p.Key == "" || !slices.Contains(p.Models, g.Model) {
				continue
			}
			return routeTarget{ID: p.ID, Name: p.Name, Base: p.Base, Key: p.Key, Price: priceForModel(p.Prices, g.Model), TextSettings: p.EffectiveSettings(g.Model), TextExecutionSettings: p.EffectiveExecutionSettings(g.Model)}, true
		}
		return routeTarget{}, false
	}
	if g.Kind == "image" {
		s.imageModels.mu.Lock()
		defer s.imageModels.mu.Unlock()
		for _, p := range s.imageModels.managed {
			if p.ID == id && p.Enabled && p.Key != "" && slices.Contains(p.Models, g.Model) && providerImageLimits(p, g.Model) != nil {
				return routeTarget{ImageReferenceLimits: providerImageLimits(p, g.Model), ID: p.ID, Name: p.Name, Base: p.Base, Key: p.Key, PublicBase: p.PublicBase, Protocol: p.Protocol, UnitPrice: p.UnitPrice, Price: priceForModel(p.Prices, g.Model)}, true
			}
		}
	} else {
		s.videoModels.mu.Lock()
		defer s.videoModels.mu.Unlock()
		for _, p := range s.videoModels.managed {
			if p.ID == id && p.Enabled && p.Key != "" && slices.Contains(p.Models, g.Model) {
				if miaowuRuntimeError(p, g.Model) != nil {
					continue
				}
				protocol := p.Protocol
				if protocol == "" {
					protocol = seedance.Protocol
				}
				return routeTarget{ID: p.ID, Name: p.Name, Base: p.Base, Key: p.Key, Protocol: protocol, PublicBase: p.PublicBase, Price: priceForModel(p.Prices, g.Model), Catalog: miaowuCatalogEntry(p, g.Model)}, true
			}
		}
	}
	return routeTarget{}, false
}
func (s *service) routeCandidates(kind, model string) (modelRoute, []routeTarget) {
	g, ok := s.routes.Find(kind, model)
	out := []routeTarget{}
	if !ok || !g.Enabled {
		return g, out
	}
	for _, m := range sortedMembers(g) {
		if !m.Blocked {
			if p, ok := s.routeTarget(g, m.Provider); ok {
				out = append(out, p)
			}
		}
	}
	return g, out
}

// A terminal rejection for a failed attempt must not settle the user's whole job.
// Accepted-task receipts are forwarded immediately, preserving uncertain billing holds.
func (s *service) executeRoute(ctx context.Context, kind, model string, invoke func(context.Context, routeTarget) error) error {
	a := admissionFrom(ctx, kind)
	if a == nil {
		var err error
		a, err = s.acceptRetailRoute(ctx, kind, model)
		if err != nil {
			return routeNotSubmitted(ctx, err)
		}
		defer a.release()
	}
	if a.group.Model != model {
		return routeNotSubmitted(ctx, fmt.Errorf("受理型号与请求不一致，请重新选择模型"))
	}
	g, targets := a.group, a.targets
	var last error
	for index, p := range targets {
		if e := ctx.Err(); e != nil {
			return e
		}
		var pending *meter.Usage
		billingAttempt, attemptErr := s.newBillingAttempt(ctx, kind, model, index+1, p)
		if attemptErr != nil {
			return routeNotSubmitted(ctx, attemptErr)
		}
		if attemptErr = s.recordBillingAttempt(ctx, billingAttempt); attemptErr != nil {
			return routeNotSubmitted(ctx, attemptErr)
		}
		usageFrom(ctx).event("info", "等待服务商并发名额："+p.ID)
		accepted := false
		attemptCtx := context.WithValue(ctx, billingAttemptKey{}, billingAttempt.ID)
		attempt := meter.WithObserver(attemptCtx, func(u meter.Usage) error {
			u = billingUsage(attemptCtx, u)
			if p.Price != nil {
				u = p.Price.Receipt(u)
			}
			observeAttemptReceipt(&billingAttempt, u)
			if u.TaskID != "" || u.Status == "succeeded" || u.Status == "succeeded_storage_failed" {
				accepted = true
			}
			if !accepted && u.Settled {
				copy := u
				pending = &copy
				return nil
			}
			return meter.Observe(ctx, u)
		})
		release, e := s.slots.acquireProvider(attempt, providerOrigin(p.Base))
		if e != nil {
			return e
		}
		if err := s.admissionTargetError(p, model); err != nil {
			release()
			return routeNotSubmitted(ctx, err)
		}
		usageFrom(ctx).model(model)
		usageFrom(ctx).provider(strings.TrimSpace(p.Name+" "+p.ID), p.Base, p.Key)
		e = invoke(attempt, p)
		release()
		billingAttempt.Status = "succeeded"
		if e != nil {
			billingAttempt.Status = "failed"
			if accepted {
				billingAttempt.Status = "unknown"
			}
		}
		spec := rating.Specification{}
		if q, ok := ctx.Value(billingQuoteKey{}).(*rating.Settlement); ok && q != nil && q.Quote != nil {
			spec = q.Quote.Specification
		}
		finishAttemptCost(&billingAttempt, spec)
		recordCtx, recordCancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		recordErr := s.recordBillingAttempt(recordCtx, billingAttempt)
		recordCancel()
		if recordErr != nil {
			return recordErr
		}
		var referenceError *imageReferenceCandidateError
		if kind == "image" && errors.As(e, &referenceError) {
			usageFrom(ctx).event("info", "参考图不满足候选渠道限制，已跳过；未提交上游")
			last = e
			continue
		}
		if e != nil {
			usageFrom(ctx).event("error", "服务商请求失败："+e.Error())
		} else {
			usageFrom(ctx).event("ok", "服务商请求完成，处理生成结果")
		}
		fault, retry := providerfail.Classify(e)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		reportCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		message := ""
		if e != nil {
			message = e.Error()
		}
		saveErr := s.routes.Record(reportCtx, g, p.ID, fault, e == nil, message)
		cancel()
		if saveErr != nil && e == nil {
			if s.logger != nil {
				s.logger.Error("persist route success health", "group", g.ID, "provider", p.ID, "error", saveErr)
			}
			return nil
		}
		if saveErr != nil {
			return fmt.Errorf("路由状态保存失败，请核对服务商任务记录: %w", saveErr)
		}
		if e == nil {
			return nil
		}
		last = e
		if accepted || !retry {
			if pending != nil {
				if reportErr := meter.Observe(ctx, *pending); reportErr != nil {
					return reportErr
				}
			}
			return e
		}
	}
	// Every attempted submission was definitively rejected or never connected.
	if last != nil {
		if e := meter.Report(ctx, "", "failed", meter.Billing{Status: "not_billed"}, meter.TokenUsage{}); e != nil {
			return e
		}
		return last
	}
	return routeNotSubmitted(ctx, fmt.Errorf("路由组所有服务商均不可用"))
}

type routedImage struct {
	s            *service
	model        string
	userID       int64
	billingID    string
	replaceQuote func(meter.Usage)
}

func (g routedImage) Generate(ctx context.Context, r imagegen.RequestDTO) (out imagegen.MediaDTO, err error) {
	err = g.s.executeRoute(ctx, "image", g.model, func(c context.Context, p routeTarget) error {
		c, cancel := context.WithTimeout(c, 31*time.Minute)
		defer cancel()
		r.Model = g.model
		candidate := r
		limits := imageTargetReferenceLimits(p, g.model)
		candidate.ReferenceLimits = &limits
		if e := contract.ValidateImageReferenceSizes(candidate.References, limits); e != nil {
			return &imageReferenceCandidateError{e}
		}
		request, e := imagegen.NormalizeParams(p.Protocol, candidate)
		if e != nil {
			return &imageReferenceCandidateError{e}
		}
		if e = imagegen.ValidateReferences(c, p.Protocol, request); e != nil {
			return &imageReferenceCandidateError{e}
		}
		if imagegen.Protocol(p.Protocol) == imagegen.ProtocolTasks && strings.HasPrefix(r.Model, "gemini-") {
			if p.Price != nil && (p.Price.Plan == nil || p.Price.Plan.Legacy) && p.Price.Mode != "per_request" {
				return routeNotSubmitted(c, fmt.Errorf("此图片模型仅支持按成功请求定价，请联系管理员检查模型价格"))
			}
		}
		gen, e := imagegen.NewGenerator(p.Protocol, p.Base, p.Key, p.UnitPrice)
		if g.s.imageFactory != nil {
			gen, e = g.s.imageFactory(p.Base, p.Key)
		}
		if e != nil {
			return e
		}
		if g.billingID != "" {
			quote, quoteErr := imageTargetQuote(p, request)
			if quoteErr != nil {
				return routeNotSubmitted(c, quoteErr)
			}
			bindQuoteIdentity(c, g.billingID, &quote)
			if e = g.s.reserveImageBilling(c, g.userID, g.billingID, quote); e != nil {
				return routeNotSubmitted(c, e)
			}
			if g.replaceQuote != nil {
				g.replaceQuote(quote)
			}
			if e = meter.Observe(c, quote); e != nil {
				return e
			}
			c = withBillingQuote(c, quote)
		}
		generationCtx := meter.WithObserver(c, func(info meter.Usage) error {
			info = billingUsage(c, info)
			if info.Resolution == "" {
				info.Resolution = imageRequestResolution(p.Protocol, request)
			}
			return meter.Observe(c, info)
		})
		reportImagePhase(c, "submitting")
		out, e = gen.Generate(generationCtx, request)
		return e
	})
	return
}

type routedVideo struct {
	s     *service
	model string
}

func (g routedVideo) Name() string { return g.model }
func (g routedVideo) ValidateConfig(ctx context.Context) error {
	_, ps := g.s.routeCandidates("video", g.model)
	if a := admissionFrom(ctx, "video"); a != nil {
		ps = a.targets
	}
	if len(ps) == 0 {
		return g.s.videoRouteUnavailable(g.model)
	}
	p := ps[0]
	return videoConfigError(ctx, routeVideoGenerator(p, g.model, g.s.videoModels.resolver))
}
func (g routedVideo) ValidateParams(ctx context.Context, p videoParams) error {
	_, ps := g.s.routeCandidates("video", g.model)
	if a := admissionFrom(ctx, "video"); a != nil {
		ps = a.targets
	}
	if len(ps) == 0 {
		return g.ValidateConfig(ctx)
	}
	gen := routeVideoGenerator(ps[0], g.model, g.s.videoModels.resolver)
	if checker, ok := gen.(interface {
		ValidateParams(context.Context, videoParams) error
	}); ok {
		return checker.ValidateParams(ctx, p)
	}
	return videoConfigError(ctx, gen)
}
func (g routedVideo) GenerateVideo(ctx context.Context, r videoRequest) (out mediaOutput, tokens int, err error) {
	err = g.s.executeRoute(ctx, "video", g.model, func(c context.Context, p routeTarget) error {
		request := r
		if p.Protocol == miaowu.Protocol {
			// 此时已取得实际渠道的并发名额；排队等待不消耗素材链接有效期。
			request, err = g.s.refreshMiaowuReferences(c, p.PublicBase, request)
			if err != nil {
				return err
			}
		}
		generator := routeVideoGenerator(p, g.model, g.s.videoModels.resolver)
		params := videoPricingParams(generator, request.Params)
		if previous, ok := c.Value(billingQuoteKey{}).(*rating.Settlement); ok && previous != nil && previous.Quote != nil && previous.Quote.Version.Legacy && p.Price != nil {
			quote, quoteErr := quoteUsage(c, previous.InvocationID, p.Price, videoSpecification(params), -1, -1, int64(params.DurationSec)*1000)
			if quoteErr != nil {
				return routeNotSubmitted(c, quoteErr)
			}
			user, e := workflowUser(c)
			if e != nil {
				return e
			}
			if e = g.s.reserveImageBilling(c, user.ID, previous.InvocationID, quote); e != nil {
				return routeNotSubmitted(c, e)
			}
			c = withBillingQuote(c, quote)
		}
		generationCtx, finishPricing := videoPricingContext(c, generator, request.Params)
		out, tokens, err = generator.GenerateVideo(generationCtx, request)
		if err == nil && p.Price != nil {
			err = finishPricing()
		}
		return err
	})
	return
}

type routedText struct {
	s     *service
	model string
}

func (g routedText) Name() string { return g.model }

func (g routedText) Generate(ctx context.Context, instruction, input string) (output string, tokens int, err error) {
	err = g.s.executeRoute(ctx, "text", g.model, func(c context.Context, p routeTarget) error {
		attempt, e := g.s.reserveTextTarget(c, p)
		if e != nil {
			return e
		}
		provider := textProvider(p, g.model)
		output, tokens, err = provider.Generate(attempt, instruction, input)
		return err
	})
	return
}

func (g routedText) GenerateWithImages(ctx context.Context, instruction, input string, images []imageInput) (output string, tokens int, err error) {
	err = g.s.executeRoute(ctx, "text", g.model, func(c context.Context, p routeTarget) error {
		attempt, e := g.s.reserveTextTarget(c, p)
		if e != nil {
			return e
		}
		provider := textProvider(p, g.model)
		vision, ok := provider.(visionCapable)
		if !ok {
			return fmt.Errorf("文本服务商不支持图片输入")
		}
		output, tokens, err = vision.GenerateWithImages(attempt, instruction, input, images)
		return err
	})
	return
}
func routeModel(ref, kind string) (string, bool) { return strings.CutPrefix(ref, "route-"+kind+":") }

func (s *service) routedRef(ref, kind string) string {
	prefix := "managed:"
	if kind == "image" {
		prefix = "managed-image:"
	}
	if strings.HasPrefix(ref, prefix) {
		_, model, ok := strings.Cut(strings.TrimPrefix(ref, prefix), ":")
		if ok {
			if _, exists := s.routes.Find(kind, model); exists {
				return "route-" + kind + ":" + model
			}
		}
	}
	if kind == "text" && strings.HasPrefix(ref, "platform:") && s.routes != nil {
		rest := strings.TrimPrefix(ref, "platform:")
		model := rest
		if _, candidate, ok := strings.Cut(rest, ":"); ok {
			model = candidate
		}
		if _, exists := s.routes.Find("text", model); exists {
			return "route-text:" + model
		}
	}
	return ref
}

func routeNotSubmitted(ctx context.Context, err error) error {
	if e := meter.Report(ctx, "", "failed", meter.Billing{Status: "not_billed"}, meter.TokenUsage{}); e != nil {
		return e
	}
	return err
}

// Project the current model catalog without rewriting stored definitions or history.
func (s *service) projectRouteModels(w *WorkflowDTO) {
	w.Nodes = append([]NodeDTO{}, w.Nodes...)
	for i := range w.Nodes {
		n := &w.Nodes[i]
		if n.Role == roleImage || n.Role == roleVideo || (n.Role != roleImage && n.Role != roleVideo && !n.IO) {
			kind := n.Role
			if kind != roleImage && kind != roleVideo {
				kind = "text"
			}
			n.Model = s.routedRef(n.Model, kind)
		}
	}
}

func priceForModel(prices map[string]modelPrice, model string) *modelPrice {
	p, ok := prices[model]
	if !ok {
		return nil
	}
	return &p
}
