package app

import (
	"context"
	"maps"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/netguard"
	"backend/internal/pkg/response"
)

// This projection deliberately excludes credentials, API bases, raw health
// errors and executable provider configuration.
type routeUpstreamChannel struct {
	ProviderID        string                  `json:"providerId"`
	ProviderName      string                  `json:"providerName"`
	UpstreamModel     string                  `json:"upstreamModel"`
	Priority          int                     `json:"priority"`
	ProviderEnabled   bool                    `json:"providerEnabled"`
	Blocked           bool                    `json:"blocked"`
	Available         bool                    `json:"available"`
	Status            string                  `json:"status"`
	SitePrice         *modelPrice             `json:"sitePrice,omitempty"`
	UpstreamReference *upstreamPriceReference `json:"upstreamReference"`
}

type routeUpstreamView struct {
	Kind         string                 `json:"kind"`
	Model        string                 `json:"model"`
	GroupName    string                 `json:"groupName"`
	GroupEnabled bool                   `json:"groupEnabled"`
	FetchedAt    string                 `json:"fetchedAt"`
	Channels     []routeUpstreamChannel `json:"channels"`
}

type routePricingSnapshot struct {
	account                    pricingAccount
	name                       string
	enabled, configured, ready bool
}

// Snapshot only the requested model while holding the registry lock. Network
// reads and response encoding never retain or mutate a registry-owned map.
func (s *service) routePricingSnapshots(g modelRoute) map[string]routePricingSnapshot {
	out := map[string]routePricingSnapshot{}
	members := make(map[string]bool, len(g.Members))
	for _, member := range g.Members {
		members[member.Provider] = true
	}
	add := func(id, name string, enabled, ready bool, account pricingAccount) {
		if !members[id] {
			return
		}
		configured := slices.Contains(account.Models, g.Model)
		account.Models = []string{g.Model}
		if price := priceForModel(account.Prices, g.Model); price != nil {
			price.ResolutionPrices = maps.Clone(price.ResolutionPrices)
			account.Prices = map[string]modelPrice{g.Model: *price}
		} else {
			account.Prices = nil
		}
		var catalog []contract.CatalogVideoModel
		for _, entry := range account.Catalog {
			if entry.Model == g.Model {
				catalog = append(catalog, contract.CloneCatalogVideoModel(entry))
			}
		}
		account.Catalog = catalog
		out[id] = routePricingSnapshot{account, name, enabled, configured, ready}
	}
	switch g.Kind {
	case "text":
		if s.textProviders == nil {
			return out
		}
		s.textProviders.mu.Lock()
		defer s.textProviders.mu.Unlock()
		for _, p := range s.textProviders.managed {
			add(p.ID, p.Name, p.Enabled, true, pricingAccount{Base: p.Base, Protocol: "text", Key: p.Key, Models: p.Models, Prices: p.Prices})
		}
	case "image":
		if s.imageModels == nil {
			return out
		}
		s.imageModels.mu.Lock()
		defer s.imageModels.mu.Unlock()
		for _, p := range s.imageModels.managed {
			add(p.ID, p.Name, p.Enabled, true, pricingAccount{Base: p.Base, Protocol: imagegen.Protocol(p.Protocol), Key: p.Key, Legacy: p.UnitPrice, Models: p.Models, Prices: p.Prices})
		}
	case "video":
		if s.videoModels == nil {
			return out
		}
		s.videoModels.mu.Lock()
		defer s.videoModels.mu.Unlock()
		for _, p := range s.videoModels.managed {
			add(p.ID, p.Name, p.Enabled, miaowuRuntimeError(p, g.Model) == nil,
				pricingAccount{Base: p.Base, Protocol: p.Protocol, Key: p.Key, Models: p.Models, Prices: p.Prices, Catalog: p.Catalog, SyncedAt: p.SyncedAt})
		}
	}
	return out
}

func routeUpstreamStatus(g modelRoute, member routeMember, p routePricingSnapshot, exists bool) (bool, string) {
	switch {
	case !exists:
		return false, "服务商不存在"
	case !g.Enabled:
		return false, "分组已停用"
	case member.Blocked:
		return false, "渠道已熔断"
	case !p.enabled:
		return false, "服务商已停用"
	case p.account.Key == "":
		return false, "服务商未配置密钥"
	case !p.configured:
		return false, "服务商未配置此型号"
	case !p.ready:
		return false, "模型目录或本站售价不可用"
	default:
		return true, "可参与路由（未探测上游在线状态）"
	}
}

func routeUpstreamSitePrice(account pricingAccount, model string) *modelPrice {
	if price := priceForModel(account.Prices, model); price != nil {
		price.ResolutionPrices = maps.Clone(price.ResolutionPrices)
		return price
	}
	if account.Protocol == imagegen.ProtocolXuetian && model == "gpt-image-2" {
		price := modelPrice{Mode: "per_request", UnitPrice: account.Legacy}
		if price.Validate(price.Mode) == nil {
			return &price
		}
	}
	return nil
}

// Fetchers already return sanitized references. Retain that boundary here:
// never return arbitrary upstream failure messages or credential-bearing URLs.
func routeUpstreamReference(ref *upstreamPriceReference, key, model string) *upstreamPriceReference {
	if ref == nil || ref.UpstreamModel != "" && ref.UpstreamModel != model {
		return unavailableReference("unknown", "：本次未获取到可确认的实时价格。")
	}
	copy := *ref
	copy.ResolutionPrices = maps.Clone(ref.ResolutionPrices)
	price := modelPrice{Mode: copy.Mode, UnitPrice: copy.UnitPrice, InputPrice: copy.InputPrice, OutputPrice: copy.OutputPrice, ResolutionPrices: copy.ResolutionPrices}
	if copy.Status != "available" || price.Validate(price.Mode) != nil || (copy.Currency != "CNY" && copy.Currency != "USD") {
		copy.Status, copy.Mode = "unavailable", "unknown"
		copy.Currency, copy.UnitPrice, copy.InputPrice, copy.OutputPrice = "", "", "", ""
		copy.ResolutionPrices = nil
		if !strings.HasPrefix(strings.TrimSpace(copy.Note), "无法获取上游价格") {
			copy.Note = "无法获取上游价格：本次未获取到可确认的实时价格。"
		}
	}
	u, err := netguard.PublicHTTPSURL(copy.SourceURL)
	if err != nil || u.RawQuery != "" && !(u.Host == "api.miaowuai.store" && u.Path == "/v1/dream/model_list" && u.RawQuery == "type=video") {
		copy.SourceURL = ""
	}
	if key != "" {
		if strings.Contains(copy.SourceURL, key) {
			copy.SourceURL = ""
		}
		copy.SourceLabel = strings.ReplaceAll(copy.SourceLabel, key, "[已隐藏]")
		copy.Note = strings.ReplaceAll(copy.Note, key, "[已隐藏]")
		copy.Group = strings.ReplaceAll(copy.Group, key, "[已隐藏]")
		copy.UpstreamName = strings.ReplaceAll(copy.UpstreamName, key, "[已隐藏]")
	}
	return &copy
}

func (m *Module) registerRouteUpstream(mux *http.ServeMux) {
	m.registerRouteUpstreamUsing(mux, func(ctx context.Context, p pricingAccount) map[string]*upstreamPriceReference {
		var resolver netguard.Resolver
		if m.svc.videoModels != nil {
			resolver = m.svc.videoModels.resolver
		}
		return liveAccountPricingReferences(ctx, p, resolver)
	})
}

func (m *Module) registerRouteUpstreamUsing(mux *http.ServeMux, fetch pricingReferencesFetcher) {
	// Shared by concurrent admin requests as well as the members of one group.
	slots := make(chan struct{}, 4)
	mux.HandleFunc("GET /api/admin/model-routes/upstream", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		user, err := workflowUser(r.Context())
		if err != nil || user.Role != "admin" {
			response.Error(w, errs.Forbidden(10005, "无权限执行此操作"))
			return
		}
		kind, model := r.URL.Query().Get("kind"), r.URL.Query().Get("model")
		if !slices.Contains([]string{"text", "image", "video"}, kind) || model == "" || len(model) > 256 || len(r.URL.Query()["kind"]) != 1 || len(r.URL.Query()["model"]) != 1 {
			response.Error(w, errs.InvalidParam(10001, "请提供任务类型与准确的模型名称"))
			return
		}
		group, exists := m.svc.routes.Find(kind, model)
		if !exists {
			response.Error(w, errs.NotFound(10002, "模型路由组不存在"))
			return
		}
		snapshots := m.svc.routePricingSnapshots(group)
		members := sortedMembers(group)
		view := routeUpstreamView{Kind: kind, Model: group.Model, GroupName: group.Name, GroupEnabled: group.Enabled, Channels: make([]routeUpstreamChannel, len(members))}
		for i, member := range members {
			p, found := snapshots[member.Provider]
			available, status := routeUpstreamStatus(group, member, p, found)
			view.Channels[i] = routeUpstreamChannel{
				ProviderID: member.Provider, ProviderName: p.name, UpstreamModel: group.Model, Priority: member.Priority,
				ProviderEnabled: p.enabled, Blocked: member.Blocked, Available: available, Status: status,
				SitePrice: routeUpstreamSitePrice(p.account, group.Model), UpstreamReference: routeUpstreamReference(nil, "", group.Model),
			}
		}
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		var wg sync.WaitGroup
		for i, member := range members {
			p, found := snapshots[member.Provider]
			if !found {
				continue
			}
			wg.Go(func() {
				select {
				case slots <- struct{}{}:
					defer func() { <-slots }()
				case <-ctx.Done():
					return
				}
				if ctx.Err() != nil {
					return
				}
				refs := fetch(ctx, p.account)
				if ctx.Err() == nil {
					view.Channels[i].UpstreamReference = routeUpstreamReference(refs[group.Model], p.account.Key, group.Model)
				}
			})
		}
		wg.Wait()
		view.FetchedAt = time.Now().UTC().Format(time.RFC3339)
		response.OK(w, view)
	})
}
