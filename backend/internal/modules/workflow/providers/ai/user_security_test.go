package ai

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestUserClientRejectsPrivateNetworks(t *testing.T) {
	client := publicOnlyHTTPClient(time.Second)
	transport := client.Transport.(*http.Transport)
	defer transport.CloseIdleConnections()
	for _, ip := range []string{"127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.100.100.200", "::1", "fd00::1", "::ffff:127.0.0.1"} {
		c, err := transport.DialContext(context.Background(), "tcp", net.JoinHostPort(ip, "80"))
		if c != nil {
			c.Close()
		}
		if err == nil || !strings.Contains(err.Error(), "blocked network") {
			t.Errorf("private target %s: %v", ip, err)
		}
	}
	if transport.Proxy != nil {
		t.Fatal("environment proxy would bypass destination checks")
	}
}

func TestUserClientChecksDNSOnEveryConnection(t *testing.T) {
	calls := 0
	client := publicOnlyClientWithLookup(time.Second, func(_ context.Context, host string) ([]net.IPAddr, error) {
		if host != "public-looking.example.com" {
			t.Fatal(host)
		}
		calls++
		ip := "100.100.100.200"
		if calls > 1 {
			ip = "127.0.0.1"
		}
		return []net.IPAddr{{IP: net.ParseIP(ip)}}, nil
	})
	dial := client.Transport.(*http.Transport).DialContext
	for range 2 {
		if c, err := dial(context.Background(), "tcp", "public-looking.example.com:80"); err == nil {
			c.Close()
			t.Fatal("DNS rebinding bypassed guard")
		}
	}
	if calls != 2 {
		t.Fatal("cached unchecked DNS", calls)
	}
}

func TestUserClientRedirectBoundary(t *testing.T) {
	client := publicOnlyHTTPClient(time.Second)
	first, _ := http.NewRequest("POST", "https://api.example.com/v1", nil)
	for _, raw := range []string{"https://other.example.com/v1", "http://api.example.com/v1", "https://api.example.com:9443/v1", "https://user:secret@api.example.com/v1", "http://127.0.0.1/admin"} {
		u, _ := url.Parse(raw)
		if client.CheckRedirect(&http.Request{URL: u}, []*http.Request{first}) == nil {
			t.Fatalf("redirect accepted: %s", raw)
		}
	}
	next, _ := http.NewRequest("GET", "https://api.example.com/next", nil)
	if err := client.CheckRedirect(next, []*http.Request{first}); err != nil {
		t.Fatal(err)
	}
}

func TestUserProviderNeverContactsLoopback(t *testing.T) {
	var contacted atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { contacted.Add(1); w.WriteHeader(200) }))
	defer server.Close()
	_, _, err := NewUserHTTPProvider(server.URL, "private-key", "model").Generate(context.Background(), "", "test")
	if err == nil || contacted.Load() != 0 {
		t.Fatal("untrusted model reached loopback", err, contacted.Load())
	}
}
