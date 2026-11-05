package app

import (
	"backend/internal/modules/workflow/domain"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func TestModelDisplayPriceRange(t *testing.T) {
	price := func(value string) *modelPrice { return &modelPrice{Mode: "per_request", UnitPrice: value} }
	want := func(mode, min, max string) *domain.ModelPriceDTO {
		return &domain.ModelPriceDTO{Mode: mode, ModelRequestPriceDTO: domain.ModelRequestPriceDTO{Min: min, Max: max}}
	}
	token := func(inMin, inMax, outMin, outMax string) *domain.ModelPriceDTO {
		return &domain.ModelPriceDTO{Mode: "per_token", Input: &domain.ModelRequestPriceDTO{Min: inMin, Max: inMax}, Output: &domain.ModelRequestPriceDTO{Min: outMin, Max: outMax}}
	}
	for _, tc := range []struct {
		name   string
		prices []*modelPrice
		want   *domain.ModelPriceDTO
	}{
		{"single", []*modelPrice{price("0.65")}, want("per_request", "0.65", "0.65")},
		{"numeric range", []*modelPrice{price("10"), price("2"), price("0.000001")}, want("per_request", "0.000001", "10")},
		{"free", []*modelPrice{price("0")}, want("per_request", "0", "0")},
		{"none", nil, nil},
		{"unknown fallback", []*modelPrice{price("1"), nil}, nil},
		{"token fallback", []*modelPrice{price("1"), {Mode: "per_token", InputPrice: "1", OutputPrice: "2"}}, nil},
		{"seconds", []*modelPrice{{Mode: "per_second", UnitPrice: "0.38"}}, want("per_second", "0.38", "0.38")},
		{"seconds range", []*modelPrice{{Mode: "per_second", UnitPrice: "0.48"}, {Mode: "per_second", UnitPrice: "0.38"}}, want("per_second", "0.38", "0.48")},
		{"mixed units", []*modelPrice{price("1"), {Mode: "per_second", UnitPrice: "0.38"}}, nil},
		{"token only", []*modelPrice{{Mode: "per_token", InputPrice: "1", OutputPrice: "2"}}, token("1", "1", "2", "2")},
		{"token independent ranges", []*modelPrice{{Mode: "per_token", InputPrice: "10", OutputPrice: "0.000001"}, {Mode: "per_token", InputPrice: "2", OutputPrice: "5"}}, token("2", "10", "0.000001", "5")},
		{"token zero", []*modelPrice{{Mode: "per_token", InputPrice: "0", OutputPrice: "0"}}, token("0", "0", "0", "0")},
		{"token missing input", []*modelPrice{{Mode: "per_token", OutputPrice: "2"}}, nil},
		{"token missing output", []*modelPrice{{Mode: "per_token", InputPrice: "1"}}, nil},
		{"token unknown fallback", []*modelPrice{{Mode: "per_token", InputPrice: "1", OutputPrice: "2"}, nil}, nil},
		{"invalid", []*modelPrice{price("NaN")}, nil},
		{"negative", []*modelPrice{price("-1")}, nil},
		{"unset", []*modelPrice{price("")}, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := modelDisplayPrice(tc.prices); !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("got %+v, want %+v", got, tc.want)
			}
		})
	}
}

func TestImageCatalogRequestPriceUsesEligibleConfiguredProviders(t *testing.T) {
	s, g := routeFixture(t)
	s.imageModels.managed[0].Protocol = imagegen.ProtocolXuetian
	s.imageModels.managed[0].UnitPrice = "0.03"
	s.imageModels.managed[1].Prices = map[string]modelPrice{g.Model: {Mode: "per_request", UnitPrice: "0.2"}}
	check := func(min, max string) {
		t.Helper()
		catalog, err := s.ImageModels(testWorkflowContext())
		if err != nil || len(catalog.List) != 1 {
			t.Fatalf("catalog: %+v %v", catalog, err)
		}
		got := catalog.List[0].RequestPrice
		published := catalog.List[0].Price
		if min == "" {
			if got != nil || published != nil {
				t.Fatalf("usage or unknown price published: %+v", got)
			}
		} else if got == nil || got.Min != min || got.Max != max || published == nil || published.Mode != "per_request" || published.Min != min || published.Max != max {
			t.Fatalf("price: %+v, want %s–%s", got, min, max)
		}
		raw, _ := json.Marshal(catalog)
		if strings.Contains(string(raw), "secret-") || strings.Contains(string(raw), "inputPrice") {
			t.Fatal("private provider or token pricing leaked")
		}
	}
	check("0.03", "0.2")
	// A per-model price takes precedence over legacy image prices immediately.
	s.imageModels.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_request", UnitPrice: "0"}}
	check("0", "0.2")
	s.imageModels.managed[1].Prices[g.Model] = modelPrice{Mode: "per_token", InputPrice: "1", OutputPrice: "2"}
	check("", "")
	s.routes.Groups[0].Members[1].Blocked = true
	check("0", "0")
	s.routes.Groups[0].Members[1].Blocked = false
	s.imageModels.managed[1].Enabled = false
	check("0", "0")
	s.imageModels.managed[1].Enabled = true
	s.imageModels.managed[1].Key = ""
	check("0", "0")
	s.imageModels.managed[0].Key = ""
	check("", "")
}

func TestVideoCatalogRequestPrice(t *testing.T) {
	model := "seedance2.5 cheap"
	r := &videoModelRegistry{
		routes: &routeRegistry{Groups: []modelRoute{{Kind: "video", Model: model, Name: "视频", Enabled: true, Members: []routeMember{{Provider: "a"}, {Provider: "b"}}}}},
		managed: []managedVideoProvider{
			{ID: "a", Enabled: true, Key: "secret", Protocol: "yihong-seedance", Base: "https://yihongapi.com", Models: []string{model}, Prices: map[string]modelPrice{model: {Mode: "per_request", UnitPrice: "0.8"}}},
			{ID: "b", Enabled: true, Key: "secret", Protocol: "yihong-seedance", Base: "https://yihongapi.com", Models: []string{model}, Prices: map[string]modelPrice{model: {Mode: "per_request", UnitPrice: "1.2"}}},
		},
	}
	if got := r.List()[0].RequestPrice; got == nil || got.Min != "0.8" || got.Max != "1.2" {
		t.Fatalf("video price range: %+v", got)
	}
	r.routes.Groups[0].Members[1].Blocked = true
	if got := r.List()[0].RequestPrice; got == nil || got.Max != "0.8" {
		t.Fatalf("blocked price: %+v", got)
	}
	r.managed[0].Prices[model] = modelPrice{Mode: "per_second", UnitPrice: "0.38"}
	if got := r.List()[0].Price; got == nil || got.Mode != "per_second" || got.Min != "0.38" || got.Max != "0.38" {
		t.Fatalf("per-second site price missing: %+v", got)
	}
	raw, _ := json.Marshal(r.List())
	if strings.Contains(string(raw), "requestPrice") {
		t.Fatal("per-second price published as per-request", string(raw))
	}
	if !strings.Contains(string(raw), `"price":{"mode":"per_second","min":"0.38","max":"0.38"}`) {
		t.Fatal("wrong public price shape", string(raw))
	}
	// Unlike rates must never be combined into a misleading range.
	r.routes.Groups[0].Members[1].Blocked = false
	if got := r.List()[0].Price; got != nil {
		t.Fatalf("mixed billing units: %+v", got)
	}
	r.managed[1].Prices[model] = modelPrice{Mode: "per_second", UnitPrice: "0.48"}
	if got := r.List()[0].Price; got == nil || got.Mode != "per_second" || got.Max != "0.48" {
		t.Fatalf("second-rate fallback: %+v", got)
	}
	r.routes.Groups[0].Enabled = false
	if len(r.List()) != 0 {
		t.Fatal("disabled route published")
	}
}
