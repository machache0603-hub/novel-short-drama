package app

import (
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/providerfail"
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
)

type pricedImageGenerator struct{}

func (pricedImageGenerator) Generate(ctx context.Context, _ imagegen.RequestDTO) (imagegen.MediaDTO, error) {
	if err := meter.Observe(ctx, meter.Usage{Status: "succeeded", ActualCost: "0.03", Settled: true}); err != nil {
		return imagegen.MediaDTO{}, err
	}
	return imagegen.MediaDTO{Name: "result.png", Mime: "image/png", Data: []byte("image")}, nil
}

func priceCount(n int) *int { return &n }
func TestModelPriceExactSettlement(t *testing.T) {
	p := modelPrice{Mode: "per_token", InputPrice: "2.5", OutputPrice: "10"}
	u := p.Receipt(meter.Usage{Status: "succeeded", Settled: true, ActualCost: "99", InputTokens: priceCount(12345), OutputTokens: priceCount(2345)})
	if !u.Settled || u.ActualCost != "0.054313" || u.InputPrice != "2.5" || u.CostSource != "configured_price" {
		t.Fatalf("wrong exact charge: %+v", u)
	}
	missing := p.Receipt(meter.Usage{Status: "succeeded", Settled: true, ActualCost: "99", Tokens: priceCount(100)})
	if missing.Settled || missing.ActualCost != "" {
		t.Fatal("guessed missing token split", missing)
	}
	p = modelPrice{Mode: "per_request", UnitPrice: "0.123456"}
	for _, status := range []string{"succeeded", "succeeded_storage_failed"} {
		u = p.Receipt(meter.Usage{Status: status})
		if !u.Settled || u.ActualCost != "0.123456" {
			t.Fatal(u)
		}
	}
	u = p.Receipt(meter.Usage{Status: "running", EstimatedCost: "99"})
	if u.Settled || u.EstimatedCost != "0.123456" {
		t.Fatal(u)
	}
	u = p.Receipt(meter.Usage{Status: "failed", ActualCost: "99"})
	if !u.Settled || u.ActualCost != "0" {
		t.Fatal(u)
	}
	if p.Validate("per_token") == nil {
		t.Fatal("upstream mode mismatch accepted")
	}
	if (modelPrice{Mode: "per_request", UnitPrice: "0"}).Validate("per_request") != nil {
		t.Fatal("explicit free price rejected")
	}
}
func TestRouteUsesSelectedProviderModelPrice(t *testing.T) {
	s, g := routeFixture(t)
	s.imageModels.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_request", UnitPrice: "0.2"}}
	s.imageModels.managed[1].Prices = map[string]modelPrice{g.Model: {Mode: "per_request", UnitPrice: "0.3"}}
	var receipts []meter.Usage
	ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { receipts = append(receipts, u); return nil })
	e := s.executeRoute(ctx, "image", g.Model, func(c context.Context, p routeTarget) error {
		if p.ID == "a" {
			_ = meter.Observe(c, meter.Usage{Status: "failed", Settled: true, ActualCost: "0"})
			return providerfail.HTTP(401, true)
		}
		// Change saved rates while a task is running; this task must retain its snapshot.
		s.imageModels.managed[1].Prices = map[string]modelPrice{g.Model: {Mode: "per_request", UnitPrice: "5"}}
		return meter.Observe(c, meter.Usage{Status: "succeeded", TaskID: "test", Settled: true, ActualCost: "99"})
	})
	if e != nil || len(receipts) != 1 || receipts[0].ActualCost != "0.3" {
		t.Fatalf("wrong fallback charge: %+v %v", receipts, e)
	}
}

func TestRoutedImageUsesConfiguredModelPrice(t *testing.T) {
	s, g := routeFixture(t)
	s.imageModels.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_request", UnitPrice: "0.1"}}
	s.imageFactory = func(string, string) (imagegen.Generator, error) { return pricedImageGenerator{}, nil }
	var receipts []meter.Usage
	ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error {
		receipts = append(receipts, u)
		return nil
	})
	_, err := (routedImage{s: s, model: g.Model}).Generate(ctx, imagegen.RequestDTO{Model: g.Model, Prompt: "test"})
	if err != nil || len(receipts) != 1 || receipts[0].ActualCost != "0.1" || receipts[0].UnitPrice != "0.1" || receipts[0].CostSource != "configured_price" {
		t.Fatalf("configured image price was not applied: %+v %v", receipts, err)
	}
}

func TestModelPricesPersistAndRejectStaleSave(t *testing.T) {
	s, _ := routeFixture(t)
	s.imageModels.managedStore = &imageProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")}
	p, _ := s.pricingAccount("image", "a")
	prices := map[string]modelPrice{"gpt-image-2": {Mode: "per_request", UnitPrice: "0.11"}}
	if e := s.saveModelPrices(context.Background(), "image", "a", p.revision(), prices); e != nil {
		t.Fatal(e)
	}
	if e := s.saveModelPrices(context.Background(), "image", "a", p.revision(), prices); e == nil {
		t.Fatal("stale write accepted")
	}
	saved, e := s.imageModels.managedStore.Load(context.Background())
	if e != nil || saved[0].Prices["gpt-image-2"].UnitPrice != "0.11" {
		t.Fatal(saved, e)
	}
	// A normal provider edit must preserve independently configured model prices.
	edit := s.imageModels.managed[0]
	edit.Name = "renamed"
	edit.Prices = nil
	if _, e = s.imageModels.saveManaged(context.Background(), "a", edit); e != nil {
		t.Fatal(e)
	}
	if s.imageModels.managed[0].Prices["gpt-image-2"].UnitPrice != "0.11" {
		t.Fatal("provider edit lost tariff")
	}
	mux := http.NewServeMux()
	(&Module{svc: s}).registerModelPricing(mux)
	req := httptest.NewRequest("GET", "/api/admin/model-prices/image/a", nil)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	if w.Code != 403 {
		t.Fatal("unprotected price configuration", w.Code)
	}
}
