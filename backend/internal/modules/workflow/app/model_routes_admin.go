package app

import (
	videotasks "backend/internal/modules/workflow/internal/task/video/nocannobb_com"
	"backend/internal/modules/workflow/internal/task/video/xuetianai_com"
	"backend/internal/modules/workflow/internal/task/video/yihongapi_com"
	"backend/internal/pkg/response"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
)

type routeProvider struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	Kind    string   `json:"kind"`
	Models  []string `json:"models"`
	Enabled bool     `json:"enabled"`
}

func (s *service) routeProviders() []routeProvider {
	out := []routeProvider{}
	if s.textProviders != nil {
		for _, p := range s.textProviders.adminList() {
			out = append(out, routeProvider{p.ID, p.Name, "text", p.Models, p.Enabled})
		}
	}
	for _, p := range s.imageModels.adminList() {
		out = append(out, routeProvider{p.ID, p.Name, "image", p.Models, p.Enabled})
	}
	for _, p := range s.videoModels.adminList() {
		out = append(out, routeProvider{p.ID, p.Name, "video", p.Models, p.Enabled})
	}
	return out
}

func (s *service) textRouteModels() []string {
	seen := map[string]bool{}
	out := []string{}
	for _, p := range s.routeProviders() {
		if p.Kind != "text" {
			continue
		}
		for _, model := range p.Models {
			if !seen[model] {
				seen[model] = true
				out = append(out, model)
			}
		}
	}
	return out
}

// Synced models are account-specific; an arbitrary ID submitted by a browser
// must not become a supported model merely because its name contains Seedance.
func (s *service) videoRouteModels() []string {
	models := append(append([]string{}, seedance.SupportedModels...), videotasks.Models...)
	models = append(models, seedance.Models...)
	models = append(models, yihong.Models...)
	if s.videoModels == nil {
		return models
	}
	s.videoModels.mu.Lock()
	defer s.videoModels.mu.Unlock()
	for _, p := range s.videoModels.managed {
		if p.SyncedAt == "" {
			continue
		}
		for _, entry := range p.Catalog {
			if entry.Error == "" && len(entry.Modes) > 0 && slices.Contains(p.Models, entry.Model) && !slices.Contains(models, entry.Model) {
				models = append(models, entry.Model)
			}
		}
	}
	return models
}
func (s *service) validateRoute(g *modelRoute) error {
	g.Name = strings.TrimSpace(g.Name)
	if g.Name == "" || len(g.Name) > 100 {
		return fmt.Errorf("请填写分组名称")
	}
	if g.Icon == "" {
		g.Icon = "✦"
	}
	if !slices.Contains([]string{"✦", "◈", "▧", "▶", "✺", "◎"}, g.Icon) {
		return fmt.Errorf("请选择模型图标")
	}
	models := imageModelNames
	if g.Kind == "text" {
		models = s.textRouteModels()
	} else if g.Kind == "video" {
		models = s.videoRouteModels()
	} else if g.Kind != "image" {
		return fmt.Errorf("不支持的任务类型")
	}
	// A removed upstream model stays editable in its original group so the
	// administrator can disable it without rewriting stored task references.
	existing := false
	if s.routes != nil && g.ID != "" {
		for _, old := range s.routes.List() {
			if old.ID == g.ID && old.Kind == g.Kind && old.Model == g.Model {
				existing = true
				break
			}
		}
	}
	if !slices.Contains(models, g.Model) && !existing {
		return fmt.Errorf("请选择固定型号")
	}
	if g.Threshold == 0 {
		g.Threshold = 5
	}
	if g.Threshold < 1 || g.Threshold > 100 {
		return fmt.Errorf("阈值必须为 1–100")
	}
	if len(g.Members) == 0 || len(g.Members) > 32 {
		return fmt.Errorf("每组选择 1–32 个服务商")
	}
	providers := s.routeProviders()
	seen := map[string]bool{}
	for _, m := range g.Members {
		if seen[m.Provider] || m.Priority < 1 || m.Priority > 9999 {
			return fmt.Errorf("服务商不可重复，优先级范围 1–9999")
		}
		seen[m.Provider] = true
		valid := false
		for _, p := range providers {
			if p.ID == m.Provider && p.Kind == g.Kind && slices.Contains(p.Models, g.Model) {
				valid = true
				if g.Kind == "video" && !existing {
					s.videoModels.mu.Lock()
					for _, videoProvider := range s.videoModels.managed {
						if videoProvider.ID == p.ID && miaowuRuntimeError(videoProvider, g.Model) != nil {
							valid = false
						}
					}
					s.videoModels.mu.Unlock()
				}
			}
		}
		if !valid {
			return fmt.Errorf("服务商不存在、未配置此型号或上游模型及售价尚不可用")
		}
	}
	return nil
}
func (m *Module) registerRouteAdmin(mux *http.ServeMux) {
	m.registerRouteUpstream(mux)
	m.registerModelPricing(mux)
	guard := func(w http.ResponseWriter, r *http.Request) bool {
		u, e := workflowUser(r.Context())
		if e != nil || u.Role != "admin" {
			http.Error(w, "Forbidden", 403)
			return false
		}
		return true
	}
	mux.HandleFunc("GET /api/admin/model-routes", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		videoModels := m.svc.videoRouteModels()
		groups := m.svc.routes.AdminList()
		saved := make([]modelRoute, 0, len(groups))
		for _, g := range groups {
			saved = append(saved, g.Route)
		}
		// textCapabilities：文本分组按运行时规则得到的候选与能力交集（与智能助手同一实现）。
		response.OK(w, map[string]any{"groups": groups, "providers": m.svc.routeProviders(), "imageModels": imageModelNames, "videoModels": videoModels, "textModels": m.svc.textRouteModels(), "textCapabilities": m.svc.textRouteCapabilityMap(saved)})
	})
	m.registerRouteCapabilities(mux, guard)
	save := func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		var g modelRoute
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 32768)).Decode(&g) != nil {
			http.Error(w, "Bad Request", 400)
			return
		}
		g.ID = r.PathValue("id")
		if e := m.svc.validateRoute(&g); e != nil {
			response.Error(w, invalidImageConfiguration(e))
			return
		}
		if e := m.svc.validateRoutePricing(r.Context(), g); e != nil {
			response.Error(w, invalidImageConfiguration(e))
			return
		}
		v, e := m.svc.routes.Save(r.Context(), g)
		if e != nil {
			response.Error(w, invalidImageConfiguration(e))
			return
		}
		response.OK(w, m.svc.routes.AdminView(v))
	}
	mux.HandleFunc("POST /api/admin/model-routes", save)
	mux.HandleFunc("PUT /api/admin/model-routes/{id}", save)
	mux.HandleFunc("DELETE /api/admin/model-routes/{id}", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		var p struct {
			Revision int64 `json:"revision"`
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&p) != nil || p.Revision < 1 {
			http.Error(w, "Bad Request", 400)
			return
		}
		if e := m.svc.routes.Delete(r.Context(), r.PathValue("id"), p.Revision); e != nil {
			response.Error(w, invalidImageConfiguration(e))
			return
		}
		response.OK(w, nil)
	})
	mux.HandleFunc("POST /api/admin/model-routes/{id}/restore", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		var p struct {
			Provider string `json:"provider"`
			Priority int    `json:"priority"`
			Revision int64  `json:"revision"`
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&p) != nil || p.Priority < 1 || p.Priority > 9999 {
			http.Error(w, "Bad Request", 400)
			return
		}
		if e := m.svc.routes.Recover(r.Context(), r.PathValue("id"), p.Provider, p.Priority, p.Revision); e != nil {
			response.Error(w, invalidImageConfiguration(e))
			return
		}
		response.OK(w, nil)
	})
}
