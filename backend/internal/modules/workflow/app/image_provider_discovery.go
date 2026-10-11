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
	"time"
)

func (r *imageModelRegistry) discoveryCredentials(id, base, key string) (string, string, error) {
	base, e := imageDiscoveryBase(base)
	if e != nil {
		return "", "", e
	}
	key = strings.TrimSpace(key)
	if id != "" {
		r.mu.Lock()
		defer r.mu.Unlock()
		index := slices.IndexFunc(r.managed, func(p managedImageProvider) bool { return p.ID == id })
		if index < 0 {
			return "", "", fmt.Errorf("服务商不存在")
		}
		if key == "" {
			saved, e := imageDiscoveryBase(r.managed[index].Base)
			if e != nil || saved != base {
				return "", "", fmt.Errorf("API 地址已更改，请填写新地址对应的 Key 后获取模型")
			}
			key = r.managed[index].Key
		}
	}
	if key == "" || strings.ContainsAny(key, "\r\n") {
		return "", "", fmt.Errorf("请填写 API Key")
	}
	return base, key, nil
}
func (m *Module) registerImageDiscovery(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/admin/image-providers/discover", func(w http.ResponseWriter, r *http.Request) {
		u, e := workflowUser(r.Context())
		if e != nil || u.Role != "admin" {
			http.Error(w, "Forbidden", 403)
			return
		}
		var p struct {
			ID       string `json:"id"`
			Base     string `json:"base"`
			Key      string `json:"key"`
			Protocol string `json:"protocol"`
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 32768)).Decode(&p) != nil {
			http.Error(w, "Bad Request", 400)
			return
		}
		if len(imagegen.Models(p.Protocol)) == 0 {
			response.Error(w, invalidImageConfiguration(fmt.Errorf("不支持的图片协议")))
			return
		}
		base, key, e := m.svc.imageModels.discoveryCredentials(p.ID, p.Base, p.Key)
		if e != nil {
			response.Error(w, invalidImageConfiguration(e))
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
		defer cancel()
		models, e := discoverImageModels(ctx, netguard.NewPublicHTTPClient(20*time.Second), base, key, p.Protocol)
		if e != nil {
			response.Error(w, invalidImageConfiguration(e))
			return
		}
		pricingNotice := "该服务商尚无可用的计费查询协议；上游未提供计费信息"
		if p.Protocol == imagegen.ProtocolXuetian {
			priceCtx, priceCancel := context.WithTimeout(r.Context(), 15*time.Second)
			prices, priceErr := discoverImagePricing(priceCtx, netguard.NewPublicHTTPClient(12*time.Second), base)
			priceCancel()
			if priceErr != nil {
				pricingNotice = priceErr.Error() + "；模型列表仍可使用"
			} else {
				pricingNotice = "已同步上游公开计费表。基础价为上游原始数值；币种、分组倍率和最终扣费以上游账单为准，不会自动修改本站售价。"
				for i := range models {
					models[i].Pricing = prices[models[i].ID]
				}
			}
		}
		response.OK(w, map[string]any{"models": models, "pricingNotice": pricingNotice, "fetchedAt": time.Now().UTC().Format(time.RFC3339)})
	})
}
