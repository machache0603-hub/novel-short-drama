package app

import (
	"backend/internal/pkg/chat"
	"backend/internal/pkg/rating"
	"path/filepath"
	"testing"
)

func TestLegacyAuthorizationKeepsCandidatePricesAndConversationCeiling(t *testing.T) {
	s, g := routeFixture(t)
	s.imageModels.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_request", UnitPrice: "0.2"}}
	s.imageModels.managed[1].Prices = map[string]modelPrice{g.Model: {Mode: "per_request", UnitPrice: "8"}}
	ctx := chat.WithCostCeiling(testWorkflowContext(), 1000000)
	a, e := s.acceptRetailRoute(ctx, "image", g.Model)
	if e != nil {
		t.Fatal(e)
	}
	defer a.release()
	u, e := quoteUsage(ctx, "legacy-invocation", a.targets[0].Price, rating.Specification{"resolution": "1K"}, -1, -1, 0)
	if e != nil {
		t.Fatal(e)
	}
	if e = s.authorizeLegacyQuote(ctx, &u, a, -1, -1, 0); e != nil {
		t.Fatal(e)
	}
	q := u.Billing.Quote
	if q.ReservedMicros != 200000 || q.EstimatedMicros != 200000 || q.AuthorizedMicros != 1000000 || q.Version.ID != a.targets[0].Price.Plan.ID {
		t.Fatalf("legacy candidate price replaced or budget exceeded: %+v", q)
	}
	a.targets[1].Price = &modelPrice{Mode: "per_token", InputPrice: "1", OutputPrice: "2"}
	if e = s.authorizeLegacyQuote(ctx, &u, a, -1, -1, 0); e != nil {
		t.Fatal(e)
	}
	if !q.LegacyUnknownExposure || q.LegacyAuthorizationCeiling == nil || *q.LegacyAuthorizationCeiling != 1000000 || q.ReservedMicros != 200000 {
		t.Fatalf("unknown exposure silently authorized: %+v", q)
	}
}

func TestLegacyMutablePriceAPIRejectsInjectedPublishedSnapshot(t *testing.T) {
	s, g := routeFixture(t)
	s.imageModels.managedStore = &imageProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")}
	account, e := s.pricingAccount("image", "a")
	if e != nil {
		t.Fatal(e)
	}
	version := publishedPlan(t, routeRetailSubject("image", g.Model), "retail", "image", "per_request", "0.01")
	if e = s.saveModelPrices(testWorkflowContext(), "image", "a", account.revision(), map[string]modelPrice{g.Model: {Plan: &version}}); e == nil {
		t.Fatal("mutable endpoint bypassed price publish")
	}
	if len(s.imageModels.managed[0].Prices) != 0 {
		t.Fatal("rejected plan mutated provider price")
	}
}
