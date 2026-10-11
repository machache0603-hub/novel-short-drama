package app

import (
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/netguard"
	"backend/internal/pkg/response"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"time"
)

type pricingAccount struct {
	Base, Protocol, Key, Legacy string
	Models                      []string
	Prices                      map[string]modelPrice
}

func (p pricingAccount) revision() string {
	b, _ := json.Marshal(p)
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}
func (s *service) pricingAccount(kind, id string) (pricingAccount, error) {
	if kind == "image" {
		s.imageModels.mu.Lock()
		defer s.imageModels.mu.Unlock()
		for _, p := range s.imageModels.managed {
			if p.ID == id {
				return pricingAccount{p.Base, imagegen.Protocol(p.Protocol), p.Key, p.UnitPrice, p.Models, p.Prices}, nil
			}
		}
	}
	if kind == "video" {
		s.videoModels.mu.Lock()
		defer s.videoModels.mu.Unlock()
		for _, p := range s.videoModels.managed {
			if p.ID == id {
				return pricingAccount{p.Base, "video", p.Key, "", p.Models, p.Prices}, nil
			}
		}
	}
	return pricingAccount{}, fmt.Errorf("服务商不存在")
}

type modelPricingRow struct {
	Model    string                `json:"model"`
	Mode     string                `json:"mode"`
	Upstream *upstreamModelPricing `json:"upstream,omitempty"`
	Price    *modelPrice           `json:"price,omitempty"`
	Notice   string                `json:"notice,omitempty"`
}

func accountPricingRows(ctx context.Context, p pricingAccount) []modelPricingRow {
	base, e := imageDiscoveryBase(p.Base)
	prices := map[string]*upstreamModelPricing{}
	if e == nil {
		prices, e = discoverImagePricing(ctx, netguard.NewPublicHTTPClient(12*time.Second), base)
	}
	rows := []modelPricingRow{}
	for _, model := range p.Models {
		row := modelPricingRow{Model: model, Mode: "unknown", Price: priceForModel(p.Prices, model), Notice: "未获取到上游计费方式，保留现有扣费规则；暂不能设置独立售价"}
		if upstream := prices[model]; upstream != nil {
			row.Upstream = upstream
			switch upstream.Mode {
			case "per_request":
				row.Mode = "per_request"
			case "usage_ratio":
				row.Mode = "per_token"
			}
			if row.Mode != "unknown" {
				row.Notice = "计费方式来自上游公开计费表；上游价格和本站售价独立。"
			}
		} else if p.Protocol == imagegen.ProtocolXuetian && model == "gpt-image-2" {
			row.Mode = "per_request"
			row.Notice = "按次计费（服务商接口文档）；实时计费表未提供该型号，现有每张售价作为初始值。"
		}
		if row.Price == nil && p.Protocol == imagegen.ProtocolXuetian && model == "gpt-image-2" {
			row.Price = &modelPrice{Mode: "per_request", UnitPrice: p.Legacy}
		}
		rows = append(rows, row)
	}
	return rows
}
func (s *service) saveModelPrices(ctx context.Context, kind, id, revision string, prices map[string]modelPrice) error {
	if kind == "image" {
		r := s.imageModels
		r.mu.Lock()
		defer r.mu.Unlock()
		next := append([]managedImageProvider(nil), r.managed...)
		for i, p := range next {
			if p.ID == id {
				old := pricingAccount{p.Base, imagegen.Protocol(p.Protocol), p.Key, p.UnitPrice, p.Models, p.Prices}
				if old.revision() != revision {
					return fmt.Errorf("账号或价格已变更，请重新打开模型价格")
				}
				next[i].Prices = prices
				if e := r.managedStore.Save(ctx, next); e != nil {
					return e
				}
				r.managed = next
				return nil
			}
		}
	} else if kind == "video" {
		r := s.videoModels
		r.mu.Lock()
		defer r.mu.Unlock()
		next := append([]managedVideoProvider(nil), r.managed...)
		for i, p := range next {
			if p.ID == id {
				old := pricingAccount{p.Base, "video", p.Key, "", p.Models, p.Prices}
				if old.revision() != revision {
					return fmt.Errorf("账号或价格已变更，请重新打开模型价格")
				}
				next[i].Prices = prices
				if e := r.managedStore.Save(ctx, next); e != nil {
					return e
				}
				r.managed = next
				return nil
			}
		}
	}
	return fmt.Errorf("服务商不存在")
}
func (m *Module) registerModelPricing(mux *http.ServeMux) {
	handler := func(w http.ResponseWriter, r *http.Request) {
		u, e := workflowUser(r.Context())
		if e != nil || u.Role != "admin" {
			http.Error(w, "Forbidden", 403)
			return
		}
		kind, id := r.PathValue("kind"), r.PathValue("id")
		p, e := m.svc.pricingAccount(kind, id)
		if e != nil {
			response.Error(w, invalidImageConfiguration(e))
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		if r.Method == "GET" {
			response.OK(w, map[string]any{"models": accountPricingRows(ctx, p), "revision": p.revision()})
			return
		}
		var req struct {
			Revision string                `json:"revision"`
			Prices   map[string]modelPrice `json:"prices"`
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 65536)).Decode(&req) != nil {
			http.Error(w, "Bad Request", 400)
			return
		}
		if req.Revision != p.revision() {
			response.Error(w, invalidImageConfiguration(fmt.Errorf("账号或价格已变更，请重新获取")))
			return
		}
		rows := accountPricingRows(ctx, p)
		// Patch only the requested models. Unknown pricing on another model does not block a valid update.
		next := map[string]modelPrice{}
		for model, price := range p.Prices {
			next[model] = price
		}
		for model, price := range req.Prices {
			i := slices.IndexFunc(rows, func(row modelPricingRow) bool { return row.Model == model })
			if i < 0 {
				e = fmt.Errorf("请选择该账号已配置的模型")
			} else {
				e = price.Validate(rows[i].Mode)
			}
			if e != nil {
				response.Error(w, invalidImageConfiguration(e))
				return
			}
			next[model] = price
		}
		if e = m.svc.saveModelPrices(ctx, kind, id, req.Revision, next); e != nil {
			response.Error(w, invalidImageConfiguration(e))
			return
		}
		response.OK(w, map[string]bool{"saved": true})
	}
	mux.HandleFunc("GET /api/admin/model-prices/{kind}/{id}", handler)
	mux.HandleFunc("PUT /api/admin/model-prices/{kind}/{id}", handler)
}
