package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	"context"
	"fmt"
	"maps"
	"strings"
)

// An admission is a request-scoped snapshot, including credentials and prices.
// It is never serialized in workflow/history/admin responses.
type routeAdmission struct {
	group       modelRoute
	targets     []routeTarget
	release     func()
	defaultText bool
}
type routeAdmissionKey struct{}
type runRouteAdmissionsKey struct{}

func admissionFrom(ctx context.Context, kind string) *routeAdmission {
	a, _ := ctx.Value(routeAdmissionKey{}).(*routeAdmission)
	if a != nil && a.group.Kind == kind {
		return a
	}
	return nil
}
func withAdmission(ctx context.Context, a *routeAdmission) context.Context {
	return context.WithValue(ctx, routeAdmissionKey{}, a)
}

func (s *service) admissionMatches(a *routeAdmission, ref string) bool {
	if strings.TrimSpace(ref) == "" {
		return a.defaultText && a.group.Kind == "text"
	}
	model, ok := routeModel(s.routedRef(strings.TrimSpace(ref), a.group.Kind), a.group.Kind)
	return ok && model == a.group.Model
}
func nodeAdmissionContext(ctx context.Context, id string) context.Context {
	items, _ := ctx.Value(runRouteAdmissionsKey{}).(map[string]*routeAdmission)
	return withAdmission(ctx, items[id])
}
func releaseAdmissions(items map[string]*routeAdmission) {
	for _, a := range items {
		a.release()
	}
}
func (s *service) admitRoute(kind, model string) (*routeAdmission, error) {
	g, release, err := s.routes.Admit(kind, model)
	if err != nil {
		return nil, err
	}
	a := &routeAdmission{group: g, release: release}
	for _, member := range sortedMembers(g) {
		if member.Blocked {
			continue
		}
		if p, ok := s.routeTarget(g, member.Provider); ok {
			if p.Price != nil {
				copy := *p.Price
				copy.ResolutionPrices = maps.Clone(copy.ResolutionPrices)
				p.Price = &copy
			}
			if p.Catalog != nil {
				copy := contract.CloneCatalogVideoModel(*p.Catalog)
				p.Catalog = &copy
			}
			a.targets = append(a.targets, p)
		}
	}
	if len(a.targets) == 0 {
		release()
		return nil, fmt.Errorf("模型路由组没有可用服务商，请联系管理员或重新选择模型")
	}
	return a, nil
}

func (s *service) acceptRetailRoute(ctx context.Context, kind, model string) (*routeAdmission, error) {
	a, err := s.admitRoute(kind, model)
	if err == nil {
		err = s.freezeRetailAdmission(ctx, a)
	}
	if err != nil {
		if a != nil {
			a.release()
		}
		return nil, err
	}
	return a, nil
}

func (s *service) admitRouteRef(ctx context.Context, kind, ref string) (*routeAdmission, error) {
	if s.routes == nil || kind == "text" && s.resolve != nil || kind == "video" && s.resolveVideo != nil {
		return nil, nil
	}
	if a := admissionFrom(ctx, kind); a != nil {
		if !s.admissionMatches(a, ref) {
			return nil, fmt.Errorf("请求型号与已受理型号不一致，请重新选择模型")
		}
		return a, nil
	}
	ref = s.routedRef(strings.TrimSpace(ref), kind)
	if model, ok := routeModel(ref, kind); ok {
		return s.acceptRetailRoute(ctx, kind, model)
	}
	if ref == "" && kind == "text" {
		for _, g := range s.routes.List() {
			if g.Kind == kind && g.Enabled {
				if _, targets := s.routeCandidates(kind, g.Model); len(targets) > 0 {
					a, err := s.acceptRetailRoute(ctx, kind, g.Model)
					if a != nil {
						a.defaultText = true
					}
					return a, err
				}
			}
		}
		return nil, fmt.Errorf("没有可用的文本模型分组，请重新选择模型")
	}
	if (kind == "text" || kind == "video") && strings.HasPrefix(ref, "user:") {
		return nil, nil
	}
	return nil, fmt.Errorf("模型分组不存在或型号已变更，请重新选择模型")
}

func (s *service) admitRunRoutes(ctx context.Context, wf WorkflowDTO, retained map[string]NodeRunDTO) (map[string]*routeAdmission, error) {
	out := map[string]*routeAdmission{}
	for _, n := range wf.Nodes {
		if _, skip := retained[n.ID]; skip || n.MediaDisplayOnly || n.Role == roleImage || n.IO && n.Role != roleVideo {
			continue
		}
		kind := "text"
		if n.Role == roleVideo {
			kind = "video"
		}
		a, err := s.admitRouteRef(ctx, kind, n.Model)
		if err != nil {
			releaseAdmissions(out)
			return nil, fmt.Errorf("任务「%s」: %w", n.Title, err)
		}
		if a != nil {
			out[n.ID] = a
		}
	}
	return out, nil
}

// A confirmed upstream removal is different from pausing a local route. Keep
// the accepted schema and price, but never submit a model known to be unavailable.
func (s *service) admissionTargetError(p routeTarget, model string) error {
	if p.Protocol != miaowu.Protocol || s.videoModels == nil {
		return nil
	}
	s.videoModels.mu.Lock()
	defer s.videoModels.mu.Unlock()
	for _, current := range s.videoModels.managed {
		if current.ID != p.ID || current.Base != p.Base || current.Key != p.Key || current.Protocol != p.Protocol {
			continue
		}
		entry := miaowuCatalogEntry(current, model)
		if entry == nil || entry.Error != "" || len(entry.Modes) == 0 {
			return fmt.Errorf("喵呜上游模型 %s 已下架或当前账号不可用，请同步模型目录并重新选择型号", model)
		}
	}
	return nil
}
