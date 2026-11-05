package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	"backend/internal/pkg/netguard"
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
)

func syncTestEntry(model string) contract.CatalogVideoModel {
	return contract.CatalogVideoModel{Model: model, PricingMode: "per_request", UnitPrice: "0.5", Modes: []contract.VideoModeDTO{{ID: "text", Workflow: model, DurationMin: 4, DurationMax: 15, DurationDefault: 5, Resolutions: []string{"720p"}, AspectRatios: []string{"16:9"}}}}
}

func syncTestRegistry(t *testing.T) *videoModelRegistry {
	t.Helper()
	return &videoModelRegistry{managedStore: &videoProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")}, managed: []managedVideoProvider{{ID: "vp", Name: "Miaowu", Protocol: miaowu.Protocol, Base: "https://api.miaowuai.store", Key: "secret-test-key", Models: []string{"old"}, Prices: map[string]modelPrice{"old": {Mode: "per_request", UnitPrice: "12"}}}}}
}

func syncReturning(items ...contract.CatalogVideoModel) catalogDiscoverer {
	return func(context.Context, string, string, ...netguard.Resolver) ([]contract.CatalogVideoModel, error) {
		return items, nil
	}
}

func TestMiaowuSyncPreservesPricesSelectionsAndRemovedHistory(t *testing.T) {
	r := syncTestRegistry(t)
	ctx := context.Background()
	first, err := r.syncCatalog(ctx, "vp", syncReturning(syncTestEntry("old"), syncTestEntry("new")))
	if err != nil || first.SyncedAt == "" || first.Enabled || !first.AutoSync || !slices.Contains(first.Models, "new") {
		t.Fatal(first, err)
	}
	if r.managed[0].Prices["old"].UnitPrice != "12" || r.managed[0].Prices["new"].UnitPrice != "0.5" {
		t.Fatal("site prices overwritten or new price missing")
	}
	// A configured selection explicitly removed by an admin is not re-added.
	r.managed[0].Models = []string{"old"}
	if _, err = r.syncCatalog(ctx, "vp", syncReturning(syncTestEntry("new"), syncTestEntry("next"))); err != nil {
		t.Fatal(err)
	}
	p := r.managed[0]
	if slices.Contains(p.Models, "new") || !slices.Contains(p.Models, "old") || !slices.Contains(p.Models, "next") {
		t.Fatal(p.Models)
	}
	if miaowuCatalogEntry(p, "old") != nil || p.Prices["old"].UnitPrice != "12" {
		t.Fatal("removed metadata/history not preserved correctly")
	}
	if _, err = r.syncCatalog(ctx, "vp", syncReturning(syncTestEntry("next"))); err != nil {
		t.Fatal(err)
	}
	if _, err = r.syncCatalog(ctx, "vp", syncReturning(syncTestEntry("new"), syncTestEntry("next"))); err != nil {
		t.Fatal(err)
	}
	if slices.Contains(r.managed[0].Models, "new") {
		t.Fatal("returning model undid explicit deselection")
	}
	p = r.managed[0]
	stored, err := r.managedStore.Load(ctx)
	if err != nil || !reflect.DeepEqual(stored[0], p) {
		t.Fatal("catalog persistence failed", err)
	}
	raw, _ := json.Marshal(r.adminList())
	if strings.Contains(string(raw), p.Key) {
		t.Fatal("credentials exposed")
	}
}

func TestMiaowuSyncFailureRetainsLastCompleteSnapshot(t *testing.T) {
	r := syncTestRegistry(t)
	ctx := context.Background()
	if _, err := r.syncCatalog(ctx, "vp", syncReturning(syncTestEntry("old"))); err != nil {
		t.Fatal(err)
	}
	before := r.managed[0]
	view, err := r.syncCatalog(ctx, "vp", func(context.Context, string, string, ...netguard.Resolver) ([]contract.CatalogVideoModel, error) {
		return nil, errors.New("upstream secret-test-key unavailable")
	})
	if err != nil || view.SyncError == "" || strings.Contains(view.SyncError, before.Key) {
		t.Fatal(view, err)
	}
	if !reflect.DeepEqual(r.managed[0].Catalog, before.Catalog) || r.managed[0].SyncedAt != before.SyncedAt {
		t.Fatal("failed sync replaced catalog")
	}
}

func TestMiaowuDiscreteDurationRepairPreservesRetailPrice(t *testing.T) {
	r := syncTestRegistry(t)
	model := "doubao-seedance-2.0"
	r.managed[0].Models = []string{model}
	r.managed[0].Catalog = []contract.CatalogVideoModel{{Model: model, Error: "时长参数约束暂不支持"}}
	r.managed[0].Prices = map[string]modelPrice{model: {Mode: "per_request", UnitPrice: "3", ResolutionPrices: map[string]string{"720p": "3"}}}
	entry := syncTestEntry(model)
	entry.UnitPrice = "2.2"
	entry.ResolutionPrices = map[string]string{"720p": "2.2"}
	entry.Modes[0].DurationMin = 5
	entry.Modes[0].DurationOptions = []int{5, 10, 15}
	if _, err := r.syncCatalog(context.Background(), "vp", syncReturning(entry)); err != nil {
		t.Fatal(err)
	}
	p := r.managed[0]
	if err := miaowuRuntimeError(p, model); err != nil {
		t.Fatal(err)
	}
	if p.Prices[model].UnitPrice != "3" || p.Prices[model].ResolutionPrices["720p"] != "3" {
		t.Fatal("retail price overwritten")
	}
	stored, err := r.managedStore.Load(context.Background())
	if err != nil || !reflect.DeepEqual(stored[0].Catalog, p.Catalog) {
		t.Fatal("discrete capabilities not persisted", err)
	}
	entry.Modes[0].DurationOptions[0] = 6
	if p.Catalog[0].Modes[0].DurationOptions[0] != 5 {
		t.Fatal("catalog duration snapshot shared with discoverer")
	}
}

func TestMiaowuSyncDeduplicatesAndMergesConcurrentPriceEdit(t *testing.T) {
	r := syncTestRegistry(t)
	ctx := context.Background()
	_, err := r.syncCatalog(ctx, "vp", func(context.Context, string, string, ...netguard.Resolver) ([]contract.CatalogVideoModel, error) {
		if _, e := r.syncCatalog(ctx, "vp", syncReturning()); e == nil {
			t.Fatal("duplicate sync allowed")
		}
		r.mu.Lock()
		r.managed[0].Prices = map[string]modelPrice{"old": {Mode: "per_request", UnitPrice: "99"}}
		r.mu.Unlock()
		return []contract.CatalogVideoModel{syncTestEntry("old")}, nil
	})
	if err != nil || r.managed[0].Prices["old"].UnitPrice != "99" {
		t.Fatal("concurrent edit overwritten", err)
	}
	_, err = r.syncCatalog(ctx, "vp", func(context.Context, string, string, ...netguard.Resolver) ([]contract.CatalogVideoModel, error) {
		r.mu.Lock()
		r.managed[0].Key = "replacement-key"
		r.mu.Unlock()
		return []contract.CatalogVideoModel{syncTestEntry("wrong-account-result")}, nil
	})
	if err == nil || miaowuCatalogEntry(r.managed[0], "wrong-account-result") != nil {
		t.Fatal("obsolete account sync applied")
	}
}

func TestMiaowuSaveIgnoresForgedCatalogAndClearsCredentialSnapshot(t *testing.T) {
	r := syncTestRegistry(t)
	ctx := context.Background()
	if _, err := r.syncCatalog(ctx, "vp", syncReturning(syncTestEntry("old"))); err != nil {
		t.Fatal(err)
	}
	p := r.managed[0]
	p.Catalog = []contract.CatalogVideoModel{syncTestEntry("forged")}
	p.Key = ""
	if _, err := r.saveManaged(ctx, p.ID, p); err != nil {
		t.Fatal(err)
	}
	if miaowuCatalogEntry(r.managed[0], "forged") != nil || miaowuCatalogEntry(r.managed[0], "old") == nil {
		t.Fatal("trusted submitted catalog")
	}
	p = r.managed[0]
	p.Key = "different-key"
	if _, err := r.saveManaged(ctx, p.ID, p); err != nil {
		t.Fatal(err)
	}
	if r.managed[0].SyncedAt != "" || len(r.managed[0].Catalog) != 0 {
		t.Fatal("old credentials catalog retained")
	}
	blocked := syncTestEntry("unknown-schema")
	blocked.Error = "needs adaptation"
	if _, err := r.syncCatalog(ctx, p.ID, syncReturning(blocked)); err != nil {
		t.Fatal(err)
	}
	if slices.Contains(r.managed[0].Models, blocked.Model) {
		t.Fatal("unsupported model automatically configured")
	}
}
