package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"backend/internal/modules/workflow/providers/ai/transport"
)

// ModelCatalog 只读取上游目录，不发送推理请求、不写配置或产生计费用量。
type ModelCatalog struct{ client *http.Client }

type CatalogModel struct {
	ID   string `json:"id"`
	Name string `json:"name,omitempty"`
}

type CatalogResult struct {
	Models    []CatalogModel `json:"models"`
	Truncated bool           `json:"truncated"`
	Notice    string         `json:"notice,omitempty"`
}

// NewModelCatalog 的默认客户端执行公网拨号校验；注入客户端只用于隔离夹具。
func NewModelCatalog(client *http.Client) *ModelCatalog {
	if client == nil {
		client = transport.PublicOnlyClient(20 * time.Second)
	}
	return &ModelCatalog{client: client}
}

func (c *ModelCatalog) List(ctx context.Context, ep Endpoint) (CatalogResult, error) {
	out := CatalogResult{Models: []CatalogModel{}}
	if err := ep.Settings.Validate(); err != nil {
		return out, fmt.Errorf("模型目录配置无效: %w", err)
	}
	base, err := url.Parse(transport.TrimBase(ep.Base))
	if err != nil || base.Host == "" || base.User != nil || base.RawQuery != "" || base.Fragment != "" || base.Scheme != "https" {
		return out, errors.New("模型目录地址无效")
	}
	if strings.TrimSpace(ep.Key) == "" || strings.ContainsAny(ep.Key, "\r\n") {
		return out, errors.New("请填写有效 API Key")
	}
	// 地址为实际 API 根路径；允许官方根域名或中转站 /api/v1 等前缀，不探测其他协议。
	if base.Path == "" || base.Path == "/" {
		base.Path = "/v1"
	}
	base.Path = strings.TrimRight(base.Path, "/") + "/models"
	protocol := ResolveProtocol(ep)
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	seen, cursors := map[string]bool{}, map[string]bool{}
	cursor := ""
	for page := 0; page < 50; page++ {
		query := url.Values{}
		if protocol == ProtocolMessages {
			query.Set("limit", "100")
		}
		if cursor != "" {
			if protocol == ProtocolMessages {
				query.Set("after_id", cursor)
			} else {
				query.Set("after", cursor)
			}
		}
		base.RawQuery = query.Encode()
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, base.String(), nil)
		if err != nil {
			return out, errors.New("无法构造模型目录请求")
		}
		req.Header = transport.Headers(protocol, ep.Settings.Gateway, ep.Key, false)
		req.Header.Set("Accept", "application/json")
		response, err := c.client.Do(req)
		if err != nil {
			if ctx.Err() != nil {
				return out, fmt.Errorf("读取模型目录已取消: %w", ctx.Err())
			}
			if errors.Is(err, transport.ErrBlockedNetwork) {
				return out, errors.New("该地址解析到了内网或保留地址，已按安全规则拦截。若服务器本机开启了代理的 TUN / fake-ip 模式（域名被解析为 198.18.x.x），请关闭该模式或把这个域名加入 fake-ip 过滤后重试")
			}
			return out, errors.New("无法读取模型列表，请检查地址、网络与协议；也可手动填写模型 ID")
		}
		raw, readErr := io.ReadAll(io.LimitReader(response.Body, (2<<20)+1))
		_ = response.Body.Close()
		if response.StatusCode < 200 || response.StatusCode >= 300 {
			return out, fmt.Errorf("上游模型列表返回 HTTP %d，请检查 Key 权限和接口；不支持列表时可手动填写模型 ID", response.StatusCode)
		}
		if readErr != nil || len(raw) > 2<<20 {
			return out, errors.New("模型列表超过读取限制或读取失败，请缩小上游目录或手动填写型号")
		}
		var data struct {
			Data []struct {
				ID          string `json:"id"`
				DisplayName string `json:"display_name"`
			} `json:"data"`
			HasMore bool   `json:"has_more"`
			LastID  string `json:"last_id"`
		}
		if json.Unmarshal(raw, &data) != nil || data.Data == nil {
			return out, errors.New("上游没有返回标准模型列表，请核对所选协议或手动填写模型 ID")
		}
		for _, item := range data.Data {
			id := strings.TrimSpace(item.ID)
			if id == "" || len(id) > 120 || strings.ContainsAny(id, "\r\n\t") || seen[id] {
				continue
			}
			if len(out.Models) >= 5000 {
				out.Truncated = true
				break
			}
			seen[id] = true
			name := item.DisplayName
			if len(name) > 300 {
				name = ""
			}
			out.Models = append(out.Models, CatalogModel{ID: id, Name: name})
		}
		if out.Truncated || !data.HasMore {
			break
		}
		cursor = data.LastID
		if cursor == "" && len(data.Data) > 0 {
			cursor = data.Data[len(data.Data)-1].ID
		}
		if cursor == "" || cursors[cursor] || page == 49 {
			out.Truncated = true
			break
		}
		cursors[cursor] = true
	}
	if out.Truncated {
		out.Notice = "上游目录尚未读取完整（分页异常或超过 5000 个型号）；可重新获取或手动补充，未自动选择未读取的型号"
	}
	slices.SortFunc(out.Models, func(a, b CatalogModel) int { return strings.Compare(a.ID, b.ID) })
	return out, nil
}
