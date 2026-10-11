package app

import (
	videotasks "backend/internal/modules/workflow/internal/task/video/nocannobb_com"
	"backend/internal/modules/workflow/internal/task/video/xuetianai_com"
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
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Protocol   string   `json:"protocol"`
	Base       string   `json:"base"`
	PublicBase string   `json:"publicBase"`
	Models     []string `json:"models"`
	Enabled    bool     `json:"enabled"`
	KeyMasked  string   `json:"keyMasked"`
}

func providerDTO(p managedVideoProvider) providerView {
	return providerView{p.ID, p.Name, p.Protocol, p.Base, p.PublicBase, append([]string{}, p.Models...), p.Enabled, maskKey(p.Key)}
}
func videoModelsForProtocol(protocol string) []string {
	switch strings.ToLower(strings.TrimSpace(protocol)) {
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
	if p.Name == "" || len(p.Name) > 100 || len(p.Models) == 0 {
		return providerView{}, fmt.Errorf("请填写名称并选择至少一个模型")
	}
	if p.PublicBase != "" {
		u, err := netguard.PublicHTTPSURL(p.PublicBase)
		if err != nil || u.Path != "" || u.RawQuery != "" {
			return providerView{}, fmt.Errorf("素材公网地址必须是本项目的 HTTPS 站点根地址")
		}
	}
	next := append([]managedVideoProvider{}, r.managed...)
	index := -1
	if id != "" {
		index = slices.IndexFunc(next, func(v managedVideoProvider) bool { return v.ID == id })
		if index < 0 {
			return providerView{}, fmt.Errorf("服务商不存在")
		}
		if p.Key == "" {
			p.Key = next[index].Key
		}
		p.ID = id
		p.Enabled = next[index].Enabled
		p.Prices = next[index].Prices
	} else {
		p.ID = "vp_" + randHex(12)
		p.Enabled = false
		p.Prices = nil
	}
	seen := map[string]bool{}
	for _, model := range p.Models {
		if seen[model] || !videoProtocolSupportedModel(p.Protocol, model) {
			return providerView{}, fmt.Errorf("存在重复或不支持的模型")
		}
		seen[model] = true
		if err := videoConfigError(ctx, newVideoGenerator(p.Protocol, p.Base, p.Key, model)); err != nil {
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
	mux.HandleFunc("GET /api/admin/video-providers", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		response.OK(w, map[string]any{"list": m.svc.videoModels.adminList(), "protocols": []string{seedance.Protocol, videotasks.Protocol}, "modelsByProtocol": map[string][]string{seedance.Protocol: seedance.SupportedModels, videotasks.Protocol: videotasks.Models}})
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
		if p.Enabled && strings.HasPrefix(ref, "managed:"+p.ID+":") {
			return p.PublicBase
		}
	}
	return ""
}
func (r *videoModelRegistry) isSeedance(ref string) bool {
	isModel := func(model string) bool {
		return slices.Contains(seedance.SupportedModels, model) || slices.Contains(seedance.Models, model)
	}
	if model, ok := routeModel(ref, "video"); ok {
		if r.routes != nil {
			if group, exists := r.routes.Find("video", model); exists {
				for _, member := range sortedMembers(group) {
					for _, provider := range r.managed {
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
		for _, provider := range r.managed {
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
	protocolIsRemote := func(protocol string) bool {
		protocol = strings.ToLower(strings.TrimSpace(protocol))
		return protocol == seedance.Protocol || protocol == videotasks.Protocol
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
				for _, provider := range r.managed {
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
			for _, provider := range r.managed {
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
