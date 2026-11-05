package app

import (
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/netguard"
	"backend/internal/pkg/response"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"sync"
)

type imageProviderView struct {
	Protocol   string   `json:"protocol"`
	UnitPrice  string   `json:"unitPrice,omitempty"`
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Base       string   `json:"base"`
	PublicBase string   `json:"publicBase"`
	Models     []string `json:"models"`
	Enabled    bool     `json:"enabled"`
	KeyMasked  string   `json:"keyMasked"`
}

func imageProviderDTO(p managedImageProvider) imageProviderView {
	return imageProviderView{Protocol: imagegen.Protocol(p.Protocol), UnitPrice: p.UnitPrice, ID: p.ID, Name: p.Name, Base: p.Base, PublicBase: p.PublicBase, Models: append([]string{}, p.Models...), Enabled: p.Enabled, KeyMasked: maskKey(p.Key)}
}
func (r *imageModelRegistry) adminList() []imageProviderView {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []imageProviderView{}
	for _, p := range r.managed {
		out = append(out, imageProviderDTO(p))
	}
	return out
}
func (r *imageModelRegistry) saveManaged(ctx context.Context, id string, p managedImageProvider) (imageProviderView, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	p.Protocol = imagegen.Protocol(p.Protocol)
	p.UnitPrice = strings.TrimSpace(p.UnitPrice)
	if p.Protocol == imagegen.ProtocolXuetian && p.UnitPrice == "" {
		p.UnitPrice = "0.03"
	}
	if p.Protocol != imagegen.ProtocolXuetian {
		p.UnitPrice = ""
	}
	p.Name = strings.TrimSpace(p.Name)
	p.Base = strings.TrimSpace(p.Base)
	p.PublicBase = strings.TrimRight(strings.TrimSpace(p.PublicBase), "/")
	p.Key = strings.TrimSpace(p.Key)
	if p.Name == "" || len(p.Name) > 100 || len(p.Models) == 0 {
		return imageProviderView{}, fmt.Errorf("请填写名称并选择至少一个模型")
	}
	if p.PublicBase != "" {
		u, err := netguard.PublicHTTPSURL(p.PublicBase)
		if err != nil || u.Path != "" || u.RawQuery != "" {
			return imageProviderView{}, fmt.Errorf("素材公网地址必须是本项目的 HTTPS 站点根地址")
		}
	}
	next := append([]managedImageProvider{}, r.managed...)
	index := -1
	if id != "" {
		index = slices.IndexFunc(next, func(v managedImageProvider) bool { return v.ID == id })
		if index < 0 {
			return imageProviderView{}, fmt.Errorf("服务商不存在")
		}
		if p.Key == "" {
			p.Key = next[index].Key
		}
		p.ID = id
		p.Enabled = next[index].Enabled
		p.Prices = next[index].Prices
	} else {
		p.ID = "ip_" + randHex(12)
		p.Enabled = false
		p.Prices = nil
	}
	seen := map[string]bool{}
	for _, model := range p.Models {
		if seen[model] || !slices.Contains(imagegen.Models(p.Protocol), model) {
			return imageProviderView{}, fmt.Errorf("存在重复或不支持的模型")
		}
		seen[model] = true
		if _, err := imagegen.NewGenerator(p.Protocol, p.Base, p.Key, p.UnitPrice); err != nil {
			return imageProviderView{}, err
		}
	}
	if index < 0 {
		next = append(next, p)
	} else {
		next[index] = p
	}
	if err := r.managedStore.Save(ctx, next); err != nil {
		return imageProviderView{}, fmt.Errorf("保存服务商失败")
	}
	r.managed = next
	return imageProviderDTO(p), nil
}
func (r *imageModelRegistry) enableManaged(ctx context.Context, id string, enabled bool) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	next := append([]managedImageProvider{}, r.managed...)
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
func (m *Module) registerImageAdminRoutes(mux *http.ServeMux) {
	m.registerImageDiscovery(mux)
	guard := func(w http.ResponseWriter, r *http.Request) bool {
		u, err := workflowUser(r.Context())
		if err != nil || u.Role != "admin" {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return false
		}
		return true
	}
	mux.HandleFunc("GET /api/admin/image-providers", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		response.OK(w, map[string]any{"list": m.svc.imageModels.adminList(), "models": imageModelNames, "modelsByProtocol": map[string][]string{imagegen.ProtocolTasks: imagegen.Models(imagegen.ProtocolTasks), imagegen.ProtocolXuetian: imagegen.Models(imagegen.ProtocolXuetian)}})
	})
	save := func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		var p managedImageProvider
		d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32768))
		if d.Decode(&p) != nil {
			response.Error(w, invalidImageConfiguration(fmt.Errorf("请求格式错误")))
			return
		}
		item, err := m.svc.imageModels.saveManaged(r.Context(), r.PathValue("id"), p)
		if err != nil {
			response.Error(w, invalidImageConfiguration(err))
			return
		}
		response.OK(w, item)
	}
	mux.HandleFunc("POST /api/admin/image-providers", save)
	mux.HandleFunc("PUT /api/admin/image-providers/{id}", save)
	mux.HandleFunc("PUT /api/admin/image-providers/{id}/enabled", func(w http.ResponseWriter, r *http.Request) {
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
		if err := m.svc.imageModels.enableManaged(r.Context(), r.PathValue("id"), p.Enabled); err != nil {
			response.Error(w, invalidImageConfiguration(err))
			return
		}
		response.OK(w, nil)
	})
}

var imageModelNames = imagegen.Models(imagegen.ProtocolTasks)

type imageModelRegistry struct {
	mu           sync.Mutex
	managed      []managedImageProvider
	managedStore *imageProviderStore
}

func (r *imageModelRegistry) resolve(ref string) (managedImageProvider, string, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, p := range r.managed {
		if p.Enabled {
			for _, model := range p.Models {
				if ref == "managed-image:"+p.ID+":"+model {
					return p, model, nil
				}
			}
		}
	}
	return managedImageProvider{}, "", ErrImageModelUnavailable
}
