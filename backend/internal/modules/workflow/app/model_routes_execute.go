package app

import (
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/modules/workflow/internal/task/video/xuetianai_com"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/providerfail"
	"context"
	"fmt"
	"slices"
	"strings"
	"time"
)

type routeTarget struct {
	ID, Base, Key, PublicBase, Protocol, UnitPrice string
	Price                                          *modelPrice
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
			return routeTarget{ID: p.ID, Base: p.Base, Key: p.Key}, true
		}
		return routeTarget{}, false
	}
	if g.Kind == "image" {
		s.imageModels.mu.Lock()
		defer s.imageModels.mu.Unlock()
		for _, p := range s.imageModels.managed {
			if p.ID == id && p.Enabled && p.Key != "" && slices.Contains(p.Models, g.Model) {
				return routeTarget{ID: p.ID, Base: p.Base, Key: p.Key, PublicBase: p.PublicBase, Protocol: p.Protocol, UnitPrice: p.UnitPrice, Price: priceForModel(p.Prices, g.Model)}, true
			}
		}
	} else {
		s.videoModels.mu.Lock()
		defer s.videoModels.mu.Unlock()
		for _, p := range s.videoModels.managed {
			if p.ID == id && p.Enabled && p.Key != "" && slices.Contains(p.Models, g.Model) {
				protocol := p.Protocol
				if protocol == "" {
					protocol = seedance.Protocol
				}
				return routeTarget{ID: p.ID, Base: p.Base, Key: p.Key, Protocol: protocol, PublicBase: p.PublicBase, Price: priceForModel(p.Prices, g.Model)}, true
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
	g, targets := s.routeCandidates(kind, model)
	if len(targets) == 0 {
		return routeNotSubmitted(ctx, fmt.Errorf("模型路由组没有可用服务商，请联系管理员"))
	}
	var last error
	for _, p := range targets {
		current, available := s.routeCandidates(kind, model)
		if current.Revision != g.Revision {
			return routeNotSubmitted(ctx, fmt.Errorf("路由配置已变更，请重试"))
		}
		if !slices.ContainsFunc(available, func(v routeTarget) bool { return v.ID == p.ID }) {
			continue
		}
		if e := ctx.Err(); e != nil {
			return e
		}
		var pending *meter.Usage
		accepted := false
		attempt := meter.WithObserver(ctx, func(u meter.Usage) error {
			if p.Price != nil {
				u = p.Price.Receipt(u)
			}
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
		current, available = s.routeCandidates(kind, model)
		if current.Revision != g.Revision {
			release()
			return routeNotSubmitted(ctx, fmt.Errorf("路由配置已变更，请重试"))
		}
		index := slices.IndexFunc(available, func(v routeTarget) bool { return v.ID == p.ID })
		if index < 0 {
			release()
			continue
		}
		if providerOrigin(p.Base) != providerOrigin(available[index].Base) {
			release()
			return routeNotSubmitted(ctx, fmt.Errorf("服务商地址已变更，请重试"))
		}
		p = available[index]
		e = invoke(attempt, p)
		release()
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
	s     *service
	model string
}

func (g routedImage) Generate(ctx context.Context, r imagegen.RequestDTO) (out imagegen.MediaDTO, err error) {
	err = g.s.executeRoute(ctx, "image", g.model, func(c context.Context, p routeTarget) error {
		gen, e := imagegen.NewGenerator(p.Protocol, p.Base, p.Key, p.UnitPrice)
		if g.s.imageFactory != nil {
			gen, e = g.s.imageFactory(p.Base, p.Key)
		}
		if e != nil {
			return e
		}
		r.Model = g.model
		out, e = gen.Generate(c, r)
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
	if len(ps) == 0 {
		return fmt.Errorf("视频路由组没有可用服务商")
	}
	p := ps[0]
	return videoConfigError(ctx, newVideoGenerator(p.Protocol, p.Base, p.Key, g.model, g.s.videoModels.resolver))
}
func (g routedVideo) ValidateParams(ctx context.Context, p videoParams) error {
	_, ps := g.s.routeCandidates("video", g.model)
	if len(ps) == 0 {
		return g.ValidateConfig(ctx)
	}
	gen := newVideoGenerator(ps[0].Protocol, ps[0].Base, ps[0].Key, g.model, g.s.videoModels.resolver)
	if checker, ok := gen.(interface {
		ValidateParams(context.Context, videoParams) error
	}); ok {
		return checker.ValidateParams(ctx, p)
	}
	return videoConfigError(ctx, gen)
}
func (g routedVideo) GenerateVideo(ctx context.Context, r videoRequest) (out mediaOutput, tokens int, err error) {
	err = g.s.executeRoute(ctx, "video", g.model, func(c context.Context, p routeTarget) error {
		out, tokens, err = newVideoGenerator(p.Protocol, p.Base, p.Key, g.model, g.s.videoModels.resolver).GenerateVideo(c, r)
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
		provider := newHTTPProvider(p.Base, p.Key, g.model)
		output, tokens, err = provider.Generate(c, instruction, input)
		return err
	})
	return
}

func (g routedText) GenerateWithImages(ctx context.Context, instruction, input string, images []imageInput) (output string, tokens int, err error) {
	err = g.s.executeRoute(ctx, "text", g.model, func(c context.Context, p routeTarget) error {
		provider := newHTTPProvider(p.Base, p.Key, g.model)
		vision, ok := provider.(visionCapable)
		if !ok {
			return fmt.Errorf("文本服务商不支持图片输入")
		}
		output, tokens, err = vision.GenerateWithImages(c, instruction, input, images)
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
