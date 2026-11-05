package app

import (
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/ctxutil"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
)

func TestImageFlareCatalogIncrementalConfigurationPreservesExistingAccount(t *testing.T) {
	ctx := context.Background()
	const original = "b/gpt-image-2"
	wanted := []string{"gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst"}
	r := &imageModelRegistry{managedStore: &imageProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")}}
	provider, err := r.saveManaged(ctx, "", managedImageProvider{Name: "原图片服务", Protocol: imagegen.ProtocolTasks, Base: "https://images.example.com", Key: "private-key", Models: []string{original}})
	if err != nil {
		t.Fatal(err)
	}
	if err = r.enableManaged(ctx, provider.ID, true); err != nil {
		t.Fatal(err)
	}
	s := newTestService(t)
	s.imageModels = r
	s.routes = &routeRegistry{Groups: []modelRoute{{ID: "old", Name: "旧分组", Kind: "image", Model: original, Enabled: true, Members: []routeMember{{Provider: provider.ID, Priority: 1}}}}}
	oldPrice := modelPrice{Mode: "per_request", UnitPrice: "0.25"}
	account, _ := s.pricingAccount("image", provider.ID)
	if err = s.saveModelPrices(ctx, "image", provider.ID, account.revision(), map[string]modelPrice{original: oldPrice}); err != nil {
		t.Fatal(err)
	}
	admission, err := s.admitRoute("image", original)
	if err != nil {
		t.Fatal(err)
	}
	defer admission.release()
	oldGroups, _ := json.Marshal(s.routes.List())
	data := make([]map[string]string, 0, len(wanted)+1)
	for _, model := range append(slices.Clone(wanted), "unlisted-image") {
		data = append(data, map[string]string{"id": model})
	}
	raw, _ := json.Marshal(map[string]any{"data": data})
	client := &http.Client{Transport: discoveryTransport(func(req *http.Request) (*http.Response, error) {
		if req.Method != "GET" || req.URL.Path != "/v1/models" {
			t.Fatal("discovery must not submit a paid request")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(raw)))}, nil
	})}
	discovered, err := discoverImageModels(ctx, client, "https://images.example.com", "private-key", imagegen.ProtocolTasks)
	if err != nil {
		t.Fatal(err)
	}
	models := []string{original}
	for _, model := range discovered {
		if model.Supported {
			models = append(models, model.ID)
		}
	}
	if !reflect.DeepEqual(models, append([]string{original}, wanted...)) {
		t.Fatal("missing supported upstream models or imported unknown model", models)
	}
	// Updating the list with a blank key retains credentials, enablement and all
	// existing retail prices. It does not rewrite an existing route or history.
	_, err = r.saveManaged(ctx, provider.ID, managedImageProvider{Name: provider.Name, Protocol: provider.Protocol, Base: provider.Base, Models: models})
	if err != nil {
		t.Fatal(err)
	}
	stored, err := r.managedStore.Load(ctx)
	if err != nil || len(stored) != 1 || stored[0].Key != "private-key" || !stored[0].Enabled || !reflect.DeepEqual(stored[0].Models, models) || !reflect.DeepEqual(stored[0].Prices, map[string]modelPrice{original: oldPrice}) {
		t.Fatal("incremental model import changed prior account data", err)
	}
	groups, _ := json.Marshal(s.routes.List())
	if string(groups) != string(oldGroups) || len(admission.targets) != 1 || admission.targets[0].Key != "private-key" || admission.targets[0].Price == nil || admission.targets[0].Price.UnitPrice != "0.25" {
		t.Fatal("incremental import changed active request snapshot or routes")
	}
	listed, err := s.ImageModels(testWorkflowContext())
	if err != nil || len(listed.List) != 1 || listed.List[0].Ref != "route-image:"+original {
		t.Fatal("model import automatically published new models", err)
	}
	account, _ = s.pricingAccount("image", provider.ID)
	rows := accountPricingRows(ctx, account)
	if len(rows) != 4 {
		t.Fatal("pricing does not include configured models", len(rows))
	}
	for _, row := range rows {
		if row.Model == original {
			if row.Price == nil || row.Price.UnitPrice != "0.25" {
				t.Fatal("existing retail price lost")
			}
			continue
		}
		if row.Price != nil {
			t.Fatal("model import invented a new price", row.Model)
		}
		if row.Mode != "per_request" || !reflect.DeepEqual(row.BillingModes, []string{"per_request", "per_token"}) {
			t.Fatal("new model pricing choices unavailable", row)
		}
		for _, price := range []modelPrice{{Mode: "per_request", UnitPrice: "0.345678"}, {Mode: "per_token", InputPrice: "1", OutputPrice: "2"}} {
			if err = validateModelPricingRow(price, row); err != nil {
				t.Fatal("manual retail pricing needs no upstream quote", row.Model, err)
			}
		}
		if err = validateModelPricingRow(modelPrice{Mode: "per_request"}, row); err == nil {
			t.Fatal("blank retail price accepted", row.Model)
		}
		g := modelRoute{Name: row.Model, Kind: "image", Model: row.Model, Enabled: true, Members: []routeMember{{Provider: provider.ID, Priority: 1}}}
		if err = s.validateRoute(&g); err != nil {
			t.Fatal("new upstream model cannot be configured as a route", row.Model, err)
		}
	}
}

func TestImageFlareUnpricedModelsDoNotBlockPartialRetailUpdate(t *testing.T) {
	s := newTestService(t)
	models := []string{"b/gpt-image-2", "gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst"}
	s.imageModels = &imageModelRegistry{
		managedStore: &imageProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")},
		managed:      []managedImageProvider{{ID: "p", Protocol: imagegen.ProtocolTasks, Base: "https://images.example.com", Key: "original-key", Enabled: true, Models: models, Prices: map[string]modelPrice{models[0]: {Mode: "per_request", UnitPrice: "0.25"}}}},
	}
	mux := http.NewServeMux()
	(&Module{svc: s}).registerModelPricingUsing(mux, func(context.Context, pricingAccount) map[string]*upstreamPriceReference {
		t.Fatal("saving a retail price must not fetch upstream quotes")
		return nil
	})
	for _, model := range []string{"b/gpt-image-2", "gpt-image-2.5-flare"} {
		before, _ := s.pricingAccount("image", "p")
		price := modelPrice{Mode: "per_request", UnitPrice: "0.345678"}
		body, _ := json.Marshal(map[string]any{"revision": before.revision(), "prices": map[string]modelPrice{model: price}})
		req := httptest.NewRequest(http.MethodPut, "/api/admin/model-prices/image/p", strings.NewReader(string(body)))
		req = req.WithContext(ctxutil.WithCurrentUser(req.Context(), ctxutil.User{ID: 1, Role: "admin"}))
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, req)
		if w.Code != http.StatusOK {
			t.Fatal("unrelated unpriced models blocked saving one price", model, w.Code, w.Body.String())
		}
		after, _ := s.pricingAccount("image", "p")
		if !reflect.DeepEqual(after.Prices[model], price) || after.Key != before.Key || !reflect.DeepEqual(after.Models, before.Models) {
			t.Fatal("partial price update did not retain provider settings")
		}
		for _, row := range accountPricingRows(context.Background(), after) {
			if row.Model == "gpt-image-2" || row.Model == "gpt-image-2.5-sunburst" {
				if row.Price != nil || row.Mode != "per_request" {
					t.Fatal("unpriced model received an implicit zero/old price", row)
				}
			}
		}
		for previousModel, previousPrice := range before.Prices {
			if previousModel != model && !reflect.DeepEqual(after.Prices[previousModel], previousPrice) {
				t.Fatal("partial update changed a different model's price", previousModel)
			}
		}
	}
}

func TestImageFlareModelsHaveProtocolSpecificCapabilities(t *testing.T) {
	for _, model := range []string{"gpt-image-2.5-flare", "gpt-image-2.5-sunburst"} {
		c := imagegen.Capabilities(imagegen.ProtocolTasks, model)
		if c == nil || !reflect.DeepEqual(c.Resolutions, []string{"1K", "2K", "4K"}) || !reflect.DeepEqual(c.Qualities, []string{"auto", "low", "medium", "high", "xhigh", "max"}) || len(c.AspectRatios) != 10 || c.MaxReferences != 14 || c.DefaultQuality != "auto" {
			t.Fatal("missing async image model parameters", model, c)
		}
		if imagegen.Capabilities(imagegen.ProtocolXuetian, model) != nil {
			t.Fatal("new async models leaked to unsupported synchronous protocol", model)
		}
	}
}
