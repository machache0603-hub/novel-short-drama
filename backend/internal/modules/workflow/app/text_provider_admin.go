package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"sync"

	"backend/internal/pkg/response"
)

var deepSeekModels = []string{"deepseek-chat", "deepseek-reasoner"}

type textProviderView struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Base      string   `json:"base"`
	Models    []string `json:"models"`
	Enabled   bool     `json:"enabled"`
	KeyMasked string   `json:"keyMasked"`
}

type textProviderRegistry struct {
	mu           sync.Mutex
	managed      []managedTextProvider
	managedStore *textProviderStore
	models       *modelRegistry
}

func (r *textProviderRegistry) syncModelsLocked() {
	items := make([]managedPlatform, 0, len(r.managed))
	for _, p := range r.managed {
		items = append(items, managedPlatform{ID: p.ID, Name: p.Name, Base: p.Base, Key: p.Key, Models: append([]string{}, p.Models...), Enabled: p.Enabled})
	}
	r.models.SetManagedPlatforms(items)
}

func (r *textProviderRegistry) adminList() []textProviderView {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]textProviderView, 0, len(r.managed))
	for _, p := range r.managed {
		out = append(out, textProviderDTO(p))
	}
	return out
}

func textProviderDTO(p managedTextProvider) textProviderView {
	return textProviderView{ID: p.ID, Name: p.Name, Base: p.Base, Models: append([]string{}, p.Models...), Enabled: p.Enabled, KeyMasked: maskKey(p.Key)}
}

func (r *textProviderRegistry) saveManaged(ctx context.Context, id string, p managedTextProvider) (textProviderView, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	p.Name = strings.TrimSpace(p.Name)
	p.Base = strings.TrimRight(strings.TrimSpace(p.Base), "/")
	p.Key = strings.TrimSpace(p.Key)
	if p.Name == "" || len(p.Name) > 100 || strings.Contains(p.Name, ":") {
		return textProviderView{}, fmt.Errorf("服务商名称不能为空、不能超过 100 个字符且不能包含冒号")
	}
	if validateUserModelBase(p.Base) != nil {
		return textProviderView{}, fmt.Errorf("API 地址必须是公网 HTTPS 地址")
	}
	modelsList := make([]string, 0, len(p.Models))
	seen := map[string]bool{}
	for _, item := range p.Models {
		model := strings.TrimSpace(item)
		if model == "" || len(model) > 120 || seen[model] {
			return textProviderView{}, fmt.Errorf("模型 ID 不能为空且不能重复")
		}
		seen[model] = true
		modelsList = append(modelsList, model)
	}
	if len(modelsList) == 0 {
		return textProviderView{}, fmt.Errorf("请至少填写一个模型 ID")
	}
	p.Models = modelsList
	// Prices are only editable through the validated, revision-checked price API.
	p.Prices = nil
	next := append([]managedTextProvider{}, r.managed...)
	index := -1
	if id != "" {
		index = slices.IndexFunc(next, func(v managedTextProvider) bool { return v.ID == id })
		if index < 0 {
			return textProviderView{}, fmt.Errorf("服务商不存在")
		}
		if p.Key == "" {
			p.Key = next[index].Key
		}
		p.ID = id
		p.Enabled = next[index].Enabled
		p.Prices = next[index].Prices
	} else {
		p.ID = "tp_" + randHex(12)
		p.Enabled = false
	}
	for _, existing := range next {
		if existing.ID != p.ID && strings.EqualFold(existing.Name, p.Name) {
			return textProviderView{}, fmt.Errorf("服务商名称已存在")
		}
	}
	for _, platform := range r.models.Platforms {
		if strings.EqualFold(platform.Name, p.Name) {
			return textProviderView{}, fmt.Errorf("服务商名称与环境配置重复")
		}
	}
	if index < 0 {
		next = append(next, p)
	} else {
		next[index] = p
	}
	if err := r.managedStore.Save(ctx, next); err != nil {
		return textProviderView{}, fmt.Errorf("保存文本服务商失败")
	}
	r.managed = next
	r.syncModelsLocked()
	return textProviderDTO(p), nil
}

func (r *textProviderRegistry) enableManaged(ctx context.Context, id string, enabled bool) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	next := append([]managedTextProvider{}, r.managed...)
	for i := range next {
		if next[i].ID != id {
			continue
		}
		if enabled && strings.TrimSpace(next[i].Key) == "" {
			return fmt.Errorf("请先配置 API Key，再启用服务商")
		}
		next[i].Enabled = enabled
		if err := r.managedStore.Save(ctx, next); err != nil {
			return fmt.Errorf("保存启用状态失败")
		}
		r.managed = next
		r.syncModelsLocked()
		return nil
	}
	return fmt.Errorf("服务商不存在")
}

func (m *Module) registerTextAdminRoutes(mux *http.ServeMux) {
	guard := func(w http.ResponseWriter, r *http.Request) bool {
		u, err := workflowUser(r.Context())
		if err != nil || u.Role != "admin" {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return false
		}
		return true
	}
	mux.HandleFunc("GET /api/admin/text-providers", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		response.OK(w, map[string]any{"list": m.svc.textProviders.adminList(), "models": deepSeekModels})
	})
	save := func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		var p managedTextProvider
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 32768)).Decode(&p) != nil {
			response.Error(w, invalidImageConfiguration(fmt.Errorf("请求格式错误")))
			return
		}
		item, err := m.svc.textProviders.saveManaged(r.Context(), r.PathValue("id"), p)
		if err != nil {
			response.Error(w, invalidImageConfiguration(err))
			return
		}
		response.OK(w, item)
	}
	mux.HandleFunc("POST /api/admin/text-providers", save)
	mux.HandleFunc("PUT /api/admin/text-providers/{id}", save)
	mux.HandleFunc("PUT /api/admin/text-providers/{id}/enabled", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		var p struct {
			Enabled bool `json:"enabled"`
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&p) != nil {
			http.Error(w, "Bad Request", http.StatusBadRequest)
			return
		}
		if err := m.svc.textProviders.enableManaged(r.Context(), r.PathValue("id"), p.Enabled); err != nil {
			response.Error(w, invalidImageConfiguration(err))
			return
		}
		response.OK(w, nil)
	})
}
