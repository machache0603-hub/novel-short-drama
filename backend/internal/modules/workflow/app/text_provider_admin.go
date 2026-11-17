package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"sync"

	"backend/internal/modules/workflow/providers/ai"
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
	// 服务商默认的系列/协议/网关与按型号覆盖；未配置时保持原有按地址推断的调用方式。
	Settings               ai.Settings                     `json:"settings"`
	ModelSettings          map[string]ai.Settings          `json:"modelSettings,omitempty"`
	ExecutionSettings      ai.ExecutionSettings            `json:"executionSettings"`
	ModelExecutionSettings map[string]ai.ExecutionSettings `json:"modelExecutionSettings,omitempty"`
	// 每个型号实际生效的协议与能力（含默认推断），供后台展示核对。
	Effective map[string]textModelEffective `json:"effective,omitempty"`
}

type textModelEffective struct {
	Family   ai.Family   `json:"family"`
	Protocol ai.Protocol `json:"protocol"`
	Tools    bool        `json:"tools"`
	Vision   bool        `json:"vision"`
	Error    string      `json:"error,omitempty"`
}

// validateTextSettings 校验服务商默认与型号覆盖；型号覆盖只能针对已填写的模型 ID。
func validateTextSettings(p managedTextProvider) error {
	if err := p.ExecutionSettings.Validate(); err != nil {
		return err
	}
	for model, settings := range p.ModelExecutionSettings {
		if !slices.Contains(p.Models, model) {
			return fmt.Errorf("执行设置型号 %s 不在模型列表中", model)
		}
		if err := settings.Validate(); err != nil {
			return fmt.Errorf("%s：%w", model, err)
		}
	}
	for _, model := range p.Models {
		execution := p.EffectiveExecutionSettings(model)
		protocol := ai.ResolveProtocol(ai.Endpoint{Base: p.Base, Model: model, Settings: p.EffectiveSettings(model)})
		if execution.OutputTokenParameter != "" && !slices.Contains(ai.OutputTokenParametersFor(protocol), execution.OutputTokenParameter) {
			return fmt.Errorf("%s：该协议不支持输出上限参数 %s", model, execution.OutputTokenParameter)
		}
	}
	if err := p.Settings.Validate(); err != nil {
		return err
	}
	for model, settings := range p.ModelSettings {
		if !slices.Contains(p.Models, model) {
			return fmt.Errorf("型号配置 %s 不在模型 ID 列表中", model)
		}
		if err := p.EffectiveSettings(model).Validate(); err != nil {
			return fmt.Errorf("%s：%w", model, err)
		}
		_ = settings
	}
	return nil
}

type textProviderRegistry struct {
	catalog      *ai.ModelCatalog
	mu           sync.Mutex
	managed      []managedTextProvider
	managedStore *textProviderStore
	models       *modelRegistry
}

func (r *textProviderRegistry) syncModelsLocked() {
	items := make([]managedPlatform, 0, len(r.managed))
	for i := range r.managed {
		p := &r.managed[i]
		if p.ModelExecutionSettings == nil {
			p.ModelExecutionSettings = map[string]ai.ExecutionSettings{}
		}
		for model := range p.Prices {
			p.ModelExecutionSettings[model] = p.EffectiveExecutionSettings(model)
		}
		items = append(items, managedPlatform{ID: p.ID, Name: p.Name, Base: p.Base, Key: p.Key, Models: append([]string{}, p.Models...), Enabled: p.Enabled, Settings: p.Settings, ModelSettings: p.ModelSettings, ExecutionSettings: p.ExecutionSettings, ModelExecutionSettings: p.ModelExecutionSettings})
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
	view := textProviderView{ID: p.ID, Name: p.Name, Base: p.Base, Models: append([]string{}, p.Models...), Enabled: p.Enabled, KeyMasked: maskKey(p.Key), Settings: p.Settings, ModelSettings: p.ModelSettings, Effective: map[string]textModelEffective{}}
	view.ExecutionSettings, view.ModelExecutionSettings = p.ExecutionSettings, p.ModelExecutionSettings
	registry := ai.NewDefaultRegistry()
	for _, model := range p.Models {
		ep := ai.Endpoint{Base: p.Base, Model: model, Settings: p.EffectiveSettings(model)}
		effective := textModelEffective{Family: ai.ResolveFamily(ep), Protocol: ai.ResolveProtocol(ep)}
		// 与分组能力相同：除配置字段外，再按实际系列适配与协议编码校验一次（不发网络请求）。
		if provider, err := registry.Provider(ep); err != nil {
			effective.Error = err.Error()
		} else if err = provider.Check(); err != nil {
			effective.Error = err.Error()
		} else {
			caps := provider.Capabilities()
			effective.Tools, effective.Vision = caps.Tools, caps.Vision
		}
		view.Effective[model] = effective
		if execution := p.EffectiveExecutionSettings(model); execution.SupportsTools != nil && !*execution.SupportsTools {
			effective.Tools = false
			view.Effective[model] = effective
		}
	}
	return view
}

func (r *textProviderRegistry) saveManaged(ctx context.Context, id string, p managedTextProvider) (textProviderView, error) {
	if err := rejectExternalPricePlans(p.Prices); err != nil {
		return textProviderView{}, err
	}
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
	for model := range p.ModelSettings {
		if !seen[model] {
			delete(p.ModelSettings, model)
		}
	}
	for model := range p.ModelExecutionSettings {
		if !seen[model] {
			delete(p.ModelExecutionSettings, model)
		}
	}
	if err := validateTextSettings(p); err != nil {
		return textProviderView{}, err
	}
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
		if p.ModelExecutionSettings == nil {
			p.ModelExecutionSettings = next[index].ModelExecutionSettings
		}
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
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&p) != nil {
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
