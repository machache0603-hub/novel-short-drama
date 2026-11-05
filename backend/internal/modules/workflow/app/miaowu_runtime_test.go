package app

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/netguard"
)

func fixtureMiaowuCatalog(models []string) []contract.CatalogVideoModel {
	out := make([]contract.CatalogVideoModel, 0, len(models))
	for _, model := range models {
		price := miaowuDocumentPrice(model)
		out = append(out, contract.CatalogVideoModel{Model: model, Modes: miaowu.Modes(model), PricingMode: price.Mode, UnitPrice: price.UnitPrice, ResolutionPrices: price.ResolutionPrices})
	}
	return out
}

func syncFixtureMiaowuCatalog(t *testing.T, r *videoModelRegistry, id string, models []string) {
	t.Helper()
	_, err := r.syncCatalog(context.Background(), id, func(context.Context, string, string, ...netguard.Resolver) ([]contract.CatalogVideoModel, error) {
		return fixtureMiaowuCatalog(models), nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func miaowuRuntimeFixture(t *testing.T) (*service, modelRoute) {
	t.Helper()
	s := newTestService(t)
	s.imageModels = &imageModelRegistry{}
	model := "seedance-2.0-mini"
	s.videoModels.managed = []managedVideoProvider{{ID: "m", Name: "喵呜", Protocol: miaowu.Protocol, Base: "https://api.miaowuai.store", Key: "private-key", PublicBase: "https://app.example.com", Models: []string{model}, Enabled: true, SyncedAt: "2026-10-14T00:00:00Z", Catalog: fixtureMiaowuCatalog([]string{model}), Prices: map[string]modelPrice{model: miaowuDocumentPrice(model)}}}
	g := modelRoute{ID: "r", Name: "测试视频", Kind: "video", Model: model, Enabled: true, Threshold: 5, Members: []routeMember{{Provider: "m", Priority: 1}}}
	s.routes = &routeRegistry{Path: filepath.Join(t.TempDir(), "routes.json"), Groups: []modelRoute{g}}
	s.videoModels.routes = s.routes
	return s, g
}

func TestMiaowuCatalogRuntimeBlocksUnavailableAndUnpricedModels(t *testing.T) {
	for _, tc := range []struct {
		name string
		edit func(*managedVideoProvider)
	}{
		{"unsynced", func(p *managedVideoProvider) { p.SyncedAt = "" }},
		{"removed", func(p *managedVideoProvider) { p.Catalog = nil }},
		{"unsupported", func(p *managedVideoProvider) { p.Catalog[0].Error = "未知必填参数" }},
		{"price missing", func(p *managedVideoProvider) { p.Prices = nil }},
		{"unsupported retail unit", func(p *managedVideoProvider) {
			p.Prices[p.Models[0]] = modelPrice{Mode: "per_token", InputPrice: "1", OutputPrice: "2"}
		}},
		{"missing resolution price", func(p *managedVideoProvider) { delete(p.Prices[p.Models[0]].ResolutionPrices, "720p") }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, g := miaowuRuntimeFixture(t)
			tc.edit(&s.videoModels.managed[0])
			list := s.videoModels.List()
			if len(list) != 1 || list[0].Ready || list[0].ConfigError == "" {
				t.Fatalf("unavailable historical model was hidden or remained executable: %+v", list)
			}
			if err := (routedVideo{s, g.Model}).ValidateConfig(context.Background()); err == nil {
				t.Fatal("preflight accepted unavailable model")
			}
			calls := 0
			var usage meter.Usage
			ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { usage = u; return nil })
			err := s.executeRoute(ctx, "video", g.Model, func(context.Context, routeTarget) error { calls++; return nil })
			if err == nil || calls != 0 || usage.ActualCost != "0" || !usage.Settled {
				t.Fatalf("blocked model reached upstream or remained billed: calls=%d usage=%+v err=%v", calls, usage, err)
			}
			if err := s.validateRoute(&g); err != nil {
				t.Fatalf("existing group must remain editable: %v", err)
			}
		})
	}
}

func TestMiaowuCatalogProviderSnapshotControlsCapabilities(t *testing.T) {
	s, g := miaowuRuntimeFixture(t)
	first := s.videoModels.managed[0]
	first.ID = "a"
	first.Catalog = nil // The same ID exists only on the second authenticated account.
	s.videoModels.managed = append([]managedVideoProvider{first}, s.videoModels.managed...)
	s.routes.Groups[0].Members = []routeMember{{Provider: "a", Priority: 1}, {Provider: "m", Priority: 2}}
	_, targets := s.routeCandidates("video", g.Model)
	if len(targets) != 1 || targets[0].ID != "m" || targets[0].Catalog == nil {
		t.Fatalf("catalog crossed account boundary: %+v", targets)
	}
	targets[0].Catalog.Modes[0].Resolutions[0] = "corrupt"
	targets[0].Catalog.ResolutionPrices["480p"] = "999"
	list := s.videoModels.List()
	if !list[0].Ready || list[0].Modes[0].Resolutions[0] != "480p" || list[0].Price.Min != "0.09" {
		t.Fatalf("snapshot mutation escaped or wrong provider selected: %+v", list)
	}
	if err := (routedVideo{s, g.Model}).ValidateParams(context.Background(), videoParams{DurationSec: 15, Resolution: "480p"}); err != nil {
		t.Fatal(err)
	}
}

func TestMiaowuCatalogDynamicModelRequiresAuthenticatedSnapshot(t *testing.T) {
	s, g := miaowuRuntimeFixture(t)
	model := "doubao-seedance-2.5"
	p := &s.videoModels.managed[0]
	p.Models = []string{model}
	g.ID, g.Model = "", model
	if err := s.validateRoute(&g); err == nil {
		t.Fatal("unknown model accepted without an upstream snapshot")
	}
	p.Catalog[0].Model = model
	for i := range p.Catalog[0].Modes {
		p.Catalog[0].Modes[i].Workflow = model
		p.Catalog[0].Modes[i].DurationMax = 30
	}
	p.Prices[model] = miaowuDocumentPrice("seedance-2.0-mini")
	if err := s.validateRoute(&g); err != nil {
		t.Fatal(err)
	}
	s.routes.Groups[0].Model = model
	list := s.videoModels.List()
	if len(list) != 1 || !list[0].Ready || list[0].Modes[0].DurationMax != 30 || list[0].Model != model {
		t.Fatalf("new schema did not reach user catalog: %+v", list)
	}
	gen := s.videoModels.Resolve("managed:m:" + model)
	if err := videoConfigError(context.Background(), gen); err != nil {
		t.Fatal(err)
	}
	if err := (routedVideo{s, model}).ValidateParams(context.Background(), videoParams{DurationSec: 31}); err == nil {
		t.Fatal("synced duration bound was not enforced")
	}
	if err := (routedVideo{s, model}).ValidateParams(context.Background(), videoParams{DurationSec: 30}); err != nil {
		t.Fatal(err)
	}
}

func TestMiaowuCatalogQueuePreservesAcceptedCapabilitiesAndPrice(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s, g := miaowuRuntimeFixture(t)
		s.slots = newExecutionSlots(RunLimitsDTO{PerUser: 1, PerProvider: 1})
		release, err := s.slots.acquireProvider(context.Background(), providerOrigin(s.videoModels.managed[0].Base))
		if err != nil {
			t.Fatal(err)
		}
		done := make(chan error, 1)
		go func() {
			done <- s.executeRoute(context.Background(), "video", g.Model, func(_ context.Context, p routeTarget) error {
				if p.Catalog.Modes[0].DurationMax != 15 || p.Price.ResolutionPrices["480p"] != "0.09" {
					return context.DeadlineExceeded
				}
				return nil
			})
		}()
		synctest.Wait()
		s.videoModels.mu.Lock()
		p := &s.videoModels.managed[0]
		p.Catalog = fixtureMiaowuCatalog(p.Models)
		for i := range p.Catalog[0].Modes {
			p.Catalog[0].Modes[i].DurationMax = 30
		}
		p.Prices = map[string]modelPrice{g.Model: {Mode: "per_second", ResolutionPrices: map[string]string{"480p": "0.4", "720p": "0.5"}}}
		s.videoModels.mu.Unlock()
		release()
		if err := <-done; err != nil {
			t.Fatalf("queued invocation changed its accepted catalog/price: %v", err)
		}
	})
}

func TestMiaowuCatalogMissingModelProducesActionableError(t *testing.T) {
	s, g := miaowuRuntimeFixture(t)
	s.videoModels.managed[0].Catalog = nil
	err := (routedVideo{s, g.Model}).ValidateConfig(context.Background())
	if err == nil || !strings.Contains(err.Error(), g.Model) || !strings.Contains(err.Error(), "同步") {
		t.Fatalf("unhelpful missing model error: %v", err)
	}
}

func TestMiaowuCatalogModelRemovedWhileQueuedIsNeverSubmitted(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s, g := miaowuRuntimeFixture(t)
		s.slots = newExecutionSlots(RunLimitsDTO{PerUser: 1, PerProvider: 1})
		release, err := s.slots.acquireProvider(context.Background(), providerOrigin(s.videoModels.managed[0].Base))
		if err != nil {
			t.Fatal(err)
		}
		calls := 0
		var receipt meter.Usage
		ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { receipt = u; return nil })
		done := make(chan error, 1)
		go func() {
			done <- s.executeRoute(ctx, "video", g.Model, func(context.Context, routeTarget) error { calls++; return nil })
		}()
		synctest.Wait()
		s.videoModels.mu.Lock()
		s.videoModels.managed[0].Catalog = nil
		s.videoModels.mu.Unlock()
		release()
		if err := <-done; err == nil || calls != 0 || receipt.ActualCost != "0" || !receipt.Settled {
			t.Fatalf("queued removed model was submitted or not settled: calls=%d receipt=%+v err=%v", calls, receipt, err)
		}
	})
}
