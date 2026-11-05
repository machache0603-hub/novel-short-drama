package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	"backend/internal/pkg/ctxutil"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestModelPricingResolutionValidationDetails(t *testing.T) {
	row := modelPricingRow{Model: "seedance-2.0", Mode: "per_second", Resolutions: []string{"480p", "720p"}}
	for _, tc := range []struct {
		name   string
		price  modelPrice
		pieces []string
	}{
		{"missing", modelPrice{Mode: "per_second", ResolutionPrices: map[string]string{"720p": "0.2"}}, []string{"缺少", "480p"}},
		{"extra", modelPrice{Mode: "per_second", ResolutionPrices: map[string]string{"480p": "0.1", "720p": "0.2", "1080p": "0.3"}}, []string{"不支持", "1080p"}},
		{"same count but wrong keys", modelPrice{Mode: "per_second", ResolutionPrices: map[string]string{"480p": "0.1", "1080p": "0.3"}}, []string{"缺少", "720p", "不支持", "1080p"}},
		{"blank", modelPrice{Mode: "per_second", ResolutionPrices: map[string]string{"480p": " ", "720p": "0"}}, []string{"缺少", "480p"}},
		{"base is not a resolution fallback", modelPrice{Mode: "per_second", UnitPrice: "8"}, []string{"缺少", "480p", "720p"}},
		{"negative", modelPrice{Mode: "per_second", ResolutionPrices: map[string]string{"480p": "-0.1", "720p": "0.2"}}, []string{"480p", "非负金额"}},
		{"precision", modelPrice{Mode: "per_second", ResolutionPrices: map[string]string{"480p": "0.1234567", "720p": "0.2"}}, []string{"480p", "最多 6 位小数"}},
		{"old mode", modelPrice{Mode: "per_request", UnitPrice: "8"}, []string{"计费方式"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := validateModelPricingRow(tc.price, row)
			if err == nil {
				t.Fatal("invalid price accepted")
			}
			for _, piece := range tc.pieces {
				if !strings.Contains(err.Error(), piece) {
					t.Fatalf("missing detail %q: %s", piece, err)
				}
			}
		})
	}
	if err := validateModelPricingRow(modelPrice{Mode: "per_second", ResolutionPrices: map[string]string{"480p": "0", "720p": "0.123456"}}, row); err != nil {
		t.Fatal("valid free/decimal prices rejected", err)
	}
}

func TestModelPricingResolutionCatalogMigration(t *testing.T) {
	s := newTestService(t)
	provider := managedVideoProvider{ID: "vp-migrate", Protocol: miaowu.Protocol, Base: "https://api.miaowuai.store", Key: "private-key", SyncedAt: "2026-10-14T01:00:00Z",
		Models: []string{"seedance-2.0", "seedance-2.5-deal", "seedance-2.5-pro", "untouched"},
		Prices: map[string]modelPrice{
			"seedance-2.0":      {Mode: "per_second", ResolutionPrices: map[string]string{"720p": "0.2", "1080p": "0.3"}},
			"seedance-2.5-deal": {Mode: "per_request", UnitPrice: "8"},
			"seedance-2.5-pro":  {Mode: "per_request", UnitPrice: "8"},
			"untouched":         {Mode: "per_second", ResolutionPrices: map[string]string{"1080p": "11"}},
		},
	}
	for _, model := range provider.Models {
		mode := "per_second"
		if model == "seedance-2.5-deal" {
			mode = "per_request"
		}
		provider.Catalog = append(provider.Catalog, contract.CatalogVideoModel{Model: model, PricingMode: mode, ResolutionPrices: map[string]string{"480p": "0.1", "720p": "0.2"}, Modes: []contract.VideoModeDTO{{Resolutions: []string{"480p", "720p"}}}})
	}
	s.videoModels = &videoModelRegistry{managed: []managedVideoProvider{provider}, managedStore: &videoProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")}}
	mux := http.NewServeMux()
	(&Module{svc: s}).registerModelPricing(mux)
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"})
	call := func(method, body string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(method, "/api/admin/model-prices/video/vp-migrate", strings.NewReader(body)).WithContext(ctx))
		return w
	}
	put := func(revision, model string, price modelPrice) *httptest.ResponseRecorder {
		body, _ := json.Marshal(map[string]any{"revision": revision, "prices": map[string]modelPrice{model: price}})
		return call("PUT", string(body))
	}
	initial, _ := s.pricingAccount("video", provider.ID)
	if w := call("GET", ""); w.Code != http.StatusOK {
		t.Fatal(w.Code, w.Body.String())
	}
	after, _ := s.pricingAccount("video", provider.ID)
	if initial.revision() != after.revision() || after.Prices["seedance-2.0"].ResolutionPrices["1080p"] != "0.3" {
		t.Fatal("GET normalized saved prices")
	}
	for _, tc := range []struct {
		name, model string
		price       modelPrice
		pieces      []string
	}{
		{"edited obsolete", "seedance-2.0", modelPrice{Mode: "per_second", ResolutionPrices: map[string]string{"480p": "0.4", "720p": "0.5", "1080p": "0.9"}}, []string{"不支持", "1080p"}},
		{"unknown key", "seedance-2.0", modelPrice{Mode: "per_second", ResolutionPrices: map[string]string{"480p": "0.4", "720p": "0.5", "4k": "0.3"}}, []string{"不支持", "4k"}},
		{"missing current", "seedance-2.0", modelPrice{Mode: "per_second", ResolutionPrices: map[string]string{"720p": "0.5", "1080p": "0.3"}}, []string{"缺少", "480p"}},
		{"deal missing tier", "seedance-2.5-deal", modelPrice{Mode: "per_request", UnitPrice: "8", ResolutionPrices: map[string]string{"480p": "9"}}, []string{"缺少", "720p"}},
		{"pro unsupported mode", "seedance-2.5-pro", modelPrice{Mode: "per_token", InputPrice: "1", OutputPrice: "2"}, []string{"计费方式"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := put(initial.revision(), tc.model, tc.price)
			var payload struct {
				Code    int    `json:"code"`
				Message string `json:"message"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &payload); err != nil || w.Code != http.StatusBadRequest || payload.Code != 60027 || !strings.Contains(payload.Message, tc.model) || strings.Contains(payload.Message, "图片生成") {
				t.Fatal("wrong price error", w.Code, w.Body.String(), err)
			}
			for _, piece := range tc.pieces {
				if !strings.Contains(payload.Message, piece) {
					t.Fatal("missing useful error detail", piece, payload.Message)
				}
			}
			account, _ := s.pricingAccount("video", provider.ID)
			if account.revision() != initial.revision() {
				t.Fatal("failed request changed persisted prices")
			}
		})
	}
	// Old, open tabs keep a hidden 1080p key. Matching saved values may be
	// removed only on this explicit update; edited current tiers must survive.
	request := modelPrice{Mode: "per_second", ResolutionPrices: map[string]string{"480p": "0.4", "720p": "0.5", "1080p": "0.3"}}
	if w := put(initial.revision(), "seedance-2.0", request); w.Code != http.StatusOK {
		t.Fatal("old tab migration failed", w.Code, w.Body.String())
	}
	stored, err := s.videoModels.managedStore.Load(ctx)
	if err != nil || len(stored) != 1 {
		t.Fatal("save failed", err)
	}
	if !reflect.DeepEqual(stored[0].Prices["seedance-2.0"].ResolutionPrices, map[string]string{"480p": "0.4", "720p": "0.5"}) || !reflect.DeepEqual(stored[0].Catalog, provider.Catalog) || stored[0].Key != provider.Key {
		t.Fatal("wrong saved migration", stored)
	}
	for _, model := range []string{"seedance-2.5-deal", "seedance-2.5-pro", "untouched"} {
		if !reflect.DeepEqual(stored[0].Prices[model], provider.Prices[model]) {
			t.Fatal("unsubmitted price changed", model)
		}
	}
	if request.ResolutionPrices["1080p"] != "0.3" || provider.Prices["seedance-2.0"].ResolutionPrices["1080p"] != "0.3" {
		t.Fatal("migration mutated a request or saved snapshot in place")
	}
	if w := put(initial.revision(), "seedance-2.0", request); w.Code == http.StatusOK {
		t.Fatal("compatibility bypassed revision guard")
	}
	for _, tc := range []struct{ model, mode string }{{"seedance-2.5-deal", "per_request"}, {"seedance-2.5-pro", "per_second"}} {
		account, _ := s.pricingAccount("video", provider.ID)
		price := modelPrice{Mode: tc.mode, ResolutionPrices: map[string]string{"480p": "0", "720p": "1.123456"}}
		if w := put(account.revision(), tc.model, price); w.Code != http.StatusOK {
			t.Fatal("new catalog price shape rejected", w.Code, w.Body.String())
		}
		account, _ = s.pricingAccount("video", provider.ID)
		if !reflect.DeepEqual(account.Prices[tc.model], price) {
			t.Fatal("changed saved amount", account.Prices[tc.model])
		}
	}
	// The UI saves multiple edited rows together. Any invalid row must prevent
	// the entire batch from being written, regardless of map iteration order.
	beforeBatch, _ := s.pricingAccount("video", provider.ID)
	batch := map[string]modelPrice{
		"seedance-2.0":      {Mode: "per_second", ResolutionPrices: map[string]string{"480p": "0.6", "720p": "0.7"}},
		"seedance-2.5-deal": {Mode: "per_request", ResolutionPrices: map[string]string{"480p": "4"}},
		"seedance-2.5-pro":  {Mode: "per_second", ResolutionPrices: map[string]string{"480p": "0.7", "720p": "0.8"}},
	}
	body, _ := json.Marshal(map[string]any{"revision": beforeBatch.revision(), "prices": batch})
	if w := call("PUT", string(body)); w.Code != http.StatusBadRequest || !strings.Contains(w.Body.String(), "seedance-2.5-deal") || !strings.Contains(w.Body.String(), "720p") {
		t.Fatal("invalid batch accepted or missing model detail", w.Code, w.Body.String())
	}
	afterBatch, _ := s.pricingAccount("video", provider.ID)
	if afterBatch.revision() != beforeBatch.revision() {
		t.Fatal("part of a rejected price batch was written")
	}
	batch["seedance-2.5-deal"].ResolutionPrices["720p"] = "6"
	body, _ = json.Marshal(map[string]any{"revision": beforeBatch.revision(), "prices": batch})
	if w := call("PUT", string(body)); w.Code != http.StatusOK {
		t.Fatal("valid three-model batch rejected", w.Code, w.Body.String())
	}
	stored, err = s.videoModels.managedStore.Load(ctx)
	if err != nil || len(stored) != 1 {
		t.Fatal("batch persistence failed", err)
	}
	for model, price := range batch {
		if !reflect.DeepEqual(stored[0].Prices[model], price) {
			t.Fatal("batch changed the configured prices", model)
		}
	}
	if !reflect.DeepEqual(stored[0].Prices["untouched"], provider.Prices["untouched"]) || !reflect.DeepEqual(stored[0].Catalog, provider.Catalog) {
		t.Fatal("batch changed an unsubmitted price or upstream catalog")
	}
}
