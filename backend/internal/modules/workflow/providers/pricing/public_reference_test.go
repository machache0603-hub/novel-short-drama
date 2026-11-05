package pricing

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
)

type publicPriceTransport func(*http.Request) (*http.Response, error)

func (f publicPriceTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func publicPriceClient(t *testing.T, rows, status string) *http.Client {
	t.Helper()
	return &http.Client{Transport: publicPriceTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method != http.MethodGet || r.Header.Get("Authorization") != "" || r.URL.RawQuery != "" || r.Header.Get("Cache-Control") != "no-cache" {
			t.Fatal("public price request contains credentials, mutation or cache reuse", r.URL)
		}
		body := status
		switch r.URL.Path {
		case "/api/pricing":
			body = `{"success":true,"group_ratio":{"default":0.5},"data":[` + rows + `]}`
		case "/api/status":
		default:
			t.Fatalf("unexpected upstream endpoint %s", r.URL.Path)
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
}

func TestPublicReferencesUseCurrentRatesAndDefaultGroup(t *testing.T) {
	rows := `{"model_name":"fixed","quota_type":1,"model_price":0.08,"enable_groups":["default"]},
		{"model_name":"tokens","quota_type":0,"model_ratio":2.5,"completion_ratio":3,"enable_groups":["default"]},
		{"model_name":"free","quota_type":1,"model_price":0,"enable_groups":["default"]},
		{"model_name":"seconds","billing_mode":"tiered_expr","billing_expr":"tier(\"720P\", u(\"seconds\") * 0.05)","billing_usage_schema":{"seconds":{"type":"number","unit":"second"}},"enable_groups":["default"]},
		{"model_name":"vip-only","quota_type":1,"model_price":0.5,"enable_groups":["vip"]}`
	for _, exchange := range []string{"7", "8"} {
		client := publicPriceClient(t, rows, `{"success":true,"data":{"quota_per_unit":250000,"usd_exchange_rate":`+exchange+`}}`)
		got, err := DiscoverPublicReferences(context.Background(), client, "https://example.com")
		if err != nil || len(got) != 4 {
			t.Fatal(got, err)
		}
		var fixed, input, output, seconds string
		if exchange == "7" {
			fixed, input, output, seconds = "0.28", "35", "105", "0.175"
		} else {
			fixed, input, output, seconds = "0.32", "40", "120", "0.2"
		}
		if got["fixed"].Price.UnitPrice != fixed || got["tokens"].Price.InputPrice != input || got["tokens"].Price.OutputPrice != output || got["seconds"].Price.UnitPrice != seconds || got["seconds"].Price.Mode != "per_second" || got["free"].Price.UnitPrice != "0" {
			t.Fatalf("wrong live quota, group or exchange conversion: %+v", got)
		}
		for _, ref := range got {
			if ref.Currency != "CNY" || ref.Source != "https://example.com/api/pricing" || !strings.Contains(ref.Note, "usd_exchange_rate") {
				t.Fatal("missing live conversion provenance", ref)
			}
		}
	}
}

// Official /api/pricing expression and /api/status exchange rate captured
// on 2026-10-28. Changing the live rate must change only the reference price.
func TestYihongMiniSuperLiveReferenceUsesExpressionNotTokenRatio(t *testing.T) {
	for _, tc := range []struct{ exchange, want string }{{"7.3", "0.6"}, {"8", "0.657534"}} {
		client := &http.Client{Transport: publicPriceTransport(func(r *http.Request) (*http.Response, error) {
			if r.Method != "GET" || r.Header.Get("Authorization") != "" {
				t.Fatal("public query sent credential or mutation")
			}
			body := `{"success":true,"data":{"quota_per_unit":500000,"usd_exchange_rate":` + tc.exchange + `}}`
			if r.URL.Path == "/api/pricing" {
				body = `{"success":true,"group_ratio":{"default":1},"data":[{"model_name":"seedance-2.0-mini-super","quota_type":0,"model_ratio":37.5,"model_price":0,"completion_ratio":1,"enable_groups":["default"],"billing_mode":"tiered_expr","billing_expr":"tier(\"按次\", 0.08219178082191780821917808219)"}]}`
			} else if r.URL.Path != "/api/status" {
				t.Fatal("unexpected path", r.URL.Path)
			}
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
		})}
		got, err := DiscoverPublicReferences(context.Background(), client, "https://yihongapi.com")
		ref := got["seedance-2.0-mini-super"]
		if err != nil || ref.Currency != "CNY" || ref.Price.Mode != "per_request" || ref.Price.UnitPrice != tc.want {
			t.Fatal(got, err)
		}
	}
}

func TestPublicReferenceUSDWithoutUsableExchangeRate(t *testing.T) {
	row := `{"model_name":"fixed","quota_type":1,"model_price":0.08,"enable_groups":["default"]}`
	for _, status := range []string{
		`{"success":true,"data":{"quota_per_unit":500000}}`,
		`{"success":true,"data":{"quota_per_unit":500000,"usd_exchange_rate":0}}`,
		`{"success":true,"data":{"quota_per_unit":500000,"usd_exchange_rate":-1}}`,
	} {
		got, err := DiscoverPublicReferences(context.Background(), publicPriceClient(t, row, status), "https://example.com")
		if err != nil || got["fixed"].Currency != "USD" || got["fixed"].Price.UnitPrice != "0.04" {
			t.Fatal("invented exchange rate or lost known USD quote", got, err)
		}
	}
}

func TestPublicReferencesRejectPlaceholderAndUnsupportedBilling(t *testing.T) {
	base := map[string]any{"model_name": "model", "quota_type": 1, "model_price": 0.03, "model_ratio": 10, "completion_ratio": 2, "enable_groups": []string{"default"}}
	for name, override := range map[string]map[string]any{
		"tiered token context": {"billing_mode": "tiered_expr", "billing_expr": `len > 272000 ? tier("long", p*10) : tier("short",p*5)`},
		"video tiers":          {"video_api": map[string]any{"pricing": map[string]any{"unit": "per_second", "rules": []any{map[string]any{"size": "720p", "price": 5}}}}},
		"billing plugin":       {"billing_plugin_variants": []any{map[string]any{"model_price": 4}}},
		"unknown mode":         {"billing_mode": "next_version"},
		"hidden expression":    {"billing_expr": "fixed(10)"},
		"missing seconds unit": {"billing_mode": "tiered_expr", "billing_expr": `tier("720P", u("seconds") * 0.05)`},
		"expression suffix":    {"billing_mode": "tiered_expr", "billing_expr": `tier("720P", u("seconds") * 0.05) + fixed(10)`, "billing_usage_schema": map[string]any{"seconds": map[string]any{"type": "number", "unit": "second"}}},
		"missing rate":         {"model_price": nil},
		"negative rate":        {"model_price": -0.1},
		"tiny positive rate":   {"model_price": 0.0000000001},
		"excessive rate":       {"model_price": 1e100},
	} {
		t.Run(name, func(t *testing.T) {
			row := map[string]any{}
			for key, value := range base {
				row[key] = value
			}
			for key, value := range override {
				row[key] = value
			}
			raw, _ := json.Marshal(row)
			got, err := DiscoverPublicReferences(context.Background(), publicPriceClient(t, string(raw), `{"success":true,"data":{"quota_per_unit":500000,"usd_exchange_rate":7}}`), "https://example.com")
			if err != nil || len(got) != 0 {
				t.Fatal("ambiguous upstream base fields were published as actual price", got, err)
			}
		})
	}
}

func TestPublicReferencesRejectInvalidOrAmbiguousMetadata(t *testing.T) {
	row := `{"model_name":"model","quota_type":1,"model_price":1,"enable_groups":["default"]}`
	for _, status := range []string{
		`{"success":true,"data":{}}`, `{"success":true,"data":{"quota_per_unit":0}}`,
		`{"success":false,"data":{"quota_per_unit":500000}}`, `<html>login</html>`,
		strings.Repeat("x", (2<<20)+1),
	} {
		if got, err := DiscoverPublicReferences(context.Background(), publicPriceClient(t, row, status), "https://example.com"); err == nil || got != nil {
			t.Fatal("invalid metadata accepted", got, err)
		}
	}
	got, err := DiscoverPublicReferences(context.Background(), publicPriceClient(t, row+","+row, `{"success":true,"data":{"quota_per_unit":500000}}`), "https://example.com")
	if err != nil || len(got) != 0 {
		t.Fatal("ambiguous duplicate model published", got, err)
	}
}

func TestPublicReferencesNoStalePricesAfterFailure(t *testing.T) {
	calls := 0
	client := &http.Client{Transport: publicPriceTransport(func(r *http.Request) (*http.Response, error) {
		body := `{"success":true,"data":{"quota_per_unit":500000}}`
		if r.URL.Path == "/api/pricing" {
			calls++
			if calls == 3 {
				return nil, fmt.Errorf("upstream failed sk-should-never-leak")
			}
			body = fmt.Sprintf(`{"success":true,"group_ratio":{"default":1},"data":[{"model_name":"model","quota_type":1,"model_price":%d,"enable_groups":["default"]}]}`, calls)
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	for i := 1; i <= 3; i++ {
		got, err := DiscoverPublicReferences(context.Background(), client, "https://example.com")
		if i < 3 && (err != nil || got["model"].Price.UnitPrice != fmt.Sprint(i)) {
			t.Fatal("fresh response not used", got, err)
		}
		if i == 3 && (got != nil || err == nil || strings.Contains(err.Error(), "sk-")) {
			t.Fatal("failed fetch leaked upstream text or reused stale price", got, err)
		}
	}
}
