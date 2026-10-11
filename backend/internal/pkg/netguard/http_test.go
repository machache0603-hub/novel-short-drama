package netguard

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestPublicHTTPSURL(t *testing.T) {
	for _, raw := range []string{
		"http://example.com", "https://", "https://user:secret@example.com", "https://127.0.0.1", "https://[::1]", "https://[::ffff:127.0.0.1]", "https://10.0.0.1", "https://169.254.169.254", "https://localhost.", "https://abc.localhost", "https://abc.internal", "https://abc.local", "file:///tmp/file", "https://example.com#fragment",
	} {
		if _, err := PublicHTTPSURL(raw); err == nil || strings.Contains(err.Error(), "secret") {
			t.Errorf("不安全 URL 被接受或泄露凭证: %s", raw)
		}
	}
	for _, raw := range []string{"https://example.com", "https://cdn.example.com/a.mp4?signature=private", "https://8.8.8.8"} {
		if _, err := PublicHTTPSURL(raw); err != nil {
			t.Errorf("公网 URL 不应拒绝: %v", err)
		}
	}
}

func TestPublicClientBlocksPrivateDial(t *testing.T) {
	c := NewPublicHTTPClient(time.Second)
	transport := c.Transport.(*http.Transport)
	defer transport.CloseIdleConnections()
	if transport.Proxy != nil {
		t.Fatal("不应使用环境代理绕过公网检查")
	}
	for _, addr := range []string{"127.0.0.1:443", "[::1]:443", "169.254.169.254:80", "bad-address"} {
		conn, err := transport.DialContext(context.Background(), "tcp", addr)
		if conn != nil {
			conn.Close()
		}
		if err == nil {
			t.Errorf("内网拨号未拒绝: %s", addr)
		}
	}
	if c.CheckRedirect(nil, nil) != http.ErrUseLastResponse {
		t.Fatal("API 请求不应自动重定向")
	}
}
