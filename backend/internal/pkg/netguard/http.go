package netguard

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

var (
	ErrDNS       = errors.New("出站域名解析失败，请检查服务器 DNS 配置")
	ErrNonPublic = errors.New("出站域名指向非公网地址，已阻止访问")
	ErrFakeIP    = errors.New("DNS 返回代理 Fake-IP 虚拟地址，请在根目录 .env 配置 VIDEO_DNS_OVER_HTTPS 后重启后端")
)

// Resolver 由调用方注入 DNS 解析能力，不改变拨号前的公网地址检查。
type Resolver interface {
	LookupIPAddr(context.Context, string) ([]net.IPAddr, error)
}

// PublicHTTPSURL 校验出站地址；不在错误中暴露原始 URL、签名查询参数或凭证。
func PublicHTTPSURL(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Fragment != "" {
		return nil, fmt.Errorf("地址必须是无凭证的公网 HTTPS URL")
	}
	host := strings.ToLower(strings.TrimSuffix(u.Hostname(), "."))
	if host == "localhost" || strings.HasSuffix(host, ".localhost") || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal") {
		return nil, fmt.Errorf("禁止访问本机或内网地址")
	}
	if ip := net.ParseIP(host); ip != nil && !IsPublicIP(ip) {
		return nil, fmt.Errorf("禁止访问本机或内网地址")
	}
	return u, nil
}

// NewPublicHTTPClient 拨号时解析并直连已校验公网 IP，阻断 DNS 重绑定；不使用环境代理。
// 默认不跟随重定向，防止带凭证的 API 请求被转发到其他站点。
func NewPublicHTTPClient(timeout time.Duration, resolvers ...Resolver) *http.Client {
	var resolver Resolver = net.DefaultResolver
	if len(resolvers) > 0 && resolvers[0] != nil {
		resolver = resolvers[0]
	}
	return &http.Client{
		Timeout:       timeout,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		Transport: &http.Transport{
			DialContext:           publicDialContext(resolver, (&net.Dialer{Timeout: 10 * time.Second}).DialContext),
			TLSHandshakeTimeout:   10 * time.Second,
			ResponseHeaderTimeout: 30 * time.Second,
			IdleConnTimeout:       30 * time.Second,
			MaxIdleConns:          4,
			MaxConnsPerHost:       4,
		},
	}
}

func publicDialContext(resolver Resolver, dial func(context.Context, string, string) (net.Conn, error)) func(context.Context, string, string) (net.Conn, error) {
	return func(ctx context.Context, network, address string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(address)
		if err != nil {
			return nil, fmt.Errorf("无效出站地址")
		}
		if _, err := PublicHTTPSURL("https://" + address); err != nil {
			return nil, ErrNonPublic
		}
		var ips []net.IPAddr
		if ip := net.ParseIP(host); ip != nil {
			ips = []net.IPAddr{{IP: ip}}
		} else {
			ips, err = resolver.LookupIPAddr(ctx, host)
			if err != nil {
				return nil, fmt.Errorf("%w: %w", ErrDNS, err)
			}
		}
		var lastErr error
		fakeIP := false
		for _, item := range ips {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			if v4 := item.IP.To4(); v4 != nil && v4[0] == 198 && (v4[1] == 18 || v4[1] == 19) {
				fakeIP = true
			}
			if !IsPublicIP(item.IP) || item.Zone != "" {
				continue
			}
			conn, err := dial(ctx, network, net.JoinHostPort(item.IP.String(), port))
			if err == nil {
				return conn, nil
			}
			// 首个公网 IP 不可达时尝试其余地址；此时尚未发送 HTTP 请求。
			lastErr = err
		}
		if lastErr != nil {
			return nil, lastErr
		}
		if fakeIP {
			return nil, ErrFakeIP
		}
		return nil, ErrNonPublic
	}
}
