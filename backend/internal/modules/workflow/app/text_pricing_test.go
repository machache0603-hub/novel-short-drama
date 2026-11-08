package app

import (
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestTextPricingAdminPersistenceCatalogAndSettlement(t *testing.T) {
	s := newTestService(t)
	s.textMaxOutputTokens = 4096
	s.textProviders = &textProviderRegistry{models: s.models, managedStore: &textProviderStore{Path: filepath.Join(t.TempDir(), "text.json")}}
	p := managedTextProvider{Name: "文本", Base: "https://api.example.com/v1", Key: "sk-private-test", Models: []string{"text-model"}, Prices: map[string]modelPrice{"text-model": {Mode: "per_request", UnitPrice: "99"}}}
	view, err := s.textProviders.saveManaged(context.Background(), "", p)
	if err != nil {
		t.Fatal(err)
	}
	if len(s.textProviders.managed[0].Prices) != 0 {
		t.Fatal("provider editor bypassed price validation")
	}
	if err := s.textProviders.enableManaged(context.Background(), view.ID, true); err != nil {
		t.Fatal(err)
	}
	s.routes = &routeRegistry{Path: filepath.Join(t.TempDir(), "routes.json")}
	_, err = s.routes.Save(context.Background(), modelRoute{Kind: "text", Model: "text-model", Name: "文本", Enabled: true, Threshold: 5, Members: []routeMember{{Provider: view.ID}}})
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	(&Module{svc: s}).registerModelPricing(mux)
	path := "/api/admin/model-prices/text/" + view.ID
	call := func(method, body string, admin bool) *httptest.ResponseRecorder {
		t.Helper()
		ctx := testWorkflowContext()
		if admin {
			ctx = ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: 1, Role: "admin"})
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(body)).WithContext(ctx))
		return w
	}
	if w := call("GET", "", false); w.Code != 403 {
		t.Fatal("non-admin read", w.Code)
	}
	if w := call("PUT", "{}", false); w.Code != 403 {
		t.Fatal("non-admin write", w.Code)
	}
	before, err := s.Models(testWorkflowContext())
	if err != nil || len(before) != 1 || before[0].Price != nil {
		t.Fatal("invented unset price", before, err)
	}
	account, _ := s.pricingAccount("text", view.ID)
	rows := accountPricingRows(context.Background(), account)
	if len(rows) != 1 || rows[0].Mode != "per_token" || rows[0].Price != nil {
		t.Fatal(rows)
	}
	get := call("GET", "", true)
	if get.Code != 200 || strings.Contains(get.Body.String(), p.Key) {
		t.Fatal("invalid admin read", get.Code)
	}
	if !strings.Contains(get.Body.String(), `"defaultMaxTokens":4096`) || !strings.Contains(get.Body.String(), `"max_completion_tokens"`) {
		t.Fatal("missing live output defaults", get.Body.String())
	}
	put := func(prices map[string]modelPrice) *httptest.ResponseRecorder {
		b, _ := json.Marshal(map[string]any{"revision": account.revision(), "prices": prices})
		return call("PUT", string(b), true)
	}
	for _, invalid := range []map[string]modelPrice{
		{"text-model": {Mode: "per_request", UnitPrice: "1"}},
		{"text-model": {Mode: "per_token", InputPrice: "1"}},
		{"text-model": {Mode: "per_token", InputPrice: "-1", OutputPrice: "5"}},
		{"other": {Mode: "per_token", InputPrice: "1", OutputPrice: "5"}},
		{"text-model": {Mode: "per_token", InputPrice: "1", OutputPrice: "5", MaxOutputTokens: -1}},
		{"text-model": {Mode: "per_token", InputPrice: "1", OutputPrice: "5", MaxOutputTokens: 65537}},
		{"text-model": {Mode: "per_token", InputPrice: "1", OutputPrice: "5", OutputTokenParameter: "arbitrary_field"}},
	} {
		if w := put(invalid); w.Code == 200 {
			t.Fatal("invalid tariff accepted", w.Body.String())
		}
	}
	prices := map[string]modelPrice{"text-model": {Mode: "per_token", InputPrice: "1", OutputPrice: "5", MaxOutputTokens: 2048, OutputTokenParameter: "max_completion_tokens"}}
	if w := put(prices); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := put(prices); w.Code == 200 {
		t.Fatal("stale price revision accepted")
	}
	// Normal provider edits must preserve both the private key and saved tariff.
	p.Key = ""
	if _, err := s.textProviders.saveManaged(context.Background(), view.ID, p); err != nil {
		t.Fatal(err)
	}
	stored, err := s.textProviders.managedStore.Load(context.Background())
	if err != nil || len(stored) != 1 || !reflect.DeepEqual(stored[0].Prices["text-model"], prices["text-model"]) || stored[0].Key != "sk-private-test" {
		t.Fatal("tariff not persisted", err)
	}
	s.textProviders.managed = stored
	list, err := s.Models(testWorkflowContext())
	if err != nil || len(list) != 1 || list[0].Price == nil || list[0].Price.Input.Min != "1" || list[0].Price.Output.Max != "5" || list[0].RequestPrice != nil {
		t.Fatal("wrong published prices", list, err)
	}
	raw, _ := json.Marshal(list)
	if strings.Contains(string(raw), "sk-private") || strings.Contains(string(raw), "requestPrice") || !strings.Contains(string(raw), `"price":{"mode":"per_token","input":{"min":"1","max":"1"},"output":{"min":"5","max":"5"}}`) {
		t.Fatal("wrong public shape", string(raw))
	}
	var receipt meter.Usage
	ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { receipt = u; return nil })
	input, output := 100000, 20000
	if err := s.executeRoute(ctx, "text", "text-model", func(ctx context.Context, _ routeTarget) error {
		return meter.Report(ctx, "", "succeeded", meter.Billing{}, meter.TokenUsage{Input: &input, Output: &output})
	}); err != nil {
		t.Fatal(err)
	}
	if !receipt.Settled || receipt.ActualCost != "0.200000" || receipt.InputPrice != "1" || receipt.OutputPrice != "5" {
		t.Fatalf("catalog and settlement diverged: %+v", receipt)
	}
	// Missing usage must remain unpriced instead of guessing a token split.
	if err := s.executeRoute(ctx, "text", "text-model", func(ctx context.Context, _ routeTarget) error {
		return meter.Report(ctx, "", "succeeded", meter.Billing{}, meter.TokenUsage{Total: &input})
	}); err != nil {
		t.Fatal(err)
	}
	if receipt.Settled || receipt.ActualCost != "" {
		t.Fatal("guessed bill", receipt)
	}
}
