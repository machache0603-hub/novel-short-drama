package app

import (
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	"backend/internal/modules/workflow/providers/pricing"
	"backend/internal/pkg/netguard"
	"context"
	"maps"
	"net/http"
	"strings"
	"time"
)

// References are fetched for this request only, never read from historical
// documentation, persisted catalogs or the site's independently saved tariffs.
type upstreamPriceReference struct {
	UpstreamModel    string            `json:"upstreamModel,omitempty"`
	UpstreamName     string            `json:"upstreamName,omitempty"`
	Status           string            `json:"status"`
	Mode             string            `json:"mode"`
	Currency         string            `json:"currency,omitempty"`
	UnitPrice        string            `json:"unitPrice,omitempty"`
	InputPrice       string            `json:"inputPrice,omitempty"`
	OutputPrice      string            `json:"outputPrice,omitempty"`
	ResolutionPrices map[string]string `json:"resolutionPrices,omitempty"`
	SourceURL        string            `json:"sourceUrl,omitempty"`
	SourceLabel      string            `json:"sourceLabel,omitempty"`
	UpdatedAt        string            `json:"updatedAt,omitempty"`
	Group            string            `json:"group,omitempty"`
	Note             string            `json:"note,omitempty"`
}

type pricingReferencesFetcher func(context.Context, pricingAccount) map[string]*upstreamPriceReference

func unavailableReference(mode, reason string) *upstreamPriceReference {
	if mode == "" {
		mode = "unknown"
	}
	return &upstreamPriceReference{Status: "unavailable", Mode: mode, Note: "无法获取上游价格" + reason}
}

func referencePrice(ref upstreamPriceReference, price modelPrice) *upstreamPriceReference {
	if (ref.Currency != "CNY" && ref.Currency != "USD") || price.Validate(price.Mode) != nil {
		ref.Status, ref.Mode = "unavailable", "unknown"
		ref.Currency, ref.UnitPrice, ref.InputPrice, ref.OutputPrice = "", "", "", ""
		ref.ResolutionPrices = nil
		ref.Note = "无法获取上游价格：上游币种、计费单位或价格规则无法确认。"
		return &ref
	}
	ref.Status, ref.Mode = "available", price.Mode
	ref.InputPrice, ref.OutputPrice = price.InputPrice, price.OutputPrice
	ref.ResolutionPrices = maps.Clone(price.ResolutionPrices)
	if len(ref.ResolutionPrices) == 0 {
		ref.UnitPrice = price.UnitPrice
	}
	return &ref
}

func attachPricingReferences(_ pricingAccount, rows []modelPricingRow) []modelPricingRow {
	for i := range rows {
		rows[i].UpstreamReference = unavailableReference(rows[i].Mode, "：请查询实时上游价格。")
	}
	return rows
}

func liveAccountPricingReferences(ctx context.Context, p pricingAccount, resolvers ...netguard.Resolver) map[string]*upstreamPriceReference {
	refs := make(map[string]*upstreamPriceReference, len(p.Models))
	for _, model := range p.Models {
		refs[model] = unavailableReference("unknown", "：上游未提供可确认币种和计费单位的价格接口，或本次查询失败。")
	}
	if len(refs) == 0 {
		return refs
	}
	client := netguard.NewPublicHTTPClient(12*time.Second, resolvers...)
	defer client.CloseIdleConnections()
	refs = livePublicPricingReferences(ctx, client, p, refs)
	if p.Protocol == miaowu.Protocol {
		needsFallback := false
		for _, ref := range refs {
			if ref.Status != "available" {
				needsFallback = true
			}
		}
		if !needsFallback || ctx.Err() != nil {
			return refs
		}
		// Discover sends authenticated GETs only. It returns a fresh temporary
		// catalog; no registry, model list or site price is changed here.
		catalog, err := miaowu.Discover(ctx, p.Base, p.Key, resolvers...)
		if err != nil {
			return refs
		}
		fetched := time.Now().UTC().Format(time.RFC3339)
		for _, entry := range catalog {
			existing, configured := refs[entry.Model]
			if !configured || existing.Status == "available" {
				continue
			}
			base, err := imageDiscoveryBase(p.Base)
			if err != nil {
				continue
			}
			if entry.Error != "" {
				existing.UpstreamModel, existing.UpstreamName = entry.Model, entry.Model
				existing.SourceURL, existing.SourceLabel = base+"/v1/dream/model_list?type=video", "上游实时模型目录"
				existing.UpdatedAt = fetched
				continue
			}
			refs[entry.Model] = referencePrice(upstreamPriceReference{
				UpstreamModel: entry.Model, UpstreamName: entry.Model,
				Currency: "CNY", Group: "default", UpdatedAt: fetched,
				SourceURL: base + "/v1/dream/model_list?type=video", SourceLabel: "上游实时模型价格接口",
				Note: "本次查询的 default 分组参考价；实际采购价以上游账号分组和账单为准。本站售价独立保存。",
			}, catalogInitialPrice(entry))
		}
		return refs
	}
	return refs
}

func livePublicPricingReferences(ctx context.Context, client *http.Client, p pricingAccount, refs map[string]*upstreamPriceReference) map[string]*upstreamPriceReference {
	base, err := imageDiscoveryBase(p.Base)
	if err != nil {
		return refs
	}
	// Public pricing is anonymous. Neither API credentials nor raw upstream
	// response/error text are returned to the browser.
	catalog, err := pricing.DiscoverPublicCatalog(ctx, client, base)
	if err != nil {
		return refs
	}
	for _, entry := range catalog {
		if _, configured := refs[entry.Model]; !configured {
			continue
		}
		if entry.Reference == nil {
			ref := unavailableReference("unknown", "："+entry.Unavailable)
			if strings.HasPrefix(entry.Unavailable, "无法获取上游价格") {
				ref.Note = entry.Unavailable
			}
			ref.UpstreamModel, ref.UpstreamName = entry.Model, entry.Name
			ref.SourceURL, ref.SourceLabel = entry.Source, "上游价格页面公开数据"
			ref.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
			refs[entry.Model] = ref
			continue
		}
		price := entry.Reference
		refs[entry.Model] = referencePrice(upstreamPriceReference{
			UpstreamModel: entry.Model, UpstreamName: entry.Name,
			Currency: price.Currency, SourceURL: price.Source, SourceLabel: "上游价格页面公开数据", Group: price.Group,
			UpdatedAt: time.Now().UTC().Format(time.RFC3339), Note: price.Note,
		}, price.Price)
	}
	return refs
}
