package miaowu

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"strings"
	"testing"

	"backend/internal/modules/workflow/internal/task/contract"
)

func currentCatalog(t *testing.T) map[string]catalogItem {
	t.Helper()
	data, err := os.ReadFile("testdata/catalog-2026-10-14.json")
	if err != nil {
		t.Fatal(err)
	}
	var items map[string]catalogItem
	if err := json.Unmarshal(data, &items); err != nil {
		t.Fatal(err)
	}
	return items
}

func parseCurrent(t *testing.T, model string) contract.CatalogVideoModel {
	t.Helper()
	item := currentCatalog(t)[model]
	entry := contract.CatalogVideoModel{Model: item.ID}
	if err := parseCatalogSchema(&entry, item.Schema); err != nil {
		t.Fatal(err)
	}
	if err := parseCatalogPricing(&entry, item.Pricing); err != nil {
		t.Fatal(err)
	}
	return entry
}

func catalogResponse(items ...catalogItem) string {
	data, _ := json.Marshal(struct {
		Data []catalogItem `json:"data"`
	}{items})
	return string(data)
}

func TestDiscoverCurrentCatalogAndGenerationCapabilities(t *testing.T) {
	fixtures := currentCatalog(t)
	items := make([]catalogItem, 0, len(fixtures))
	for _, item := range fixtures {
		items = append(items, item)
	}
	calls := 0
	s := setup(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.Method != "GET" || r.URL.String() != "https://api.miaowuai.store/v1/dream/model_list?type=video" || r.Header.Get("Authorization") != "Bearer test-secret-key" {
			t.Fatal(r.Method, r.URL, "unexpected discovery request")
		}
		return response(200, catalogResponse(items...)), nil
	})
	entries, err := s.discover(context.Background())
	if err != nil || len(entries) != 12 || calls != 1 {
		t.Fatal(entries, err, calls)
	}
	previous := ""
	for _, entry := range entries {
		if entry.Error != "" || entry.Model <= previous || !validCatalogModes(entry) {
			t.Fatal(entry)
		}
		previous = entry.Model
		g := NewWithCatalog("https://api.miaowuai.store", "test", entry.Model, &entry)
		if err := g.ValidateConfig(context.Background()); err != nil {
			t.Fatal(entry.Model, err)
		}
		mode := entry.Modes[0]
		if err := g.ValidateParams(context.Background(), contract.VideoParamsDTO{DurationSec: mode.DurationMax}); err != nil {
			t.Fatal(entry.Model, err)
		}
		if err := g.ValidateParams(context.Background(), contract.VideoParamsDTO{DurationSec: mode.DurationMax + 1}); err == nil {
			t.Fatal("accepted excessive duration", entry.Model)
		}
	}
	mini := parseCurrent(t, "seedance-2.0-mini-deal")
	if mini.Modes[0].DurationMax != 15 || mini.PromptMax != 2000 || mini.PricingMode != "per_request" || mini.UnitPrice != "0.5" {
		t.Fatal(mini)
	}
	deal := parseCurrent(t, "seedance-2.5-deal")
	if deal.Modes[0].DurationMax != 30 || deal.Modes[1].VideoMax != 10 || deal.PricingMode != "per_request" || deal.ResolutionPrices["480p"] != "4" || deal.ResolutionPrices["720p"] != "6" {
		t.Fatal(deal)
	}
	pro := parseCurrent(t, "seedance-2.5-pro")
	if pro.PricingMode != "per_second" || pro.ResolutionPrices["480p"] != "0.3" || pro.PromptMax != 5000 || len(pro.Modes[0].AspectRatios) != 6 {
		t.Fatal(pro)
	}
	mini = parseCurrent(t, "seedance-2.0-mini")
	if mini.ResolutionPrices["480p"] != "0.09" || mini.ResolutionPrices["720p"] != "0.2" {
		t.Fatal("used raw USD instead of CNY display", mini)
	}
}

func TestCatalogSnapshotIsIndependentAndMissingModelsRejected(t *testing.T) {
	legacy := New("https://api.miaowuai.store", "", "seedance-2.0-mini")
	if modes, mode := legacy.Modes(); len(modes) != 2 || mode != "text" || legacy.ValidateConfig(context.Background()) == nil {
		t.Fatal("legacy configuration must show capabilities while rejecting missing credentials")
	}
	entry := parseCurrent(t, "doubao-seedance-2.0-mini")
	g := NewWithCatalog("https://api.miaowuai.store/v1", "secret", entry.Model, &entry)
	entry.Modes[0].Resolutions[0] = "1080p"
	entry.Modes[0].DurationMax = 99
	modes, mode := g.Modes()
	if mode != "text" || modes[0].Resolutions[0] != "720p" || modes[0].DurationMax != 15 {
		t.Fatal(modes)
	}
	modes[0].Resolutions[0] = "changed"
	if err := g.ValidateParams(context.Background(), contract.VideoParamsDTO{Resolution: "720p"}); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		model string
		entry *contract.CatalogVideoModel
	}{
		{"dola-seedance-2.0-fast", nil},
		{"seedance-2.0-mini", &entry},
		{entry.Model, &contract.CatalogVideoModel{Model: entry.Model}},
		{entry.Model, &contract.CatalogVideoModel{Model: entry.Model, Error: "unsupported condition"}},
	} {
		g := NewWithCatalog("https://api.miaowuai.store", "secret", tc.model, tc.entry)
		if g.ValidateConfig(context.Background()) == nil {
			t.Fatal("accepted absent or invalid snapshot", tc)
		}
		if modes, _ := g.Modes(); len(modes) != 0 {
			t.Fatal(modes)
		}
	}
}

func TestCatalogNewModelUsesExactIDAndPromptLimitBeforeSubmit(t *testing.T) {
	entry := parseCurrent(t, "seedance-2.0-mini-deal")
	g := NewWithCatalog("https://api.miaowuai.store", "secret", entry.Model, &entry)
	calls := 0
	g.client.Transport = transportFunc(func(r *http.Request) (*http.Response, error) {
		calls++
		var body map[string]any
		if r.Method != "POST" || r.URL.Path != "/v1/videos" || json.NewDecoder(r.Body).Decode(&body) != nil {
			t.Fatal(r.Method, r.URL)
		}
		if body["model"] != "seedance-2.0-mini-deal" || body["seconds"] != float64(15) || body["resolution"] != "720p" || len(body) != 5 {
			t.Fatal(body)
		}
		return response(404, `{"error":"model not found"}`), nil
	})
	_, _, err := g.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: strings.Repeat("中", 2001)})
	if err == nil || calls != 0 {
		t.Fatal(calls, err)
	}
	_, _, err = g.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: strings.Repeat("中", 2000), Params: contract.VideoParamsDTO{DurationSec: 15}})
	if err == nil || calls != 1 || !strings.Contains(err.Error(), "404") {
		t.Fatal(calls, err)
	}
}

func TestCatalogUnsupportedSchemaAndPricingFailClosed(t *testing.T) {
	item := currentCatalog(t)["seedance-2.0-mini"]
	for _, tc := range []struct {
		name                   string
		replaceFrom, replaceTo string
		pricing                bool
	}{
		{"conditional", `"additionalProperties": false`, `"if": {}, "additionalProperties": false`, false},
		{"mode", `"prompt": {`, `"mode": {"type":"string","enum":["a","b"]}, "prompt": {`, false},
		{"new required", `"required": ["prompt"]`, `"required": ["prompt", "seed"]`, false},
		{"null required", `"required": ["prompt"]`, `"required": null`, false},
		{"reference minimum", `"minItems": 0`, `"minItems": 1`, false},
		{"prompt regex", `"prompt": {"type": "string"}`, `"prompt": {"type":"string","pattern":"x"}`, false},
		{"prompt max zero", `"prompt": {"type": "string"}`, `"prompt": {"type":"string","maxLength":0}`, false},
		{"version", `"x-dream-schema-version": 1`, `"x-dream-schema-version": 2`, false},
		{"tiered pricing", `"price": 0.09`, `"seconds_max": 10, "price": 0.09`, true},
		{"USD pricing", `"currency": "CNY"`, `"currency": "USD"`, true},
		{"unknown price condition", `"price": 0.09`, `"mode": "slow", "price": 0.09`, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			copy := item
			if tc.pricing {
				copy.Pricing = []byte(strings.Replace(string(copy.Pricing), tc.replaceFrom, tc.replaceTo, 1))
			} else {
				copy.Schema = []byte(strings.Replace(string(copy.Schema), tc.replaceFrom, tc.replaceTo, 1))
			}
			if string(copy.Pricing) == string(item.Pricing) && string(copy.Schema) == string(item.Schema) {
				t.Fatal("mutation did not apply")
			}
			s := setup(func(*http.Request) (*http.Response, error) { return response(200, catalogResponse(copy)), nil })
			entries, err := s.discover(context.Background())
			if err != nil || len(entries) != 1 || entries[0].Error == "" {
				t.Fatal(entries, err)
			}
			if NewWithCatalog("https://api.miaowuai.store", "secret", copy.ID, &entries[0]).ValidateConfig(context.Background()) == nil {
				t.Fatal("unsupported model allowed")
			}
		})
	}
}

func TestCatalogFallbackSchemaAndStructuralFailures(t *testing.T) {
	item := currentCatalog(t)["seedance-2.0-mini"]
	for _, body := range []string{`{}`, `{"data":null}`, `{"data":{}}`, `{"data":[null]}`, catalogResponse(item, item)} {
		s := setup(func(*http.Request) (*http.Response, error) { return response(200, body), nil })
		_, err := s.discover(context.Background())
		if err == nil {
			t.Fatal("accepted bad list", body)
		}
	}
	calls := 0
	s := setup(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.Method != "GET" {
			t.Fatal(r.Method)
		}
		if r.URL.Path == "/v1/dream/model_list" {
			return response(200, catalogResponse(catalogItem{ID: item.ID, Type: "video"})), nil
		}
		if r.URL.Path != "/v1/dream/model_schema" || r.URL.Query().Get("model") != item.ID {
			t.Fatal(r.URL)
		}
		data, _ := json.Marshal(struct {
			Data catalogItem `json:"data"`
		}{item})
		return response(200, string(data)), nil
	})
	entries, err := s.discover(context.Background())
	if err != nil || len(entries) != 1 || entries[0].Error != "" || calls != 2 {
		t.Fatal(entries, err, calls)
	}
	if s.client.CheckRedirect(nil, nil) != http.ErrUseLastResponse {
		t.Fatal("discovery client follows redirects with credentials")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err = Discover(ctx, "https://api.miaowuai.store", "secret")
	if !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	for _, base := range []string{"http://api.miaowuai.store", "https://other.example", "https://api.miaowuai.store/other", "https://api.miaowuai.store?key=secret"} {
		if _, err := Discover(context.Background(), base, "secret"); err == nil {
			t.Fatal(base)
		}
	}
}

func TestCatalogNetworkErrorsKeepSecretsPrivate(t *testing.T) {
	for _, status := range []int{301, 401, 429, 503} {
		s := setup(func(*http.Request) (*http.Response, error) {
			return response(status, `{"error":"test-secret-key https://api.miaowuai.store?key=private-secret"}`), nil
		})
		_, err := s.discover(context.Background())
		if err == nil || strings.Contains(err.Error(), "test-secret-key") || strings.Contains(err.Error(), "private-secret") {
			t.Fatal(err)
		}
	}
	s := setup(func(*http.Request) (*http.Response, error) { return response(200, strings.Repeat("x", (4<<20)+1)), nil })
	if _, err := s.discover(context.Background()); err == nil {
		t.Fatal("accepted oversized response")
	}
	// Lists intentionally exclude unrelated vendors even if returned by the API.
	s = setup(func(*http.Request) (*http.Response, error) {
		return response(200, catalogResponse(catalogItem{ID: "other-video", Type: "video"})), nil
	})
	entries, err := s.discover(context.Background())
	if err != nil || len(entries) != 0 {
		t.Fatal(entries, err)
	}
}
