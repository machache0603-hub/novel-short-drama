package pricing

import (
	"context"
	"encoding/json"
	"math/big"
	"os"
	"strings"
	"testing"
)

func TestPublicCatalogRetainsEveryGroupAndBasePrice(t *testing.T) {
	raw, err := os.ReadFile("testdata/public-xuetian-20261020.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixture struct {
		Source          string
		Pricing, Status json.RawMessage
	}
	if json.Unmarshal(raw, &fixture) != nil {
		t.Fatal("fixture")
	}
	entries, err := DiscoverPublicCatalog(context.Background(), catalogClient(t, string(fixture.Pricing), string(fixture.Status)), fixture.Source)
	if err != nil || len(entries) != 3 {
		t.Fatal(entries, err)
	}
	for _, entry := range entries {
		if entry.Model != "seedance-2.0-guanfang" {
			continue
		}
		if len(entry.Offers) != 3 {
			t.Fatal("groups or base hidden", entry)
		}
		for _, offer := range entry.Offers {
			switch offer.Group {
			case "":
				if offer.Reference == nil || offer.Reference.Price.InputPrice != "312.8" {
					t.Fatal(offer)
				}
			case "seedance":
				if offer.Reference == nil || offer.Reference.Price.InputPrice != "265.88" || offer.Reference.Price.OutputPrice != "265.88" {
					t.Fatal(offer)
				}
			case "sdx":
				if offer.Reference != nil || !strings.Contains(offer.Unavailable, "未公开") {
					t.Fatal("missing ratio invented", offer)
				}
			default:
				t.Fatal(offer)
			}
		}
	}
}

func TestPublicCatalogImageRulesAndTokenConstant(t *testing.T) {
	row := publicPricingRow{Model: "img", ImageAPI: json.RawMessage(`{"images_max":1,"sizes":["1K","2K"],"pricing":{"unit":"per_call","rules":[{"size":"1K","price":0.01},{"size":"2K","price":0.02}]}}`), Ratio: "999", Completion: "9", Quota: new(int)}
	price, ok := publicCatalogRowPrice(row, big.NewRat(500000, 1), big.NewRat(7, 1))
	if !ok || price.Mode != "per_request" || price.ResolutionPrices["1K"] != "0.07" || price.ResolutionPrices["2K"] != "0.14" {
		t.Fatal("image placeholder used", price, ok)
	}
	row = publicPricingRow{Model: "tts", BillingMode: "tiered_expr", Expression: `tier("per_call", 20000)`, Endpoints: []string{"openai"}}
	price, ok = publicCatalogRowPrice(row, big.NewRat(500000, 1), big.NewRat(68, 10))
	if !ok || price.UnitPrice != "0.136" {
		t.Fatal("token expression constant was treated as task USD", price, ok)
	}
}

func TestPublicCatalogDisplayExpressionsKeepTiersAndQuantities(t *testing.T) {
	row := publicPricingRow{BillingMode: "tiered_expr"}
	row.Expression = `(len <= 272000 ? tier("标准", p * 1 + c * 5 + cr * 0.1) : tier("长上下文", p * 2 + c * 8 + cr * 0.2)) * 0.5`
	got := publicDisplayExpression(row, big.NewRat(7, 1))
	if len(got) != 2 || got[0].price.InputPrice != "3.5" || got[1].price.OutputPrice != "28" || got[0].extras[0].Amount != "0.35" || !strings.Contains(got[1].label, "> 272000") {
		t.Fatal(got)
	}
	row.Expression = `tier("按张", fixed(0.01)) * image_count`
	got = publicDisplayExpression(row, big.NewRat(7, 1))
	if len(got) != 1 || got[0].unit != "张" || got[0].price.UnitPrice != "0.07" {
		t.Fatal(got)
	}
	row.Expression = `(param("size") == nil || param("size") in ["auto","1024x1024"] ? tier("1k", 20000) : tier("2k", 30000)) * 1.5`
	got = publicDisplayExpression(row, big.NewRat(7, 1))
	if len(got) != 1 || got[0].price.ResolutionPrices["1k"] != "0.21" || got[0].price.ResolutionPrices["2k"] != "0.315" {
		t.Fatal(got)
	}
	for _, bad := range []string{
		`(len <= 1 ? tier("a",p*2+c*3) : tier("b",p*4+c*5))*2+100`,
		`tier("按张", fixed(0.01)) * image_count * 999`,
		`(len <= 1 ? tier("a",p*2+p*5+c*3) : tier("b",p*4+c*5))*2`,
		`process.exit(1)`,
	} {
		row.Expression = bad
		if publicDisplayExpression(row, big.NewRat(7, 1)) != nil {
			t.Fatal("partial or unsafe formula accepted", bad)
		}
	}
	row.Expression = `param("web_search_options") != nil || has(param("tools.#.type"), "web_search") ? (len <= 200000 ? tier("standard_search", p * 2 + c * 6 + 100000) : tier("long_search", p * 4 + c * 12 + 100000)) : (len <= 200000 ? tier("standard", p * 2 + c * 6) : tier("long_context", p * 4 + c * 12))`
	got = publicDisplayExpression(row, big.NewRat(7, 1))
	if len(got) != 4 || got[0].price.InputPrice != "14" || got[0].extras[0].Amount != "0.7" || len(got[2].extras) != 0 {
		t.Fatal("search surcharge or conditions lost", got)
	}
}

func TestCatalogPluginMetadataDoesNotHidePrices(t *testing.T) {
	row := publicPricingRow{Model: "plugin-video", Groups: []string{"default"}, Plugins: json.RawMessage(`[{"plugin_key":"example","plugin_name":"示例","billing_mode":"tiered_expr","billing_expr":"tier(\"720p\", u(\"seconds\") * 0.2)","billing_usage_schema":{"seconds":{"type":"number","unit":"second","description":{"zh":"时长"}}}}]`)}
	got := publicCatalogOffers(row, big.NewRat(500000, 1), big.NewRat(7, 1), "CNY", map[string]json.Number{"default": "1"}, nil)
	if len(got) != 2 || got[1].Reference == nil || got[1].Reference.Price.UnitPrice != "1.4" {
		t.Fatal(got)
	}
}
