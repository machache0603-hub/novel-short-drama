package app

import (
	"context"
	"net/http"
	"slices"
	"strings"
	"time"

	"backend/internal/modules/workflow/providers/pricing"
	"backend/internal/pkg/netguard"
	"backend/internal/pkg/response"
)

type upstreamCatalogOffer struct {
	Label     string                  `json:"label"`
	Group     string                  `json:"group,omitempty"`
	Reference *upstreamPriceReference `json:"reference"`
	Unit      string                  `json:"unit,omitempty"`
	Extras    []upstreamCatalogExtra  `json:"extras,omitempty"`
}
type upstreamCatalogExtra struct {
	Label  string `json:"label"`
	Amount string `json:"amount"`
	Unit   string `json:"unit"`
}
type upstreamCatalogModel struct {
	Model      string                 `json:"model"`
	Name       string                 `json:"name"`
	Configured bool                   `json:"configured"`
	Offers     []upstreamCatalogOffer `json:"offers"`
	Rule       string                 `json:"rule,omitempty"`
	SourceURL  string                 `json:"sourceUrl"`
	Note       string                 `json:"note,omitempty"`
}
type upstreamCatalogView struct {
	Status     string                             `json:"status"`
	Message    string                             `json:"message,omitempty"`
	Models     []upstreamCatalogModel             `json:"models"`
	References map[string]*upstreamPriceReference `json:"references"`
	FetchedAt  string                             `json:"fetchedAt"`
	SourceURL  string                             `json:"sourceUrl,omitempty"`
}

func liveUpstreamCatalog(ctx context.Context, client *http.Client, p pricingAccount) upstreamCatalogView {
	view := upstreamCatalogView{Status: "unavailable", Models: []upstreamCatalogModel{}, References: map[string]*upstreamPriceReference{}, FetchedAt: time.Now().UTC().Format(time.RFC3339)}
	for _, model := range p.Models {
		view.References[model] = unavailableReference("unknown", "：本次上游目录未返回此型号。")
	}
	base, err := imageDiscoveryBase(p.Base)
	if err != nil {
		view.Message = "上游地址无效，无法抓取模型价格。"
		return view
	}
	entries, err := pricing.DiscoverPublicCatalog(ctx, client, base)
	view.FetchedAt = time.Now().UTC().Format(time.RFC3339)
	if err != nil {
		view.Message = "无法抓取上游价格目录：价格页未提供可访问的公开数据，或本次请求失败。"
		return view
	}
	view.Status = "available"
	view.SourceURL = base + "/pricing"
	for _, entry := range entries {
		model := upstreamCatalogModel{Model: entry.Model, Name: entry.Name, Configured: slices.Contains(p.Models, entry.Model), Offers: []upstreamCatalogOffer{}, Rule: entry.Rule, SourceURL: entry.Source, Note: entry.Unavailable}
		var baseRefs, defaultRefs, groupRefs []*upstreamPriceReference
		for _, offer := range entry.Offers {
			ref := unavailableReference("unknown", "："+offer.Unavailable)
			ref.UpstreamModel, ref.UpstreamName, ref.Group = entry.Model, entry.Name, offer.Group
			ref.SourceURL, ref.SourceLabel, ref.UpdatedAt = entry.Source, "上游价格页实时抓取", view.FetchedAt
			if price := offer.Reference; price != nil {
				ref = referencePrice(upstreamPriceReference{UpstreamModel: entry.Model, UpstreamName: entry.Name, Group: offer.Group, Currency: price.Currency, SourceURL: entry.Source, SourceLabel: "上游价格页实时抓取", UpdatedAt: view.FetchedAt, Note: price.Note}, price.Price)
				if offer.Group == "" {
					ref.Group = "基础价（未乘分组倍率）"
				}
			}
			ref = routeUpstreamReference(ref, p.Key, entry.Model)
			label := offer.Label
			if p.Key != "" {
				label = strings.ReplaceAll(label, p.Key, "[已隐藏]")
			}
			item := upstreamCatalogOffer{Label: label, Group: offer.Group, Reference: ref, Unit: offer.Unit}
			for _, extra := range offer.Extras {
				item.Extras = append(item.Extras, upstreamCatalogExtra{extra.Label, extra.Amount, extra.Unit})
			}
			model.Offers = append(model.Offers, item)
			if ref.Status == "available" {
				if offer.Group == "" {
					baseRefs = append(baseRefs, ref)
				} else {
					groupRefs = append(groupRefs, ref)
				}
				if offer.Group == "default" {
					defaultRefs = append(defaultRefs, ref)
				}
			}
		}
		if model.Configured {
			var ref *upstreamPriceReference
			if len(defaultRefs) == 1 {
				ref = defaultRefs[0]
			} else if len(groupRefs) == 1 {
				ref = groupRefs[0]
			} else if len(baseRefs) == 1 {
				ref = baseRefs[0]
			}
			if ref == nil {
				ref = unavailableReference("unknown", "：已抓取型号与计费规则，完整分组信息见上游全部模型。")
				ref.UpstreamModel, ref.UpstreamName = entry.Model, entry.Name
				ref.SourceURL, ref.SourceLabel, ref.UpdatedAt = entry.Source, "上游价格页实时抓取", view.FetchedAt
			}
			view.References[entry.Model] = routeUpstreamReference(ref, p.Key, entry.Model)
		}
		if p.Key != "" {
			model.Rule = strings.ReplaceAll(model.Rule, p.Key, "[已隐藏]")
			model.Name = strings.ReplaceAll(model.Name, p.Key, "[已隐藏]")
			model.Note = strings.ReplaceAll(model.Note, p.Key, "[已隐藏]")
		}
		view.Models = append(view.Models, model)
	}
	return view
}

type upstreamCatalogFetcher func(context.Context, pricingAccount) upstreamCatalogView

func (m *Module) registerUpstreamCatalog(mux *http.ServeMux) {
	m.registerUpstreamCatalogUsing(mux, func(ctx context.Context, p pricingAccount) upstreamCatalogView {
		var resolver netguard.Resolver
		if m.svc.videoModels != nil {
			resolver = m.svc.videoModels.resolver
		}
		client := netguard.NewPublicHTTPClient(12*time.Second, resolver)
		defer client.CloseIdleConnections()
		return liveUpstreamCatalog(ctx, client, p)
	})
}
func (m *Module) registerUpstreamCatalogUsing(mux *http.ServeMux, fetch upstreamCatalogFetcher) {
	slots := make(chan struct{}, 4)
	mux.HandleFunc("GET /api/admin/model-prices/{kind}/{id}/catalog", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		user, err := workflowUser(r.Context())
		if err != nil || user.Role != "admin" {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return
		}
		p, err := m.svc.pricingAccount(r.PathValue("kind"), r.PathValue("id"))
		if err != nil {
			response.Error(w, invalidModelPricing(err))
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
		defer cancel()
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
		case <-ctx.Done():
			response.OK(w, upstreamCatalogView{Status: "unavailable", Message: "抓取繁忙，请稍后刷新。", Models: []upstreamCatalogModel{}, References: map[string]*upstreamPriceReference{}})
			return
		}
		response.OK(w, fetch(ctx, p))
	})
}
