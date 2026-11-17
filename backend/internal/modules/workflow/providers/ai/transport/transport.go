// Package transport 提供文本模型调用共用的网络能力：HTTP 客户端与超时、
// 用户自填地址的公网校验与重定向限制、鉴权头、HTTP 状态归类和 SSE 读取。
// 各协议编解码器不重复实现这些逻辑。
package transport

import (
	"backend/internal/modules/workflow/providers/ai/contract"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/netguard"
	"backend/internal/pkg/providerfail"
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"
)

// 平台服务商与用户自填地址的单次请求时限，沿用原有取值。
const (
	ChatTimeout     = 120 * time.Second
	MessagesTimeout = 300 * time.Second
)

// AnthropicVersion 是 Messages 协议请求头的版本，沿用原有取值，保证旧网关兼容。
const AnthropicVersion = "2023-06-01"

// Clients 持有平台与用户两类客户端；用户客户端逐次解析并只连接公网地址。
type Clients struct {
	platformChat, platformMessages *http.Client
	publicChat, publicMessages     *http.Client
}

// NewClients 构造默认客户端集合（构造注入，不使用全局可变状态）。
func NewClients() *Clients {
	return &Clients{
		platformChat:     &http.Client{Timeout: ChatTimeout},
		platformMessages: &http.Client{Timeout: MessagesTimeout},
		publicChat:       PublicOnlyClient(ChatTimeout),
		publicMessages:   PublicOnlyClient(MessagesTimeout),
	}
}

// For 按调用来源和协议选择客户端：Messages 长任务沿用原先 300 秒时限。
func (c *Clients) For(public bool, protocol contract.Protocol) *http.Client {
	switch {
	case public && protocol == contract.ProtocolMessages:
		return c.publicMessages
	case public:
		return c.publicChat
	case protocol == contract.ProtocolMessages:
		return c.platformMessages
	default:
		return c.platformChat
	}
}

// WithClient 用于测试或特殊场景替换某类客户端。
func (c *Clients) WithClient(public bool, protocol contract.Protocol, client *http.Client) *Clients {
	next := *c
	switch {
	case public && protocol == contract.ProtocolMessages:
		next.publicMessages = client
	case public:
		next.publicChat = client
	case protocol == contract.ProtocolMessages:
		next.platformMessages = client
	default:
		next.platformChat = client
	}
	return &next
}

// ErrBlockedNetwork：地址只解析到内网、回环或保留地址（如本机代理 fake-ip 使用的 198.18.0.0/15），拨号被拒绝。
var ErrBlockedNetwork = errors.New("ai endpoint resolves to a blocked network")

// PublicOnlyClient 每次拨号都重新校验解析结果并直接连接已校验的公网 IP，
// 阻断 DNS 重绑定和访问云元数据/内网；只允许同主机 HTTPS 重定向。
func PublicOnlyClient(timeout time.Duration) *http.Client {
	return PublicOnlyClientWithLookup(timeout, net.DefaultResolver.LookupIPAddr)
}

func PublicOnlyClientWithLookup(timeout time.Duration, lookup func(context.Context, string) ([]net.IPAddr, error)) *http.Client {
	transport := &http.Transport{
		Proxy: nil,
		DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(address)
			if err != nil {
				return nil, fmt.Errorf("invalid ai endpoint: %w", err)
			}
			ips, err := lookup(ctx, host)
			if err != nil {
				return nil, fmt.Errorf("resolve ai endpoint: %w", err)
			}
			for _, item := range ips {
				if netguard.IsPublicIP(item.IP) {
					return (&net.Dialer{Timeout: 10 * time.Second}).DialContext(ctx, network, net.JoinHostPort(item.IP.String(), port))
				}
			}
			return nil, ErrBlockedNetwork
		},
		TLSHandshakeTimeout: 10 * time.Second,
	}
	return &http.Client{
		Timeout:   timeout,
		Transport: transport,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 || req.URL.Scheme != "https" || len(via) == 0 ||
				req.URL.User != nil || !strings.EqualFold(req.URL.Host, via[0].URL.Host) {
				return fmt.Errorf("blocked ai endpoint redirect")
			}
			return nil
		},
	}
}

// Headers 返回鉴权与协议头。Messages 在 Sub2API 预设下使用 Bearer（其文档以 ANTHROPIC_AUTH_TOKEN 接入），
// 标准与 New API 使用 x-api-key；OpenAI 系协议统一 Bearer。
func Headers(protocol contract.Protocol, gateway contract.Gateway, key string, stream bool) http.Header {
	h := http.Header{}
	h.Set("Content-Type", "application/json")
	if stream {
		h.Set("Accept", "text/event-stream")
	}
	if protocol == contract.ProtocolMessages {
		h.Set("anthropic-version", AnthropicVersion)
		if gateway == contract.GatewaySub2API {
			h.Set("Authorization", "Bearer "+key)
		} else {
			h.Set("x-api-key", key)
		}
		return h
	}
	h.Set("Authorization", "Bearer "+key)
	return h
}

// Post 发送请求；网络错误归类为可重试的连接失败，非 2xx 由 Status 归类。
func Post(ctx context.Context, client *http.Client, url string, header http.Header, body []byte) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("build ai request: %w", err)
	}
	req.Header = header
	resp, err := client.Do(req)
	if err != nil {
		return nil, providerfail.Network(err, true)
	}
	if err = Status(ctx, resp.StatusCode); err != nil {
		_ = resp.Body.Close()
		return nil, err
	}
	return resp, nil
}

// Status 归类上游 HTTP 状态：明确拒绝（未受理）的状态上报为不计费，其余错误保留待核对。
// 原始状态只进入私有诊断，对外错误使用站内文案。
func Status(ctx context.Context, status int) error {
	if status >= 200 && status < 300 {
		return nil
	}
	switch status {
	case 400, 401, 403, 404, 405, 413, 415, 422, 429:
		if err := meter.Report(ctx, "", "failed", meter.Billing{Status: "not_billed"}, meter.TokenUsage{}); err != nil {
			return err
		}
	}
	return providerfail.HTTP(status, true)
}

// ReadAll 读取普通响应体，限制大小。
func ReadAll(body io.Reader, limit int64) ([]byte, error) {
	raw, err := io.ReadAll(io.LimitReader(body, limit))
	if err != nil {
		return nil, fmt.Errorf("read ai response: %w", err)
	}
	return raw, nil
}

// SSE 逐个事件回调 (event 名, data)。data 为多行 data: 拼接结果；返回 false 停止读取。
func SSE(body io.Reader, limit int64, handle func(event, data string) (bool, error)) error {
	scanner := bufio.NewScanner(io.LimitReader(body, limit))
	scanner.Buffer(make([]byte, 4096), 1<<20)
	var event string
	var data []string
	flush := func() (bool, error) {
		if len(data) == 0 {
			event = ""
			return true, nil
		}
		raw := strings.Join(data, "\n")
		name := event
		data, event = nil, ""
		return handle(name, raw)
	}
	for scanner.Scan() {
		line := scanner.Text()
		switch {
		case line == "":
			more, err := flush()
			if err != nil || !more {
				return err
			}
		case strings.HasPrefix(line, "event:"):
			event = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
		case strings.HasPrefix(line, "data:"):
			data = append(data, strings.TrimSpace(strings.TrimPrefix(line, "data:")))
		}
	}
	if err := scanner.Err(); err != nil {
		return fmt.Errorf("read ai stream: %w", err)
	}
	_, err := flush()
	return err
}

// TrimBase 规范化服务商地址：去掉首尾空白与末尾斜杠。
func TrimBase(base string) string { return strings.TrimRight(strings.TrimSpace(base), "/") }

// MessagesURL 沿用原有规则：Anthropic 地址可以带或不带 /v1，统一拼接 /v1/messages。
func MessagesURL(base string) string {
	return strings.TrimSuffix(TrimBase(base), "/v1") + "/v1/messages"
}
