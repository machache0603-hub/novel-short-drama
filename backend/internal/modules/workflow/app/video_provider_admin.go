package app

import (
	workflowhttp "backend/internal/modules/workflow/http"
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	videotasks "backend/internal/modules/workflow/internal/task/video/nocannobb_com"
	"backend/internal/modules/workflow/internal/task/video/xuetianai_com"
	"backend/internal/modules/workflow/internal/task/video/yihongapi_com"
	"backend/internal/pkg/netguard"
	"backend/internal/pkg/response"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
)

type providerView struct {
	Catalog       []contract.CatalogVideoModel `json:"catalog,omitempty"`
	AutoSync      bool                         `json:"autoSync"`
	SyncedAt      string                       `json:"syncedAt,omitempty"`
	SyncAttemptAt string                       `json:"syncAttemptAt,omitempty"`
	SyncError     string                       `json:"syncError,omitempty"`
	ID            string                       `json:"id"`
	Name          string                       `json:"name"`
	Protocol      string                       `json:"protocol"`
	Base          string                       `json:"base"`
	PublicBase    string                       `json:"publicBase"`
	Models        []string                     `json:"models"`
	Enabled       bool                         `json:"enabled"`
	KeyMasked     string                       `json:"keyMasked"`
}

func providerDTO(p managedVideoProvider) providerView {
	return providerView{ID: p.ID, Name: p.Name, Protocol: p.Protocol, Base: p.Base, PublicBase: p.PublicBase, Models: append([]string{}, p.Models...), Enabled: p.Enabled, KeyMasked: maskKey(p.Key), Catalog: p.Catalog, AutoSync: autoCatalogSync(p), SyncedAt: p.SyncedAt, SyncAttemptAt: p.SyncAttemptAt, SyncError: p.SyncError}
}
func videoModelsForProtocol(protocol string) []string {
	switch strings.ToLower(strings.TrimSpace(protocol)) {
	case miaowu.Protocol:
		return miaowu.Models()
	case yihong.Protocol:
		return yihong.Models
	case videotasks.Protocol:
		return videotasks.Models
	case seedance.Protocol, "":
		return seedance.SupportedModels
	default:
		return nil
	}
}
func videoProtocolSupportedModel(protocol, model string) bool {
	return slices.Contains(videoModelsForProtocol(protocol), model) || (protocol == seedance.Protocol && slices.Contains(seedance.Models, model))
}
func (r *videoModelRegistry) adminList() []providerView {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []providerView{}
	for _, p := range r.managed {
		out = append(out, providerDTO(p))
	}
	return out
}
func (r *videoModelRegistry) saveManaged(ctx context.Context, id string, p managedVideoProvider) (providerView, error) {
	if err := rejectExternalPricePlans(p.Prices); err != nil {
		return providerView{}, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	p.Name = strings.TrimSpace(p.Name)
	p.Protocol = strings.ToLower(strings.TrimSpace(p.Protocol))
	if p.Protocol == "" {
		p.Protocol = seedance.Protocol
	}
	p.Base = strings.TrimSpace(p.Base)
	p.PublicBase = strings.TrimRight(strings.TrimSpace(p.PublicBase), "/")
	p.Key = strings.TrimSpace(p.Key)
	if p.Protocol == yihong.Protocol {
		p.PublicBase = "" // Local assets are uploaded by the driver, never published by this site.
	}
	if p.Name == "" || len(p.Name) > 100 || (len(p.Models) == 0 && p.Protocol != miaowu.Protocol) {
		return providerView{}, fmt.Errorf("请填写名称并选择至少一个模型")
	}
	if p.PublicBase != "" {
		u, err := netguard.PublicHTTPSURL(p.PublicBase)
		if err != nil || u.Path != "" || u.RawQuery != "" {
			return providerView{}, fmt.Errorf("素材公网地址必须是本项目的 HTTPS 站点根地址")
		}
	}
	// Discovery metadata is server-owned; never trust a submitted catalog.
	p.Catalog, p.SyncedAt, p.SyncAttemptAt, p.SyncError = nil, "", "", ""
	var previous managedVideoProvider
	next := append([]managedVideoProvider{}, r.managed...)
	index := -1
	if id != "" {
		index = slices.IndexFunc(next, func(v managedVideoProvider) bool { return v.ID == id })
		if index < 0 {
			return providerView{}, fmt.Errorf("服务商不存在")
		}
		previous = next[index]
		previousProtocol := next[index].Protocol
		if previousProtocol == "" {
			previousProtocol = seedance.Protocol
		}
		if previousProtocol != p.Protocol && p.Key == "" {
			return providerView{}, fmt.Errorf("切换接入协议需重新填写对应服务商的 API Key")
		}
		if p.Key == "" {
			p.Key = next[index].Key
		}
		p.ID = id
		p.Enabled = next[index].Enabled
		p.Prices = next[index].Prices
		if p.AutoSync == nil {
			p.AutoSync = next[index].AutoSync
		}
		if sameCatalogAccount(previous, p) {
			p.Catalog, p.SyncedAt, p.SyncAttemptAt, p.SyncError = previous.Catalog, previous.SyncedAt, previous.SyncAttemptAt, previous.SyncError
		}
		if previousProtocol != p.Protocol {
			p.Prices = nil // 不同服务商同名模型的计费单位可能不同。
		}
	} else {
		p.ID = "vp_" + randHex(12)
		p.Enabled = false
		p.Prices = nil
	}
	seen := map[string]bool{}
	if p.Protocol == yihong.Protocol {
		prices := map[string]modelPrice{}
		for model, price := range p.Prices {
			prices[model] = price
		}
		for _, model := range p.Models {
			if _, exists := prices[model]; !exists {
				prices[model] = yihongDocumentPrice(model)
			}
		}
		p.Prices = prices
	}
	for _, model := range p.Models {
		supported := videoProtocolSupportedModel(p.Protocol, model)
		if p.Protocol == miaowu.Protocol {
			supported = supported || slices.Contains(previous.Models, model) || miaowuCatalogEntry(p, model) != nil
		}
		if seen[model] || !supported {
			return providerView{}, fmt.Errorf("存在重复或不支持的模型")
		}
		seen[model] = true
		if p.Protocol == miaowu.Protocol {
			continue
		}
		if err := videoConfigError(ctx, newVideoGenerator(p.Protocol, p.Base, p.Key, model)); err != nil {
			return providerView{}, err
		}
	}
	if p.Protocol == miaowu.Protocol {
		if err := videoConfigError(ctx, miaowu.New(p.Base, p.Key, "seedance-2.0-mini")); err != nil {
			return providerView{}, err
		}
	}
	if index < 0 {
		next = append(next, p)
	} else {
		next[index] = p
	}
	if err := r.managedStore.Save(ctx, next); err != nil {
		return providerView{}, fmt.Errorf("保存服务商失败")
	}
	r.managed = next
	return providerDTO(p), nil
}
func (r *videoModelRegistry) enableManaged(ctx context.Context, id string, enabled bool) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	next := append([]managedVideoProvider{}, r.managed...)
	for i := range next {
		if next[i].ID == id {
			next[i].Enabled = enabled
			if err := r.managedStore.Save(ctx, next); err != nil {
				return fmt.Errorf("保存启用状态失败")
			}
			r.managed = next
			return nil
		}
	}
	return fmt.Errorf("服务商不存在")
}
func (m *Module) RegisterAdminRoutes(mux *http.ServeMux) {
	workflowhttp.NewHandler(m.svc).RegisterBrowserPoolAdminRoutes(mux)
	workflowhttp.NewHandler(m.svc).RegisterBrowserHostAdminRoutes(mux)
	m.registerUsageAdminRoutes(mux)
	m.registerConcurrencyAdminRoutes(mux)
	m.registerExampleAdminRoutes(mux)
	m.registerImageAdminRoutes(mux)
	m.registerTextAdminRoutes(mux)
	m.registerRouteAdmin(mux)
	guard := func(w http.ResponseWriter, r *http.Request) bool {
		u, err := workflowUser(r.Context())
		if err != nil || u.Role != "admin" {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return false
		}
		return true
	}
	m.registerCatalogSync(mux, guard)
	mux.HandleFunc("GET /api/admin/video-providers", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		response.OK(w, map[string]any{"list": m.svc.videoModels.adminList(), "protocols": []string{seedance.Protocol, videotasks.Protocol, yihong.Protocol, miaowu.Protocol}, "modelsByProtocol": map[string][]string{seedance.Protocol: seedance.SupportedModels, videotasks.Protocol: videotasks.Models, yihong.Protocol: yihong.Models, miaowu.Protocol: miaowu.Models()}})
	})
	save := func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		var p managedVideoProvider
		d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32768))
		if d.Decode(&p) != nil {
			response.Error(w, invalidVideoConfiguration(fmt.Errorf("请求格式错误")))
			return
		}
		item, err := m.svc.videoModels.saveManaged(r.Context(), r.PathValue("id"), p)
		if err != nil {
			response.Error(w, invalidVideoConfiguration(err))
			return
		}
		if item.Protocol == miaowu.Protocol && item.SyncedAt == "" {
			if synced, syncErr := m.svc.videoModels.syncCatalog(r.Context(), item.ID, miaowu.Discover); syncErr == nil {
				item = synced
			}
		}
		response.OK(w, item)
	}
	mux.HandleFunc("POST /api/admin/video-providers", save)
	mux.HandleFunc("PUT /api/admin/video-providers/{id}", save)
	mux.HandleFunc("PUT /api/admin/video-providers/{id}/enabled", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		var p struct {
			Enabled bool `json:"enabled"`
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&p) != nil {
			http.Error(w, "Bad Request", 400)
			return
		}
		if err := m.svc.videoModels.enableManaged(r.Context(), r.PathValue("id"), p.Enabled); err != nil {
			response.Error(w, invalidVideoConfiguration(err))
			return
		}
		response.OK(w, nil)
	})
}
func (r *videoModelRegistry) mediaPublicBase(ref string) string {
	if model, ok := routeModel(ref, "video"); ok {
		if g, exists := r.routes.Find("video", model); exists && g.Enabled {
			for _, m := range sortedMembers(g) {
				if !m.Blocked {
					base := r.mediaPublicBase("managed:" + m.Provider + ":" + model)
					if base != "" {
						return base
					}
				}
			}
		}
		return ""
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, p := range r.managed {
		if p.Enabled && strings.HasPrefix(ref, "managed:"+p.ID+":") && miaowuRuntimeError(p, strings.TrimPrefix(ref, "managed:"+p.ID+":")) == nil {
			return p.PublicBase
		}
	}
	return ""
}
func (r *videoModelRegistry) isSeedance(ref string) bool {
	providers := r.availableMediaProviders()
	isModel := func(model string) bool {
		return slices.Contains(seedance.SupportedModels, model) || slices.Contains(seedance.Models, model)
	}
	if model, ok := routeModel(ref, "video"); ok {
		if r.routes != nil {
			if group, exists := r.routes.Find("video", model); exists {
				for _, member := range sortedMembers(group) {
					for _, provider := range providers {
						if provider.ID == member.Provider && slices.Contains(provider.Models, model) {
							return strings.TrimSpace(provider.Protocol) != videotasks.Protocol && isModel(model)
						}
					}
				}
			}
		}
		return isModel(model)
	}
	if strings.HasPrefix(ref, "managed:") {
		providerID, model, ok := strings.Cut(strings.TrimPrefix(ref, "managed:"), ":")
		if !ok || !isModel(model) {
			return false
		}
		for _, provider := range providers {
			if provider.ID == providerID {
				return strings.TrimSpace(provider.Protocol) != videotasks.Protocol
			}
		}
		return true
	}
	for _, m := range r.List() {
		if m.Ref == ref {
			return strings.TrimSpace(m.Protocol) != videotasks.Protocol && m.Protocol == seedance.Protocol
		}
	}
	return false
}

// usesRemoteMedia reports whether the selected provider expects reference
// materials as short-lived public URLs. Both managed HTTP task protocols use
// this path; the AutoDL H3 driver intentionally keeps its base64 workflow.
func (r *videoModelRegistry) usesRemoteMedia(ref string) bool {
	providers := r.availableMediaProviders()
	protocolIsRemote := func(protocol string) bool {
		protocol = strings.ToLower(strings.TrimSpace(protocol))
		return protocol == seedance.Protocol || protocol == videotasks.Protocol || protocol == miaowu.Protocol
	}
	if model, ok := routeModel(ref, "video"); ok {
		if r.routes == nil {
			return false
		}
		if group, exists := r.routes.Find("video", model); exists && group.Enabled {
			for _, member := range sortedMembers(group) {
				if member.Blocked {
					continue
				}
				for _, provider := range providers {
					if provider.ID == member.Provider && slices.Contains(provider.Models, model) && protocolIsRemote(provider.Protocol) {
						return true
					}
				}
			}
		}
	}
	if strings.HasPrefix(ref, "managed:") {
		providerID, _, ok := strings.Cut(strings.TrimPrefix(ref, "managed:"), ":")
		if ok {
			for _, provider := range providers {
				if provider.ID == providerID {
					return protocolIsRemote(provider.Protocol)
				}
			}
		}
	}
	for _, model := range r.List() {
		if model.Ref == ref {
			return protocolIsRemote(model.Protocol)
		}
	}
	return false
}

func (r *videoModelRegistry) usesUploadedMedia(ref string) bool {
	for _, model := range r.List() {
		if model.Ref == ref {
			return model.Protocol == yihong.Protocol
		}
	}
	// Managed references in saved workflows can predate the route-model reference.
	if strings.HasPrefix(ref, "managed:") {
		id, _, ok := strings.Cut(strings.TrimPrefix(ref, "managed:"), ":")
		if ok {
			r.mu.Lock()
			defer r.mu.Unlock()
			for _, p := range r.managed {
				if p.ID == id {
					return p.Protocol == yihong.Protocol
				}
			}
		}
	}
	return false
}

// 以当前首个可用渠道决定素材预处理规则，与实际执行优先级一致。
func (r *videoModelRegistry) isMiaowu(ref string) bool {
	providers := r.availableMediaProviders()
	if model, ok := routeModel(ref, "video"); ok {
		if group, exists := r.routes.Find("video", model); exists && group.Enabled {
			for _, member := range sortedMembers(group) {
				if member.Blocked {
					continue
				}
				for _, p := range providers {
					if p.ID == member.Provider && p.Enabled && slices.Contains(p.Models, model) {
						return p.Protocol == miaowu.Protocol
					}
				}
			}
		}
		return false
	}
	if id, _, ok := strings.Cut(strings.TrimPrefix(ref, "managed:"), ":"); strings.HasPrefix(ref, "managed:") && ok {
		for _, p := range providers {
			if p.ID == id {
				return p.Protocol == miaowu.Protocol
			}
		}
	}
	for _, model := range r.List() {
		if model.Ref == ref {
			return model.Protocol == miaowu.Protocol
		}
	}
	return false
}

// Material preprocessing follows only usable configured providers.
func (r *videoModelRegistry) availableMediaProviders() []providerView {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []providerView{}
	for _, p := range r.managed {
		if !p.Enabled || p.Key == "" {
			continue
		}
		v := providerDTO(p)
		v.Models = nil
		for _, model := range p.Models {
			if miaowuRuntimeError(p, model) == nil {
				v.Models = append(v.Models, model)
			}
		}
		out = append(out, v)
	}
	return out
}
