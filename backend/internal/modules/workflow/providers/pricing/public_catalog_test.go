package pricing

import (
	"context"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"os"
	"strings"
	"testing"
)

func catalogClient(t *testing.T, payload, status string) *http.Client {
	t.Helper()
	return &http.Client{Transport: publicPriceTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method != http.MethodGet || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
			t.Fatal("catalog must use anonymous reads")
		}
		body := payload
		if r.URL.Path == "/api/status" {
			body = status
		} else if r.URL.Path != "/api/pricing" {
			t.Fatalf("unverified source %s", r.URL)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
}

func TestPublicCatalogLiveSourceFixtures(t *testing.T) {
	// These are reduced anonymous endpoint responses captured on 2026-10-20.
	// They are parser fixtures, never runtime defaults or cached tariffs.
	for _, provider := range []string{"yihong", "miaowu", "xuetian"} {
		t.Run(provider, func(t *testing.T) {
			raw, err := os.ReadFile("testdata/public-" + provider + "-20261020.json")
			if err != nil {
				t.Fatal(err)
			}
			var fixture struct {
				Source  string
				Pricing json.RawMessage
				Status  json.RawMessage
			}
			if err := json.Unmarshal(raw, &fixture); err != nil {
				t.Fatal(err)
			}
			got, err := DiscoverPublicCatalog(context.Background(), catalogClient(t, string(fixture.Pricing), string(fixture.Status)), fixture.Source)
			if err != nil {
				t.Fatal(err)
			}
			entries := make(map[string]PublicCatalogEntry)
			for _, entry := range got {
				entries[entry.Model] = entry
				if entry.Name != entry.Model || entry.Source != fixture.Source+"/api/pricing" {
					t.Fatal("invented model identity or provenance", entry)
				}
				if entry.Reference != nil && (entry.Reference.Model != entry.Model || entry.Reference.Group != "default" || entry.Reference.Currency != "CNY") {
					t.Fatal("incorrect quote provenance", entry)
				}
			}
			expect := func(model, mode, unit string, resolutions map[string]string) {
				t.Helper()
				ref := entries[model].Reference
				if ref == nil || ref.Price.Mode != mode || ref.Price.UnitPrice != unit {
					t.Fatalf("%s: got %+v", model, entries[model])
				}
				for resolution, rate := range resolutions {
					if ref.Price.ResolutionPrices[resolution] != rate {
						t.Fatalf("%s %s: %v", model, resolution, ref.Price.ResolutionPrices)
					}
				}
			}
			switch provider {
			case "yihong":
				if len(got) != 6 {
					t.Fatal(got)
				}
				expect("seedance-2.0-mini-Muse", "per_request", "1.8", nil)
				expect("seedance-2.5-Muse", "per_request", "8.666667", nil)
				expect("seedance2.5 super", "per_second", "0.44", nil)
				expect("seedance2.0 fast Zeus", "per_second", "0.296154", map[string]string{"480p": "0.296154", "720p": "0.55"})
				expect("seedance2.0 SEA", "per_second", "0.29", map[string]string{"480p": "0.29", "720p": "0.43"})
				expect("seedance2.0 mini Love", "per_second", "0.13", map[string]string{"480p": "0.13", "720p": "0.26"})
			case "miaowu":
				expect("seedance-2.0-fast", "per_second", "0.2", map[string]string{"480p": "0.2", "720p": "0.4"})
				// These units differ from the older user-supplied documentation.
				expect("seedance-2.5-pro", "per_request", "6", map[string]string{"720p": "6"})
				expect("seedance-2.5-deal", "per_second", "0.45", map[string]string{"720p": "0.45"})
			case "xuetian":
				for _, model := range []string{"seedance-2.0-guanfang", "seedance-2.5-guanfang"} {
					entry := entries[model]
					if entry.Reference != nil || !strings.Contains(entry.Unavailable, "分组") {
						t.Fatal("multiple non-default groups were silently priced", entry)
					}
				}
				if entries["gpt-image-2"].Reference == nil {
					t.Fatal("known default quote disappeared")
				}
			}
		})
	}
}

func TestPublicCatalogGroupSelectionAndUnsupportedModels(t *testing.T) {
	payload := `{"success":true,"group_ratio":{"default":1,"seedance":0.85,"sdx":0.7},"data":[
		{"model_name":"Exact Model-X","display_name":"真实上游名称","quota_type":1,"model_price":1,"enable_groups":["seedance","default"]},
		{"model_name":"unique","quota_type":1,"model_price":2,"enable_groups":["seedance"]},
		{"model_name":"ambiguous","quota_type":1,"model_price":2,"enable_groups":["seedance","sdx"]},
		{"model_name":"unknown-ratio","quota_type":1,"model_price":2,"enable_groups":["private"]},
		{"model_name":"unknown-billing","quota_type":1,"model_price":0,"enable_groups":["default"],"billing_mode":"plugin-v2"},
		{"model_name":"duplicate","quota_type":1,"model_price":1,"enable_groups":["default"]},
		{"model_name":"duplicate","quota_type":1,"model_price":2,"enable_groups":["default"]}
	]}`
	got, err := DiscoverPublicCatalog(context.Background(), catalogClient(t, payload, `{"success":true,"data":{"quota_per_unit":500000,"usd_exchange_rate":7}}`), "https://example.com")
	if err != nil || len(got) != 6 {
		t.Fatal(got, err)
	}
	if got[0].Model != "Exact Model-X" || got[0].Name != "真实上游名称" || got[0].Reference.Group != "default" || got[0].Reference.Price.UnitPrice != "7" {
		t.Fatal("identity or default priority changed", got[0])
	}
	if got[1].Reference == nil || got[1].Reference.Group != "seedance" || got[1].Reference.Price.UnitPrice != "11.9" || !strings.Contains(got[1].Reference.Note, "公开分组报价") {
		t.Fatal("unique nondefault quote lacks correct group semantics", got[1])
	}
	for _, entry := range got[2:] {
		if entry.Reference != nil || entry.Unavailable == "" || entry.Model == "" {
			t.Fatal("unpriceable model discarded or fabricated", entry)
		}
	}
}

func TestPublicCatalogPreservesIdentityWhenMetadataUnavailable(t *testing.T) {
	payload := `{"success":true,"data":[{"model_name":"live-upstream-model","quota_type":1,"model_price":0}]}`
	got, err := DiscoverPublicCatalog(context.Background(), catalogClient(t, payload, `<html>unavailable</html>`), "https://example.com")
	if err != nil || len(got) != 1 || got[0].Model != "live-upstream-model" || got[0].Reference != nil || got[0].Unavailable == "" {
		t.Fatal(got, err)
	}
}

func TestPublicExpressionRejectsAmbiguousOrUnsafeTariffs(t *testing.T) {
	usage := map[string]publicUsageUnit{
		"seconds":    {Type: "number", Unit: "second"},
		"resolution": {Enum: []string{"480p", "720p"}},
	}
	for _, expression := range []string{
		`tier("按次", 1) + 2`,
		`eval("1")`, `window.location()`, `u("tokens") * 1`,
		`tier("bad", -1)`, `tier("bad", 1 / 2)`,
		`u("seconds") * u("seconds")`,
		`u("resolution") == "1080p" ? 1 : 2`,
		`u("resolution") == "480p" ? 1 : u("seconds") * 2`,
		`u("resolution") != "480p" ? 1 : 2`,
		`u("seconds") == "15" ? 1 : 2`,
		`tier("too small", 0.000000000001)`,
		strings.Repeat("(", 30) + "1" + strings.Repeat(")", 30),
		strings.Repeat("1 * ", 200) + "1",
		strings.Repeat("x", 8193),
	} {
		if price, ok := publicExpressionPrice(expression, usage, big.NewRat(1, 1)); ok {
			t.Fatalf("accepted unsupported %q => %+v", expression, price)
		}
	}
	if price, ok := publicExpressionPrice(`(u("resolution") == "480p" ? tier("标清", 0.25) : tier("高清", 0.5)) * 2`, usage, big.NewRat(1, 1)); !ok || price.Mode != "per_request" || price.ResolutionPrices["720p"] != "1" {
		t.Fatal("valid Chinese labels and outer multiplier rejected", price, ok)
	}
	if _, ok := publicExpressionPrice(`u("seconds") * 0.1`, nil, big.NewRat(1, 1)); ok {
		t.Fatal("missing seconds semantics accepted")
	}
	for _, enumeration := range [][]string{nil, {"480p", "480p"}, {"480p"}} {
		invalid := map[string]publicUsageUnit{"resolution": {Enum: enumeration}}
		if _, ok := publicExpressionPrice(`u("resolution") == "720p" ? 1 : 2`, invalid, big.NewRat(1, 1)); ok {
			t.Fatal("incomplete or contradictory resolution metadata accepted")
		}
	}
	for _, kind := range []string{"", "string", "number", "boolean", "object", "array"} {
		typed := map[string]publicUsageUnit{"resolution": {Type: kind, Enum: []string{"480p", "720p"}}}
		_, ok := publicExpressionPrice(`u("resolution") == "720p" ? 1 : 2`, typed, big.NewRat(1, 1))
		if want := kind == "" || kind == "string"; ok != want {
			t.Fatalf("resolution type %q accepted=%v, want %v", kind, ok, want)
		}
	}
}

func TestPublicVideoRulesNeverFlattenUnsupportedOverrides(t *testing.T) {
	base := `{"seconds_min":4,"seconds_max":15,"sizes":["480p","720p"],"pricing":{"unit":"per_second","rules":[{"size":"480p","price":0.1},{"size":"720p","price":0.2,"seconds_max":15}]}}`
	for name, raw := range map[string]string{
		"partial duration":      strings.Replace(base, `"seconds_max":15}]`, `"seconds_max":10}]`, 1),
		"partial resolutions":   strings.Replace(base, `"sizes":["480p","720p"]`, `"sizes":["480p","720p","1080p"]`, 1),
		"duplicate rule":        strings.Replace(base, `"size":"720p"`, `"size":"480p"`, 1),
		"unknown predicate":     strings.Replace(base, `"price":0.1`, `"price":0.1,"has_video":true`, 1),
		"surcharge":             strings.Replace(base, `"unit":"per_second"`, `"unit":"per_second","reference_video_price":1`, 1),
		"unknown video billing": strings.Replace(base, `"seconds_min":4`, `"seconds_min":4,"billing_extension":{}`, 1),
		"unknown unit":          strings.Replace(base, `"per_second"`, `"per_token"`, 1),
	} {
		t.Run(name, func(t *testing.T) {
			row := publicPricingRow{VideoAPI: json.RawMessage(raw), Price: "0", Quota: new(int)}
			if price, ok := publicRowPrice(row, big.NewRat(500000, 1), big.NewRat(7, 1)); ok {
				t.Fatal("unsupported video tariff used a placeholder", price)
			}
		})
	}
	for _, row := range []publicPricingRow{
		{VideoAPI: json.RawMessage(base), BillingMode: "tiered_expr", Expression: `tier("x",1)`},
		{VideoAPI: json.RawMessage(base), Plugins: json.RawMessage(`[]`)},
	} {
		if _, ok := publicRowPrice(row, big.NewRat(500000, 1), big.NewRat(7, 1)); ok {
			t.Fatal("conflicting overrides accepted")
		}
	}
}
