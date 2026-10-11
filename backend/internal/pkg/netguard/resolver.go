package netguard

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type httpsResolver struct {
	endpoint *url.URL
	client   *http.Client
}

// NewHTTPSResolver 使用管理员指定的 DNS JSON HTTPS 服务。留空沿用系统 DNS。
// 端点必须使用公网 IP，避免解析 DoH 服务自身时再次进入 Fake-IP；TLS 证书照常验证。
func NewHTTPSResolver(endpoint string) (Resolver, error) {
	if strings.TrimSpace(endpoint) == "" {
		return net.DefaultResolver, nil
	}
	u, err := PublicHTTPSURL(strings.TrimSpace(endpoint))
	if err != nil || net.ParseIP(u.Hostname()) == nil || u.RawQuery != "" || u.ForceQuery {
		return nil, fmt.Errorf("VIDEO_DNS_OVER_HTTPS 必须是无凭证、无查询参数、以公网 IP 为主机的 HTTPS DNS JSON 地址")
	}
	return &httpsResolver{endpoint: u, client: NewPublicHTTPClient(10 * time.Second)}, nil
}

func (r *httpsResolver) LookupIPAddr(ctx context.Context, host string) ([]net.IPAddr, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if ip := net.ParseIP(host); ip != nil {
		return []net.IPAddr{{IP: ip}}, ctx.Err()
	}
	// A / AAAA 并行查询，单个地址族失败不阻断另一个可用地址族。
	type result struct {
		ips []net.IPAddr
		err error
	}
	results := make(chan result, 2)
	for _, kind := range []int{1, 28} {
		go func() {
			ips, err := r.lookup(ctx, host, kind)
			results <- result{ips, err}
		}()
	}
	var ips []net.IPAddr
	var lookupErr error
	for range 2 {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case res := <-results:
			ips = append(ips, res.ips...)
			if res.err != nil {
				lookupErr = res.err
			}
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if len(ips) == 0 {
		if lookupErr != nil {
			return nil, lookupErr
		}
		return nil, ErrDNS
	}
	// 优先 IPv4，避免无 IPv6 出口的服务器先等待连接超时。
	var ordered []net.IPAddr
	for _, ipv4 := range []bool{true, false} {
		for _, ip := range ips {
			if (ip.IP.To4() != nil) == ipv4 {
				ordered = append(ordered, ip)
			}
		}
	}
	return ordered, nil
}

func (r *httpsResolver) lookup(ctx context.Context, host string, kind int) ([]net.IPAddr, error) {
	u := *r.endpoint
	q := url.Values{"name": {host}, "type": {fmt.Sprint(kind)}}
	u.RawQuery = q.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, ErrDNS
	}
	req.Header.Set("Accept", "application/dns-json")
	resp, err := r.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrDNS, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, ErrDNS
	}
	const maxResponse = 64 << 10
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxResponse+1))
	if err != nil || len(body) > maxResponse {
		return nil, ErrDNS
	}
	var data struct {
		Status   *int
		TC       bool
		Question []struct {
			Name string
			Type int
		}
		Answer []struct {
			Type int
			Data string
		}
	}
	if json.Unmarshal(body, &data) != nil || data.Status == nil || *data.Status != 0 || data.TC || len(data.Question) != 1 || data.Question[0].Type != kind || !strings.EqualFold(strings.TrimSuffix(data.Question[0].Name, "."), strings.TrimSuffix(host, ".")) {
		return nil, ErrDNS
	}
	var ips []net.IPAddr
	for _, answer := range data.Answer {
		ip := net.ParseIP(answer.Data)
		if answer.Type == kind && ip != nil && ((kind == 1) == (ip.To4() != nil)) {
			ips = append(ips, net.IPAddr{IP: ip})
		}
	}
	// 拨号时仍对每个结果检查公网属性，不信任 DNS 响应中的内网/保留地址。
	return ips, nil
}
