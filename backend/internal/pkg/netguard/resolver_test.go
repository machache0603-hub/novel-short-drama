package netguard

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
)

type resolverFunc func(context.Context, string) ([]net.IPAddr, error)

func (f resolverFunc) LookupIPAddr(ctx context.Context, host string) ([]net.IPAddr, error) {
	return f(ctx, host)
}

type transportFunc func(*http.Request) (*http.Response, error)

func (f transportFunc) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func TestHTTPSResolverConfig(t *testing.T) {
	for _, endpoint := range []string{"http://1.1.1.1/dns-query", "https://dns.example.com/query", "https://127.0.0.1/query", "https://198.18.0.42/query", "https://user:secret@1.1.1.1/query", "https://1.1.1.1/query?secret=x", "https://1.1.1.1/query?", "https://1.1.1.1/query#x"} {
		if _, err := NewHTTPSResolver(endpoint); err == nil || strings.Contains(err.Error(), "secret") {
			t.Fatalf("配置未拒绝或泄露: %v", err)
		}
	}
	for _, endpoint := range []string{"", "https://1.1.1.1/dns-query", "https://[2606:4700:4700::1111]/dns-query"} {
		if _, err := NewHTTPSResolver(endpoint); err != nil {
			t.Fatal(err)
		}
	}
}

func testHTTPSResolver(t *testing.T, roundTrip transportFunc) *httpsResolver {
	t.Helper()
	r, err := NewHTTPSResolver("https://1.1.1.1/dns-query")
	if err != nil {
		t.Fatal(err)
	}
	resolver := r.(*httpsResolver)
	resolver.client.Transport = roundTrip
	return resolver
}

func TestHTTPSResolverDualStack(t *testing.T) {
	r := testHTTPSResolver(t, func(req *http.Request) (*http.Response, error) {
		if req.Method != http.MethodGet || req.URL.Host != "1.1.1.1" || req.URL.Query().Get("name") != "api.example.com" || req.Header.Get("Accept") != "application/dns-json" || req.Header.Get("Authorization") != "" || req.Header.Get("Cookie") != "" {
			t.Error("DNS 请求或凭证隔离不符")
		}
		kind := req.URL.Query().Get("type")
		ip := "8.8.8.8"
		if kind == "28" {
			ip = "2606:4700:4700::1111"
		}
		body := fmt.Sprintf(`{"Status":0,"Question":[{"name":"api.example.com.","type":%s}],"Answer":[{"type":%s,"data":%q}]}`, kind, kind, ip)
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	ips, err := r.LookupIPAddr(context.Background(), "api.example.com")
	if err != nil || len(ips) != 2 || ips[0].IP.String() != "8.8.8.8" || ips[1].IP.To4() != nil {
		t.Fatalf("双栈解析错误: %v %v", ips, err)
	}
}

func TestHTTPSResolverRejectsBadResponses(t *testing.T) {
	for _, body := range []string{
		`<html>错误页</html>`, `{}`, `{"Status":3}`, `{"Status":0,"TC":true}`,
		`{"Status":0,"Question":[{"name":"wrong.example","type":1}],"Answer":[{"type":1,"data":"8.8.8.8"}]}`,
		`{"Status":0,"Question":[{"name":"api.example.com","type":1}],"Answer":[{"type":1,"data":"::1"}]}`,
		strings.Repeat("x", (64<<10)+1),
	} {
		r := testHTTPSResolver(t, func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
		})
		if _, err := r.LookupIPAddr(context.Background(), "api.example.com"); err == nil {
			t.Fatal("无效解析结果未拒绝")
		}
	}
	r := testHTTPSResolver(t, func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 503, Body: io.NopCloser(strings.NewReader(""))}, nil
	})
	if _, err := r.LookupIPAddr(context.Background(), "api.example.com"); !errors.Is(err, ErrDNS) {
		t.Fatalf("HTTP 错误未保留 DNS 原因: %v", err)
	}
}

func TestPublicDialResolutionAndFallback(t *testing.T) {
	for _, tt := range []struct {
		name      string
		addresses []string
		want      error
		calls     int
	}{
		{"Fake-IP", []string{"198.18.0.42", "198.19.1.1"}, ErrFakeIP, 0},
		{"保留内网", []string{"127.0.0.1", "10.0.0.1", "169.254.169.254", "::ffff:127.0.0.1"}, ErrNonPublic, 0},
		{"跳过非公网并尝试第二公网", []string{"10.0.0.1", "8.8.8.8", "1.1.1.1"}, nil, 2},
	} {
		t.Run(tt.name, func(t *testing.T) {
			resolver := resolverFunc(func(context.Context, string) ([]net.IPAddr, error) {
				var ips []net.IPAddr
				for _, ip := range tt.addresses {
					ips = append(ips, net.IPAddr{IP: net.ParseIP(ip)})
				}
				return ips, nil
			})
			calls := 0
			dial := publicDialContext(resolver, func(_ context.Context, _ string, addr string) (net.Conn, error) {
				calls++
				if addr == "8.8.8.8:443" {
					return nil, errors.New("不可达")
				}
				if addr != "1.1.1.1:443" {
					t.Fatalf("未固定安全 IP: %s", addr)
				}
				a, b := net.Pipe()
				b.Close()
				return a, nil
			})
			conn, err := dial(context.Background(), "tcp", "api.example.com:443")
			if conn != nil {
				conn.Close()
			}
			if !errors.Is(err, tt.want) || calls != tt.calls {
				t.Fatalf("拨号防护/回落异常: %v, calls=%d", err, calls)
			}
		})
	}
}

func TestHTTPSResolverResultStillBlocksPrivateIP(t *testing.T) {
	r := testHTTPSResolver(t, func(req *http.Request) (*http.Response, error) {
		kind := req.URL.Query().Get("type")
		ip := "127.0.0.1"
		if kind == "28" {
			ip = "::1"
		}
		body := fmt.Sprintf(`{"Status":0,"Question":[{"name":"api.example.com","type":%s}],"Answer":[{"type":%s,"data":%q}]}`, kind, kind, ip)
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	dial := publicDialContext(r, func(context.Context, string, string) (net.Conn, error) {
		t.Fatal("DoH 不能绕过内网保护")
		return nil, nil
	})
	if _, err := dial(context.Background(), "tcp", "api.example.com:443"); !errors.Is(err, ErrNonPublic) {
		t.Fatal(err)
	}
}

func TestHTTPSResolverCancellationAndPartialFamily(t *testing.T) {
	r := testHTTPSResolver(t, func(req *http.Request) (*http.Response, error) {
		if req.URL.Query().Get("type") == "28" {
			return nil, errors.New("IPv6 DNS 查询失败")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"Status":0,"Question":[{"name":"api.example.com","type":1}],"Answer":[{"type":1,"data":"8.8.8.8"}]}`))}, nil
	})
	ips, err := r.LookupIPAddr(context.Background(), "api.example.com")
	if err != nil || len(ips) != 1 {
		t.Fatalf("单地址族失败不应阻断: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := r.LookupIPAddr(ctx, "api.example.com"); !errors.Is(err, context.Canceled) {
		t.Fatalf("取消未透传: %v", err)
	}
}
