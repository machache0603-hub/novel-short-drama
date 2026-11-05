package app

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestInvalidReferencePriceRetainsVerifiedIdentity(t *testing.T) {
	ref := referencePrice(upstreamPriceReference{
		UpstreamModel: "seedance-exact", UpstreamName: "上游显示名称",
		SourceURL: "https://price.example.com/api/pricing", SourceLabel: "实时目录",
		UpdatedAt: "2026-10-20T10:00:00Z", Group: "default", Currency: "CNY",
		UnitPrice: "99", InputPrice: "99", OutputPrice: "99",
		ResolutionPrices: map[string]string{"720p": "99"},
	}, modelPrice{Mode: "per_request", UnitPrice: "1000000"})
	assertUnavailableReference(t, ref)
	if ref.UpstreamModel != "seedance-exact" || ref.UpstreamName != "上游显示名称" ||
		ref.SourceURL != "https://price.example.com/api/pricing" || ref.UpdatedAt == "" ||
		ref.Currency != "" {
		t.Fatalf("unavailable quote lost verified identity or retained invalid currency: %+v", ref)
	}
}

func TestLiveReferenceIdentifiesExactUpstreamModelAndPublicGroup(t *testing.T) {
	p := pricingAccount{
		Base: "https://price.example.com/v1", Key: "sk-private-never-send",
		Models: []string{"Seedance Exact", "seedance exact", "unsupported"},
		Prices: map[string]modelPrice{"Seedance Exact": {Mode: "per_request", UnitPrice: "99"}},
	}
	revision := p.revision()
	client := &http.Client{Transport: discoveryTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method != http.MethodGet || r.Header.Get("Authorization") != "" || r.URL.Host != "price.example.com" {
			t.Fatal("price discovery sent credentials or left configured origin")
		}
		body := ""
		switch r.URL.Path {
		case "/api/pricing":
			body = `{"success":true,"group_ratio":{"seedance":0.5},"data":[
				{"model_name":"Seedance Exact","quota_type":1,"model_price":2,"enable_groups":["seedance"]},
				{"model_name":"unsupported","quota_type":1,"model_price":999,"enable_groups":["seedance"],"billing_plugin_variants":{"custom":true}}
			]}`
		case "/api/status":
			body = `{"success":true,"data":{"quota_per_unit":500000,"usd_exchange_rate":7}}`
		default:
			t.Fatal("unexpected upstream path", r.URL.Path)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	refs := map[string]*upstreamPriceReference{}
	for _, model := range p.Models {
		refs[model] = unavailableReference("unknown", "")
	}
	refs = livePublicPricingReferences(context.Background(), client, p, refs)
	exact := refs["Seedance Exact"]
	if exact.Status != "available" || exact.UnitPrice != "7" || exact.Group != "seedance" ||
		exact.UpstreamModel != "Seedance Exact" || exact.UpstreamName != "Seedance Exact" ||
		exact.Currency != "CNY" || exact.UpdatedAt == "" || exact.SourceURL != "https://price.example.com/api/pricing" {
		t.Fatalf("live identity, group or quote lost: %+v", exact)
	}
	assertUnavailableReference(t, refs["seedance exact"])
	if refs["seedance exact"].UpstreamModel != "" {
		t.Fatal("similar model name was treated as the exact upstream ID")
	}
	unsupported := refs["unsupported"]
	assertUnavailableReference(t, unsupported)
	if unsupported.UpstreamModel != "unsupported" || unsupported.UpstreamName != "unsupported" || unsupported.UpdatedAt == "" {
		t.Fatal("upstream identity was discarded because price rules were unsupported")
	}
	encoded, _ := json.Marshal(refs)
	if strings.Contains(string(encoded), p.Key) || p.revision() != revision {
		t.Fatal("reference lookup leaked credentials or altered local tariffs")
	}
}
