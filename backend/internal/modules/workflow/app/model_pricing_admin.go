package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/modules/workflow/providers/ai"
	"backend/internal/pkg/netguard"
	"backend/internal/pkg/response"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strings"
	"time"
)

type pricingAccount struct {
	Base, Protocol, Key, Legacy string
	Models                      []string
	Prices                      map[string]modelPrice
	Catalog                     []contract.CatalogVideoModel
	SyncedAt                    string
}

func (p pricingAccount) revision() string {
	b, _ := json.Marshal(p)
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}
func (s *service) pricingAccount(kind, id string) (pricingAccount, error) {
	if kind == "text" && s.textProviders != nil {
		s.textProviders.mu.Lock()
		defer s.textProviders.mu.Unlock()
		for _, p := range s.textProviders.managed {
			if p.ID == id {
				return pricingAccount{p.Base, "text", p.Key, "", p.Models, p.Prices, nil, ""}, nil
			}
		}
	}
	if kind == "image" {
		s.imageModels.mu.Lock()
		defer s.imageModels.mu.Unlock()
		for _, p := range s.imageModels.managed {
			if p.ID == id {
				return pricingAccount{p.Base, imagegen.Protocol(p.Protocol), p.Key, p.UnitPrice, p.Models, p.Prices, nil, ""}, nil
			}
		}
	}
	if kind == "video" {
		s.videoModels.mu.Lock()
		defer s.videoModels.mu.Unlock()
		for _, p := range s.videoModels.managed {
			if p.ID == id {
				return pricingAccount{p.Base, p.Protocol, p.Key, "", p.Models, p.Prices, p.Catalog, p.SyncedAt}, nil
			}
		}
	}
	return pricingAccount{}, fmt.Errorf("服务商不存在")
}

type modelPricingRow struct {
	TextOutput        *textOutputDefaults     `json:"textOutput,omitempty"`
	BillingModes      []string                `json:"billingModes,omitempty"`
	UpstreamReference *upstreamPriceReference `json:"upstreamReference"`
	Resolutions       []string                `json:"resolutions,omitempty"`
	Model             string                  `json:"model"`
	Mode              string                  `json:"mode"`
	Upstream          *upstreamModelPricing   `json:"upstream,omitempty"`
	Price             *modelPrice             `json:"price,omitempty"`
	Notice            string                  `json:"notice,omitempty"`
}

type textOutputDefaults struct {
	DefaultMaxTokens int      `json:"defaultMaxTokens"`
	Parameters       []string `json:"parameters"`
}

func textModelOutputDefaults(base string, fallback int) *textOutputDefaults {
	return &textOutputDefaults{DefaultMaxTokens: ai.DefaultOutputTokenSettings(base, fallback).MaxTokens, Parameters: ai.OutputTokenParameters(base)}
}

// textProviderOutputDefaults 按该型号实际配置的协议给出输出上限默认值与可选字段（报价与请求同一规则）。
func (s *service) textProviderOutputDefaults(id, model string, fallback int) *textOutputDefaults {
	if s.textProviders != nil {
		s.textProviders.mu.Lock()
		defer s.textProviders.mu.Unlock()
		for _, p := range s.textProviders.managed {
			if p.ID == id {
				protocol := ai.ResolveProtocol(ai.Endpoint{Base: p.Base, Settings: p.EffectiveSettings(model)})
				return &textOutputDefaults{DefaultMaxTokens: ai.DefaultOutputTokenSettingsFor(protocol, fallback).MaxTokens, Parameters: ai.OutputTokenParametersFor(protocol)}
			}
		}
	}
	return textModelOutputDefaults("", fallback)
}

func (s *service) saveModelPrices(ctx context.Context, kind, id, revision string, prices map[string]modelPrice) error {
	if err := rejectExternalPricePlans(prices); err != nil {
		return err
	}
	if kind == "text" && s.textProviders != nil {
		r := s.textProviders
		r.mu.Lock()
		defer r.mu.Unlock()
		next := append([]managedTextProvider(nil), r.managed...)
		for i, p := range next {
			if p.ID == id {
				old := pricingAccount{p.Base, "text", p.Key, "", p.Models, p.Prices, nil, ""}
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
	if kind == "image" {
		r := s.imageModels
		r.mu.Lock()
		defer r.mu.Unlock()
		next := append([]managedImageProvider(nil), r.managed...)
		for i, p := range next {
			if p.ID == id {
				old := pricingAccount{p.Base, imagegen.Protocol(p.Protocol), p.Key, p.UnitPrice, p.Models, p.Prices, nil, ""}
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
				old := pricingAccount{p.Base, p.Protocol, p.Key, "", p.Models, p.Prices, p.Catalog, p.SyncedAt}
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

// Plan 只能来自已发布版本在运行时的注入；旧可变配置接口不得伪造版本与语义。
func rejectExternalPricePlans(prices map[string]modelPrice) error {
	for _, price := range prices {
		if price.Plan != nil {
			return fmt.Errorf("请在统一计价工作台保存草稿并发布，服务商旧价格接口不接收价格版本快照")
		}
	}
	return nil
}
func (m *Module) registerModelPricing(mux *http.ServeMux) {
	m.registerUpstreamCatalog(mux)
	m.registerModelPricingUsing(mux, func(ctx context.Context, p pricingAccount) map[string]*upstreamPriceReference {
		var resolver netguard.Resolver
		if m.svc.videoModels != nil {
			resolver = m.svc.videoModels.resolver
		}
		return liveAccountPricingReferences(ctx, p, resolver)
	})
}

func (m *Module) registerModelPricingUsing(mux *http.ServeMux, fetchReferences pricingReferencesFetcher) {
	mux.HandleFunc("GET /api/admin/model-prices/{kind}/{id}/references", func(w http.ResponseWriter, r *http.Request) {
		user, err := workflowUser(r.Context())
		if err != nil || user.Role != "admin" {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return
		}
		account, err := m.svc.pricingAccount(r.PathValue("kind"), r.PathValue("id"))
		if err != nil {
			response.Error(w, invalidModelPricing(err))
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		references := fetchReferences(ctx, account)
		w.Header().Set("Cache-Control", "no-store")
		response.OK(w, map[string]any{"references": references, "fetchedAt": time.Now().UTC().Format(time.RFC3339)})
	})
	handler := func(w http.ResponseWriter, r *http.Request) {
		u, e := workflowUser(r.Context())
		if e != nil || u.Role != "admin" {
			http.Error(w, "Forbidden", 403)
			return
		}
		kind, id := r.PathValue("kind"), r.PathValue("id")
		p, e := m.svc.pricingAccount(kind, id)
		if e != nil {
			response.Error(w, invalidModelPricing(e))
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		if r.Method == "GET" {
			rows := accountPricingRows(ctx, p)
			if kind == "text" {
				for i := range rows {
					rows[i].TextOutput = m.svc.textProviderOutputDefaults(id, rows[i].Model, m.svc.textMaxOutputTokens)
				}
			}
			response.OK(w, map[string]any{"models": rows, "revision": p.revision()})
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
			response.Error(w, invalidModelPricing(fmt.Errorf("账号或价格已变更，请重新获取")))
			return
		}
		// Validate only the models being changed, so an unrelated, unpriced
		// model cannot introduce an upstream dependency into this save.
		validationAccount := p
		validationAccount.Models = nil
		for model := range req.Prices {
			if slices.Contains(p.Models, model) {
				validationAccount.Models = append(validationAccount.Models, model)
			}
		}
		rows := accountPricingRows(ctx, validationAccount)
		if kind == "text" {
			for i := range rows {
				rows[i].TextOutput = m.svc.textProviderOutputDefaults(id, rows[i].Model, 0)
			}
		}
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
				price = removeUnchangedObsoleteResolutionPrices(price, p.Prices[model], rows[i].Resolutions)
				e = validateModelPricingRow(price, rows[i])
			}
			if e != nil {
				response.Error(w, invalidModelPricing(fmt.Errorf("型号 %q：%w", model, e)))
				return
			}
			next[model] = price
		}
		if e = m.svc.saveModelPrices(ctx, kind, id, req.Revision, next); e != nil {
			response.Error(w, invalidModelPricing(e))
			return
		}
		response.OK(w, map[string]bool{"saved": true})
	}
	mux.HandleFunc("GET /api/admin/model-prices/{kind}/{id}", handler)
	mux.HandleFunc("PUT /api/admin/model-prices/{kind}/{id}", handler)
}

// An already-open editor can carry invisible resolution prices from its saved
// draft. Only remove obsolete keys whose values exactly match persisted data;
// new/changed unsupported keys must fail validation. Called only for an explicit
// model update after checking the account revision, never from GET or execution.
func removeUnchangedObsoleteResolutionPrices(price, saved modelPrice, resolutions []string) modelPrice {
	price.ResolutionPrices = maps.Clone(price.ResolutionPrices)
	for resolution, value := range price.ResolutionPrices {
		if !slices.Contains(resolutions, resolution) {
			if previous, exists := saved.ResolutionPrices[resolution]; exists && previous == value {
				delete(price.ResolutionPrices, resolution)
			}
		}
	}
	return price
}

func validateModelPricingRow(price modelPrice, row modelPricingRow) error {
	if price.MaxOutputTokens != 0 || price.OutputTokenParameter != "" {
		if row.TextOutput == nil {
			return fmt.Errorf("输出 Token 设置仅适用于文本模型")
		}
		if price.OutputTokenParameter != "" && !slices.Contains(row.TextOutput.Parameters, price.OutputTokenParameter) {
			return fmt.Errorf("该文本协议不支持所配置的输出上限参数")
		}
	}
	if len(row.BillingModes) > 0 {
		if !slices.Contains(row.BillingModes, price.Mode) {
			return fmt.Errorf("请选择该模型支持的本站计费方式")
		}
		if price.Mode == "per_token" {
			// Resolution tiers apply to both flat and time-based media tariffs.
			row.Resolutions = nil
		}
		row.Mode = price.Mode
	}
	if price.Mode != row.Mode {
		return price.Validate(row.Mode)
	}
	// Check the current catalog's exact shape before numeric validation so a
	// missing field and a hidden, obsolete field have distinct actionable errors.
	if err := validateResolutionPrices(price, row.Resolutions); err != nil {
		return err
	}
	for _, resolution := range row.Resolutions {
		if err := (modelPrice{Mode: price.Mode, UnitPrice: price.ResolutionPrices[resolution]}).Validate(row.Mode); err != nil {
			return fmt.Errorf("分辨率 %s 的售价无效：%w", resolution, err)
		}
	}
	return price.Validate(row.Mode)
}

func validateResolutionPrices(price modelPrice, resolutions []string) error {
	var missing, extra []string
	for _, resolution := range resolutions {
		if value, ok := price.ResolutionPrices[resolution]; !ok || strings.TrimSpace(value) == "" {
			missing = append(missing, resolution)
		}
	}
	for resolution := range price.ResolutionPrices {
		if !slices.Contains(resolutions, resolution) {
			extra = append(extra, resolution)
		}
	}
	slices.Sort(extra)
	var problems []string
	if len(missing) > 0 {
		problems = append(problems, "缺少分辨率价格："+strings.Join(missing, "、"))
	}
	if len(extra) > 0 {
		problems = append(problems, "当前不支持的分辨率价格："+strings.Join(extra, "、")+"，请按当前分辨率重新填写")
	}
	if len(problems) > 0 {
		return fmt.Errorf("%s", strings.Join(problems, "；"))
	}
	return nil
}
