package imageprovider

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
)

type UpstreamPricing struct {
	Mode            string   `json:"mode"`
	BasePrice       string   `json:"basePrice,omitempty"`
	ModelRatio      string   `json:"modelRatio,omitempty"`
	CompletionRatio string   `json:"completionRatio,omitempty"`
	Groups          []string `json:"groups,omitempty"`
	Source          string   `json:"source"`
}

// This is public upstream base pricing, not the authenticated Key's final bill.
// Do not send a generation credential to the public pricing endpoint.
func DiscoverPricing(ctx context.Context, client *http.Client, base string) (map[string]*UpstreamPricing, error) {
	req, e := http.NewRequestWithContext(ctx, "GET", base+"/api/pricing", nil)
	if e != nil {
		return nil, e
	}
	resp, e := client.Do(req)
	if e != nil {
		return nil, fmt.Errorf("上游公开计费表暂时无法读取")
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("上游未提供可读取的公开计费表（HTTP %d）", resp.StatusCode)
	}
	raw, e := io.ReadAll(io.LimitReader(resp.Body, (2<<20)+1))
	if e != nil || len(raw) > 2<<20 {
		return nil, fmt.Errorf("上游计费表响应无效")
	}
	var payload struct {
		Success bool `json:"success"`
		Data    []struct {
			Model      string      `json:"model_name"`
			Quota      *int        `json:"quota_type"`
			Price      json.Number `json:"model_price"`
			Ratio      json.Number `json:"model_ratio"`
			Completion json.Number `json:"completion_ratio"`
			Groups     []string    `json:"enable_groups"`
		} `json:"data"`
	}
	if json.Unmarshal(raw, &payload) != nil || !payload.Success || payload.Data == nil {
		return nil, fmt.Errorf("上游计费表格式暂不支持")
	}
	out := map[string]*UpstreamPricing{}
	for _, m := range payload.Data {
		if m.Model == "" || m.Quota == nil {
			continue
		}
		p := &UpstreamPricing{Source: base + "/api/pricing", Groups: m.Groups}
		switch *m.Quota {
		case 1:
			p.Mode = "per_request"
			p.BasePrice = m.Price.String()
		case 0:
			p.Mode = "usage_ratio"
			p.ModelRatio = m.Ratio.String()
			p.CompletionRatio = m.Completion.String()
		default:
			p.Mode = "unknown"
		}
		out[m.Model] = p
	}
	return out, nil
}
