package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	"backend/internal/pkg/netguard"
	"backend/internal/pkg/response"
	"context"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"
)

const catalogSyncInterval = 30 * time.Minute

type catalogDiscoverer func(context.Context, string, string, ...netguard.Resolver) ([]contract.CatalogVideoModel, error)

func autoCatalogSync(p managedVideoProvider) bool {
	return p.Protocol == miaowu.Protocol && (p.AutoSync == nil || *p.AutoSync)
}

func sameCatalogAccount(a, b managedVideoProvider) bool {
	return a.ID == b.ID && a.Protocol == b.Protocol && a.Base == b.Base && a.Key == b.Key
}

func catalogInitialPrice(item contract.CatalogVideoModel) modelPrice {
	return modelPrice{Mode: item.PricingMode, UnitPrice: item.UnitPrice, ResolutionPrices: item.ResolutionPrices}
}

// Network I/O never holds the provider mutex. Concurrent config/price edits are
// merged into the latest snapshot, while credential changes invalidate the result.
func (r *videoModelRegistry) syncCatalog(ctx context.Context, id string, discover catalogDiscoverer) (providerView, error) {
	r.mu.Lock()
	index := slices.IndexFunc(r.managed, func(p managedVideoProvider) bool { return p.ID == id })
	if index < 0 || r.managed[index].Protocol != miaowu.Protocol {
		r.mu.Unlock()
		return providerView{}, fmt.Errorf("请选择喵呜视频服务商")
	}
	if r.catalogSyncing == nil {
		r.catalogSyncing = map[string]bool{}
	}
	if r.catalogSyncing[id] {
		r.mu.Unlock()
		return providerView{}, fmt.Errorf("该服务商正在同步，请稍后刷新")
	}
	r.catalogSyncing[id] = true
	before := r.managed[index]
	r.mu.Unlock()
	defer func() { r.mu.Lock(); delete(r.catalogSyncing, id); r.mu.Unlock() }()
	queryCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	catalog, fetchErr := discover(queryCtx, before.Base, before.Key, r.resolver)
	if ctx.Err() != nil {
		return providerView{}, ctx.Err()
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	index = slices.IndexFunc(r.managed, func(p managedVideoProvider) bool { return p.ID == id })
	if index < 0 || !sameCatalogAccount(before, r.managed[index]) {
		return providerView{}, fmt.Errorf("服务商账号已变更，请重新同步")
	}
	next := append([]managedVideoProvider{}, r.managed...)
	p := next[index]
	p.SyncAttemptAt = time.Now().UTC().Format(time.RFC3339)
	if fetchErr != nil {
		// Upstream failures never clear a previous complete catalog.
		p.SyncError = fetchErr.Error()
		if before.Key != "" {
			p.SyncError = strings.ReplaceAll(p.SyncError, before.Key, "[已隐藏]")
		}
		if len([]rune(p.SyncError)) > 500 {
			p.SyncError = string([]rune(p.SyncError)[:500])
		}
	} else {
		known := map[string]bool{}
		for _, item := range p.Catalog {
			if item.Error == "" {
				known[item.Model] = true
			}
		}
		// Retained prices remember a prior explicit selection even if the model
		// disappeared upstream and later returned after the admin deselected it.
		for model := range p.Prices {
			known[model] = true
		}
		p.Models = append([]string{}, p.Models...)
		prices := map[string]modelPrice{}
		for model, price := range p.Prices {
			prices[model] = price
		}
		p.Catalog = make([]contract.CatalogVideoModel, 0, len(catalog))
		for _, item := range catalog {
			item = contract.CloneCatalogVideoModel(item)
			p.Catalog = append(p.Catalog, item)
			if item.Error != "" {
				continue
			}
			if !known[item.Model] && !slices.Contains(p.Models, item.Model) {
				p.Models = append(p.Models, item.Model)
			}
			if _, exists := prices[item.Model]; !exists && slices.Contains(p.Models, item.Model) {
				price := catalogInitialPrice(item)
				if price.Validate(item.PricingMode) == nil {
					prices[item.Model] = price
				}
			}
		}
		p.Prices, p.SyncedAt, p.SyncError = prices, p.SyncAttemptAt, ""
	}
	next[index] = p
	if err := r.managedStore.Save(ctx, next); err != nil {
		return providerView{}, fmt.Errorf("保存模型目录失败")
	}
	r.managed = next
	return providerDTO(p), nil
}

// StartCatalogSync follows the server lifecycle; tests/construction do not start
// background work. Stored timestamps avoid upstream requests on every restart.
func (m *Module) StartCatalogSync(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			r := m.svc.videoModels
			r.mu.Lock()
			ids := []string{}
			for _, p := range r.managed {
				last, _ := time.Parse(time.RFC3339, p.SyncAttemptAt)
				if autoCatalogSync(p) && p.Key != "" && time.Since(last) >= catalogSyncInterval {
					ids = append(ids, p.ID)
				}
			}
			r.mu.Unlock()
			for _, id := range ids {
				if ctx.Err() != nil {
					return
				}
				_, _ = r.syncCatalog(ctx, id, miaowu.Discover)
			}
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	}()
}

func (m *Module) registerCatalogSync(mux *http.ServeMux, guard func(http.ResponseWriter, *http.Request) bool) {
	mux.HandleFunc("POST /api/admin/video-providers/{id}/sync", func(w http.ResponseWriter, req *http.Request) {
		if !guard(w, req) {
			return
		}
		item, err := m.svc.videoModels.syncCatalog(req.Context(), req.PathValue("id"), miaowu.Discover)
		if err != nil {
			response.Error(w, invalidVideoConfiguration(err))
			return
		}
		response.OK(w, item)
	})
}
