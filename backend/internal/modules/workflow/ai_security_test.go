package workflow

import (
	"errors"
	"net/http"
	"testing"
	"time"
)

func TestValidateUserModelBaseBlocksSSRF(t *testing.T) {
	blocked := []string{
		"http://api.example.com/v1",
		"https://localhost/v1",
		"https://127.0.0.1/v1",
		"https://10.0.0.8/v1",
		"https://169.254.169.254/latest/meta-data",
		"https://100.64.0.1/v1",
		"https://203.0.113.5/v1",
		"https://user:pass@api.example.com/v1",
	}
	for _, base := range blocked {
		if err := validateUserModelBase(base); !errors.Is(err, ErrInvalidModel) {
			t.Errorf("危险模型地址应被拒绝: %s → %v", base, err)
		}
	}
	if err := validateUserModelBase("https://api.example.com/v1"); err != nil {
		t.Fatalf("合法 HTTPS 公网域名应通过静态校验: %v", err)
	}
}

func TestUserModelRedirectPolicy(t *testing.T) {
	client := publicOnlyHTTPClient(time.Second)
	first, _ := http.NewRequest(http.MethodPost, "https://api.example.com/v1/chat", nil)

	sameHost, _ := http.NewRequest(http.MethodGet, "https://api.example.com/v2/chat", nil)
	if err := client.CheckRedirect(sameHost, []*http.Request{first}); err != nil {
		t.Fatalf("同主机 HTTPS 重定向应允许: %v", err)
	}

	for _, target := range []string{"http://api.example.com/v2", "https://evil.example/v2"} {
		req, _ := http.NewRequest(http.MethodGet, target, nil)
		if err := client.CheckRedirect(req, []*http.Request{first}); err == nil {
			t.Errorf("跨主机或降级重定向应被拒绝: %s", target)
		}
	}
}
