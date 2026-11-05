package app

import (
	"backend/internal/modules/workflow/internal/task/image"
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

func TestFirstManualImageTariffWithoutUpstreamPricing(t *testing.T) {
	s, _ := routeFixture(t)
	provider := &s.imageModels.managed[0]
	provider.Protocol = image.ProtocolTasks
	provider.Base = "https://pricing-unavailable.invalid"
	provider.Models = []string{"b/gpt-image-2", "gpt-image-2"}
	provider.Prices = map[string]modelPrice{"gpt-image-2": {Mode: "per_request", UnitPrice: "0.2"}}
	s.imageModels.managedStore = &imageProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")}
	before, _ := s.pricingAccount("image", "a")
	mux := http.NewServeMux()
	upstreamCalls := 0
	(&Module{svc: s}).registerModelPricingUsing(mux, func(context.Context, pricingAccount) map[string]*upstreamPriceReference {
		upstreamCalls++
		return nil
	})
	call := func(method string, prices map[string]modelPrice, revision string) *httptest.ResponseRecorder {
		body, _ := json.Marshal(map[string]any{"revision": revision, "prices": prices})
		r := httptest.NewRequest(method, "/api/admin/model-prices/image/a", strings.NewReader(string(body)))
		r = r.WithContext(ctxutil.WithCurrentUser(r.Context(), ctxutil.User{ID: 1, Role: "admin"}))
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	w := call("GET", nil, "")
	var initial struct {
		Data struct {
			Models   []modelPricingRow `json:"models"`
			Revision string            `json:"revision"`
		} `json:"data"`
	}
	if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &initial) != nil || len(initial.Data.Models) != 2 {
		t.Fatal("cannot open first-time site pricing", w.Code, w.Body.String())
	}
	row := initial.Data.Models[0]
	if row.Model != "b/gpt-image-2" || row.Mode != "unknown" || row.Price != nil || !reflect.DeepEqual(row.BillingModes, []string{"per_request", "per_token"}) {
		t.Fatalf("missing explicit manual billing choices, or guessed a tariff: %+v", row)
	}
	assertUnavailableReference(t, row.UpstreamReference)
	for name, invalid := range map[string]modelPrice{
		"unsupported seconds": {Mode: "per_second", UnitPrice: "1"},
		"missing unit":        {Mode: "per_request"},
		"negative":            {Mode: "per_request", UnitPrice: "-1"},
		"too precise":         {Mode: "per_request", UnitPrice: "0.1234567"},
		"missing output":      {Mode: "per_token", InputPrice: "10"},
	} {
		t.Run(name, func(t *testing.T) {
			w := call("PUT", map[string]modelPrice{row.Model: invalid}, before.revision())
			after, _ := s.pricingAccount("image", "a")
			if w.Code == http.StatusOK || before.revision() != after.revision() {
				t.Fatal("invalid manual tariff accepted or existing data modified", w.Body.String())
			}
		})
	}
	if w := call("PUT", map[string]modelPrice{"not-configured": {Mode: "per_request", UnitPrice: "1"}}, before.revision()); w.Code == http.StatusOK {
		t.Fatal("accepted an unconfigured model")
	}
	price := modelPrice{Mode: "per_request", UnitPrice: "0.123456"}
	w = call("PUT", map[string]modelPrice{row.Model: price}, initial.Data.Revision)
	if w.Code != http.StatusOK {
		t.Fatal("unavailable upstream blocked first manual tariff", w.Code, w.Body.String())
	}
	if w := call("PUT", map[string]modelPrice{row.Model: price}, initial.Data.Revision); w.Code == http.StatusOK {
		t.Fatal("manual tariff bypassed revision protection")
	}
	stored, err := s.imageModels.managedStore.Load(context.Background())
	if err != nil || !reflect.DeepEqual(stored[0].Prices[row.Model], price) || !reflect.DeepEqual(stored[0].Prices["gpt-image-2"], before.Prices["gpt-image-2"]) || stored[0].Key != before.Key || stored[0].Base != before.Base {
		t.Fatal("manual tariff did not persist independently", err)
	}
	current, _ := s.pricingAccount("image", "a")
	price = modelPrice{Mode: "per_token", InputPrice: "10", OutputPrice: "20"}
	w = call("PUT", map[string]modelPrice{row.Model: price}, current.revision())
	if w.Code != http.StatusOK {
		t.Fatal("cannot change explicit manual billing unit", w.Body.String())
	}
	stored, _ = s.imageModels.managedStore.Load(context.Background())
	saved := stored[0].Prices[row.Model]
	charged := saved.Receipt(meter.Usage{Status: "succeeded", InputTokens: priceCount(100), OutputTokens: priceCount(200)})
	missing := saved.Receipt(meter.Usage{Status: "succeeded"})
	if !reflect.DeepEqual(saved, price) || !charged.Settled || charged.ActualCost != "0.005000" || missing.Settled || missing.ActualCost != "" || upstreamCalls != 0 {
		t.Fatal("manual token tariff guessed usage or depended on upstream prices", charged, missing, upstreamCalls)
	}
	if rows := accountPricingRows(context.Background(), pricingAccount{Protocol: image.ProtocolTasks, Models: []string{row.Model}, Prices: stored[0].Prices}); rows[0].Mode != "per_token" || len(rows[0].BillingModes) != 2 {
		t.Fatal("saved manual billing choices lost on reopening")
	}
}

func TestManualImageTariffAppliedToGeneration(t *testing.T) {
	s, group := routeFixture(t)
	s.imageModels.managedStore = &imageProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")}
	s.imageModels.managed[0].Protocol = image.ProtocolTasks
	s.imageModels.managed[0].Base = "https://pricing-unavailable.invalid"
	account, _ := s.pricingAccount("image", "a")
	price := modelPrice{Mode: "per_request", UnitPrice: "0.25"}
	rows := accountPricingRows(context.Background(), account)
	if err := validateModelPricingRow(price, rows[0]); err != nil {
		t.Fatal(err)
	}
	if err := s.saveModelPrices(context.Background(), "image", "a", account.revision(), map[string]modelPrice{group.Model: price}); err != nil {
		t.Fatal(err)
	}
	s.imageFactory = func(string, string) (image.Generator, error) { return pricedImageGenerator{}, nil }
	var receipts []meter.Usage
	ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { receipts = append(receipts, u); return nil })
	if _, err := (routedImage{s: s, model: group.Model}).Generate(ctx, image.RequestDTO{Model: group.Model, Prompt: "local test"}); err != nil || len(receipts) != 1 || !receipts[0].Settled || receipts[0].ActualCost != "0.25" || receipts[0].CostSource != "configured_price" {
		t.Fatal("manual retail tariff not used by generation", receipts, err)
	}
}
