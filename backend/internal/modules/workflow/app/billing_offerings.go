package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/rating"
	"context"
	"fmt"
	"slices"
	"strings"
)

// BillingOfferings 只读本地配置，展示与发布校验不访问上游。
func (m *Module) BillingOfferings(ctx context.Context) ([]rating.Offering, error) {
	s := m.svc
	out := []rating.Offering{}
	if s.routes != nil {
		for _, group := range s.routes.List() {
			_, targets := s.routeCandidates(group.Kind, group.Model)
			o := rating.Offering{Subject: routeRetailSubject(group.Kind, group.Model), Kind: group.Kind, Model: group.Model, Title: group.Name, Scope: "retail", Compatibility: "legacy_candidates"}
			legacyFingerprints := map[string]bool{}
			for _, target := range targets {
				metrics := billingTargetMetrics(group.Kind, group.Model, target)
				o.Candidates = append(o.Candidates, rating.Candidate{ID: target.ID, Model: group.Model, Metrics: metrics, Active: group.Enabled})
				if o.Metrics == nil {
					o.Metrics = slices.Clone(metrics)
				} else {
					o.Metrics = metricIntersection(o.Metrics, metrics)
				}
				mergeBillingDomains(&o, target)
				fingerprint := "unpriced"
				if target.Price != nil {
					if v, e := target.Price.Compile(o.Subject, group.Kind); e == nil {
						o.Legacy = &v
						fingerprint = rating.Fingerprint(v)
					}
				}
				legacyFingerprints[fingerprint] = true
			}
			if len(legacyFingerprints) > 1 {
				o.Legacy = nil
				o.Compatibility = "legacy_candidates_differ"
			}
			if len(targets) == 0 {
				o.Compatibility = "no_compatible_candidate"
			}
			out = append(out, o)
		}
	}
	if s.models != nil {
		for _, p := range s.models.Platforms {
			for _, model := range p.Models {
				subject := "platform:" + p.Name + ":" + model
				if p.Legacy {
					subject = "platform:" + model
				}
				if s.routes != nil && s.routedRef(subject, "text") != subject {
					continue
				}
				o := rating.Offering{Subject: subject, Kind: "text", Model: model, Title: p.Name + " · " + model, Scope: "retail", Compatibility: "requires_route"}
				if s.routes == nil {
					o.Metrics = []string{rating.InvocationCount, rating.InputTokens, rating.OutputTokens}
					o.Compatibility = "direct"
					o.Candidates = []rating.Candidate{{ID: "platform:" + p.Name, Model: model, Metrics: o.Metrics, Active: p.Key != ""}}
				}
				out = append(out, o)
			}
		}
	}
	// 采购成本由连接和精确上游型号标识，与用户选择的组价独立。
	appendCosts := func(kind string, id, name string, models []string, target routeTarget) {
		for _, model := range models {
			o := rating.Offering{Subject: "cost:" + kind + ":" + id + ":" + model, Kind: kind, Model: model, Title: name + " · " + model, Scope: "cost", Metrics: billingTargetMetrics(kind, model, target)}
			mergeBillingDomains(&o, target)
			out = append(out, o)
		}
	}
	if s.textProviders != nil {
		s.textProviders.mu.Lock()
		for _, p := range s.textProviders.managed {
			appendCosts("text", p.ID, p.Name, p.Models, routeTarget{Protocol: "text"})
		}
		s.textProviders.mu.Unlock()
	}
	if s.imageModels != nil {
		s.imageModels.mu.Lock()
		for _, p := range s.imageModels.managed {
			appendCosts("image", p.ID, p.Name, p.Models, routeTarget{Protocol: p.Protocol})
		}
		s.imageModels.mu.Unlock()
	}
	if s.videoModels != nil {
		s.videoModels.mu.Lock()
		for _, p := range s.videoModels.managed {
			appendCosts("video", p.ID, p.Name, p.Models, routeTarget{Protocol: p.Protocol})
		}
		for _, p := range s.videoModels.platforms {
			for _, model := range p.Models {
				out = append(out, rating.Offering{Subject: "platform:" + p.Name + ":" + model, Kind: "video", Model: model, Title: p.Name + " · " + model, Scope: "retail", Compatibility: "requires_route"})
			}
			appendCosts("video", "platform:"+p.Name, p.Name, p.Models, routeTarget{Protocol: p.Protocol})
		}
		s.videoModels.mu.Unlock()
	}
	if s.models != nil {
		for _, p := range s.models.Platforms {
			appendCosts("text", "platform:"+p.Name, p.Name, p.Models, routeTarget{Protocol: "text"})
		}
	}
	for _, model := range []string{"seedance-2.0", "seedance-2.0-fast"} {
		o := rating.Offering{Subject: "browser:pool:" + model, Kind: "browser_pool", Model: model, Title: "DB1 网站账号池 · " + model, Scope: "retail", Metrics: []string{rating.InvocationCount, rating.RequestedDuration}}
		if s.browserVideos != nil {
			state, err := s.browserVideos.Load(ctx, 0)
			if err != nil {
				return nil, fmt.Errorf("读取 DB1 计费设置: %w", err)
			}
			if state.Pool != nil {
				if value := state.Pool.Prices[model]; value != "" {
					if v, e := (modelPrice{Mode: "per_request", UnitPrice: value}).Compile(o.Subject, o.Kind); e == nil {
						o.Legacy = &v
					}
				}
			}
		}
		out = append(out, o)
	}
	return out, nil
}

func billingTargetMetrics(kind, model string, target routeTarget) []string {
	metrics := []string{rating.InvocationCount}
	if kind == "text" {
		return append(metrics, rating.InputTokens, rating.OutputTokens)
	}
	if kind == "video" {
		metrics = append(metrics, rating.RequestedDuration)
	}
	protocol := target.Protocol
	if kind == "image" && imagegen.Protocol(protocol) == imagegen.ProtocolTasks && strings.HasPrefix(model, "gemini-") {
		return metrics
	}
	if slices.Contains(retailBillingModes(protocol), "per_token") {
		metrics = append(metrics, rating.InputTokens, rating.OutputTokens)
	}
	return metrics
}

func metricIntersection(a, b []string) []string {
	out := []string{}
	for _, item := range a {
		if slices.Contains(b, item) {
			out = append(out, item)
		}
	}
	return out
}

func mergeBillingDomains(o *rating.Offering, target routeTarget) {
	if o.Domains == nil {
		o.Domains = map[string][]string{}
	}
	if o.Kind == "image" {
		if caps := imagegen.Capabilities(imagegen.Protocol(target.Protocol), o.Model); caps != nil {
			for _, r := range caps.Resolutions {
				if !slices.Contains(o.Domains["resolution"], r) {
					o.Domains["resolution"] = append(o.Domains["resolution"], r)
				}
			}
			for _, q := range caps.Qualities {
				if !slices.Contains(o.Domains["quality"], q) {
					o.Domains["quality"] = append(o.Domains["quality"], q)
				}
			}
		}
	}
	if o.Kind != "video" {
		return
	}
	modes := []contract.VideoModeDTO{}
	if target.Catalog != nil {
		modes = target.Catalog.Modes
	} else if generator := routeVideoGenerator(target, o.Model); generator != nil {
		if capable, ok := generator.(interface {
			Modes() ([]contract.VideoModeDTO, string)
		}); ok {
			modes, _ = capable.Modes()
		}
	}
	for _, mode := range modes {
		if !slices.Contains(o.Domains["mode"], mode.ID) {
			o.Domains["mode"] = append(o.Domains["mode"], mode.ID)
		}
		for _, resolution := range mode.Resolutions {
			if !slices.Contains(o.Domains["resolution"], resolution) {
				o.Domains["resolution"] = append(o.Domains["resolution"], resolution)
			}
		}
		if mode.GenerateAudio {
			o.Domains["audio"] = []string{"false", "true"}
		}
	}
}
