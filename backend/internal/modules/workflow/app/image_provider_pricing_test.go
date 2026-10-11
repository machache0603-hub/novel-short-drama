package app

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestUpstreamPricingDoesNotSendKeyOrInventCost(t *testing.T) {
	client := &http.Client{Transport: discoveryTransport(func(r *http.Request) (*http.Response, error) {
		if r.Header.Get("Authorization") != "" || r.URL.Path != "/api/pricing" {
			t.Fatal("unexpected credential or endpoint")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"success":true,"data":[{"model_name":"gpt-image-2.5","quota_type":1,"model_price":0.030001,"enable_groups":["default"]},{"model_name":"text","quota_type":0,"model_ratio":2,"completion_ratio":3},{"model_name":"missing"}]}`))}, nil
	})}
	p, e := discoverImagePricing(context.Background(), client, "https://example.com")
	if e != nil || len(p) != 2 || p["gpt-image-2.5"].BasePrice != "0.030001" || p["gpt-image-2.5"].Mode != "per_request" || p["text"].Mode != "usage_ratio" {
		t.Fatalf("%+v %v", p, e)
	}
}
