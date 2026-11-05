package imageprovider

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"

	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/netguard"
)

// DiscoveredModel is a model returned by an upstream OpenAI-compatible model
// endpoint. Supported is evaluated against the selected image driver.
type DiscoveredModel struct {
	Capabilities *contract.ImageCapabilitiesDTO `json:"capabilities,omitempty"`
	ID           string                         `json:"id"`
	Supported    bool                           `json:"supported"`
	Pricing      *UpstreamPricing               `json:"pricing,omitempty"`
}

// DiscoveryBase normalizes and validates an upstream API root.
func DiscoveryBase(base string) (string, error) {
	base = strings.TrimRight(strings.TrimSpace(base), "/")
	base = strings.TrimSuffix(strings.TrimSuffix(base, "/api/v1"), "/v1")
	u, err := netguard.PublicHTTPSURL(base)
	if err != nil || u.Path != "" || u.RawQuery != "" {
		return "", fmt.Errorf("API 地址须为公网 HTTPS 根地址、/v1 或 /api/v1")
	}
	return base, nil
}

// DiscoverModels fetches /v1/models with the provider credential and keeps
// only unique, bounded model identifiers.
func DiscoverModels(ctx context.Context, client *http.Client, base, key, protocol string) ([]DiscoveredModel, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/v1/models", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("User-Agent", "DreamFactory/1.0")
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("上游模型列表请求失败，请检查地址和网络")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("获取上游模型 HTTP %d，请检查地址、Key 和权限", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, (2<<20)+1))
	if err != nil || len(raw) > 2<<20 {
		return nil, fmt.Errorf("上游模型列表读取失败或过大")
	}
	var payload struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if json.Unmarshal(raw, &payload) != nil || payload.Data == nil {
		return nil, fmt.Errorf("上游未返回 OpenAI 兼容的 data 模型列表")
	}
	out := make([]DiscoveredModel, 0, len(payload.Data))
	seen := map[string]bool{}
	for _, model := range payload.Data {
		if model.ID == "" || len(model.ID) > 256 || seen[model.ID] {
			continue
		}
		seen[model.ID] = true
		out = append(out, DiscoveredModel{ID: model.ID, Supported: slices.Contains(imagegen.Models(protocol), model.ID), Capabilities: imagegen.Capabilities(protocol, model.ID)})
	}
	return out, nil
}
