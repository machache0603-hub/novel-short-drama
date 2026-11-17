package ai

import (
	"context"
	"net"
	"strings"
	"testing"
	"time"

	"backend/internal/modules/workflow/providers/ai/transport"
)

// 本机代理 fake-ip 把域名解析为 198.18.0.0/15 时仍按非公网拦截，不发出连接，并给出可操作的提示。
func TestCatalogBlockedNetworkKeepsGuardAndExplains(t *testing.T) {
	lookups := 0
	client := transport.PublicOnlyClientWithLookup(5*time.Second, func(context.Context, string) ([]net.IPAddr, error) {
		lookups++
		return []net.IPAddr{{IP: net.ParseIP("198.18.0.249")}}, nil
	})
	_, err := NewModelCatalog(client).List(context.Background(), Endpoint{Base: "https://api.example.com/v1", Key: "fixture-key", Settings: Settings{Protocol: ProtocolChatCompletions}})
	if err == nil || !strings.Contains(err.Error(), "fake-ip") || strings.Contains(err.Error(), "fixture-key") || lookups == 0 {
		t.Fatal("fake-ip address must stay blocked with a clear message", err, lookups)
	}
}
