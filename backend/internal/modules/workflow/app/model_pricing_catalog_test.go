package app

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/pkg/ctxutil"
)

func TestLiveCatalogIncludesUnconfiguredModelsAndIndependentGroups(t *testing.T) {
	p := pricingAccount{Base: "https://catalog.example.com/v1", Key: "sk-private-catalog", Models: []string{"seedance"}, Prices: map[string]modelPrice{"seedance": {Mode: "per_token", InputPrice: "99", OutputPrice: "99"}}}
	revision := p.revision()
	version := 1
	client := &http.Client{Transport: discoveryTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method != "GET" || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" || r.Header.Get("Cache-Control") != "no-cache" {
			t.Fatal("crawl not anonymous and fresh")
		}
		body := `{"success":true,"data":{"quota_per_unit":500000,"usd_exchange_rate":6.8}}`
		if r.URL.Path == "/api/pricing" {
			body = `{"success":true,"group_ratio":{"seedance":0.85},"usable_group":{"seedance":"Seedance video"},"data":[{"model_name":"seedance","quota_type":0,"model_ratio":23,"completion_ratio":1,"enable_groups":["sdx","seedance"]},{"model_name":"extra","quota_type":1,"model_price":1,"enable_groups":["seedance"]}]}`
			if version == 2 {
				body = strings.ReplaceAll(body, `"model_price":1`, `"model_price":2`)
			}
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	for _, v := range []int{1, 2} {
		version = v
		view := liveUpstreamCatalog(context.Background(), client, p)
		if view.Status != "available" || len(view.Models) != 2 || !view.Models[0].Configured || view.Models[1].Configured || len(view.Models[0].Offers) != 3 {
			t.Fatal(view)
		}
		ref := view.References["seedance"]
		if ref.Status != "available" || ref.Group != "seedance" || ref.InputPrice != "265.88" {
			t.Fatal(ref)
		}
		amount := view.Models[1].Offers[0].Reference.UnitPrice
		if v == 1 && amount != "6.8" || v == 2 && amount != "13.6" {
			t.Fatal("stale quote", amount)
		}
		raw, _ := json.Marshal(view)
		if strings.Contains(string(raw), p.Key) || p.revision() != revision {
			t.Fatal("crawl changed config or leaked key")
		}
	}
}

func TestUpstreamCatalogAdminOnlyAndReadOnly(t *testing.T) {
	s, _ := routeUpstreamFixture(t)
	mux := http.NewServeMux()
	calls := 0
	(&Module{svc: s}).registerUpstreamCatalogUsing(mux, func(ctx context.Context, p pricingAccount) upstreamCatalogView {
		calls++
		return upstreamCatalogView{Status: "available", Models: []upstreamCatalogModel{{Model: "not-configured"}}, References: map[string]*upstreamPriceReference{}}
	})
	for _, role := range []string{"", "user", "admin"} {
		ctx := context.Background()
		if role != "" {
			ctx = ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: 1, Role: role})
		}
		r := httptest.NewRequest("GET", "/api/admin/model-prices/video/a/catalog", nil).WithContext(ctx)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if role != "admin" {
			if w.Code != 403 || calls != 0 {
				t.Fatal(w.Code, calls)
			}
			continue
		}
		if w.Code != 200 || calls != 1 || w.Header().Get("Cache-Control") != "no-store" || !strings.Contains(w.Body.String(), "not-configured") {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	if len(s.videoModels.managed[0].Models) != 2 || s.videoModels.managed[0].Prices["seedance2.5 cheap"].UnitPrice != "7" {
		t.Fatal("catalog auto-imported or changed tariff")
	}
}
