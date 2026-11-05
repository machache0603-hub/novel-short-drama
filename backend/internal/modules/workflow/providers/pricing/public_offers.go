package pricing

import (
	"bytes"
	"encoding/json"
	"math/big"
	"slices"
	"strings"
)

func publicCatalogRule(row publicPricingRow) string {
	var text string
	switch {
	case publicOverridePresent(row.Plugins):
		text = string(row.Plugins)
	case publicOverridePresent(row.VideoAPI):
		text = string(row.VideoAPI)
	case publicOverridePresent(row.ImageAPI):
		text = string(row.ImageAPI)
	default:
		text = row.Expression
	}
	if len(text) > 16384 {
		return "上游计费规则较长，请查看价格来源页面。"
	}
	return text
}

func publicCatalogOffers(row publicPricingRow, quota, conversion *big.Rat, currency string, ratios map[string]json.Number, names map[string]string) []PublicCatalogOffer {
	type variant struct {
		label string
		row   publicPricingRow
	}
	variants := []variant{{"", row}}
	if publicOverridePresent(row.Plugins) {
		var plugins []struct {
			Key        string                     `json:"plugin_key"`
			Name       string                     `json:"plugin_name"`
			Icon       string                     `json:"icon"`
			Mode       string                     `json:"billing_mode"`
			Expression string                     `json:"billing_expr"`
			Usage      map[string]publicUsageUnit `json:"billing_usage_schema"`
		}
		d := json.NewDecoder(bytes.NewReader(row.Plugins))
		d.DisallowUnknownFields()
		if d.Decode(&plugins) == nil && len(plugins) > 0 && len(plugins) <= 16 {
			variants = nil
			for _, plugin := range plugins {
				if plugin.Key == "" || len(plugin.Key) > 128 || len(plugin.Name) > 128 {
					continue
				}
				r := row
				r.Plugins = nil
				r.BillingMode = plugin.Mode
				r.Expression = plugin.Expression
				r.Usage = plugin.Usage
				variants = append(variants, variant{plugin.Name + " (" + plugin.Key + ")", r})
			}
		}
	}
	var offers []PublicCatalogOffer
	for _, variant := range variants {
		groups := []string{""}
		seen := map[string]bool{}
		for _, group := range row.Groups {
			if group != "" && len(group) <= 128 && !seen[group] && len(groups) <= 64 {
				groups = append(groups, group)
				seen[group] = true
			}
		}
		for _, group := range groups {
			label := names[group]
			if len(label) > 160 {
				label = group
			}
			if group == "" {
				label = "基础价（未乘分组倍率）"
			} else if label == "" {
				label = group
			}
			if variant.label != "" {
				label = variant.label + " · " + label
			}
			offer := PublicCatalogOffer{Group: group, Label: label}
			multiplier := new(big.Rat).Set(conversion)
			if group != "" {
				ratio, ok := publicDecimal(ratios[group])
				if !ok {
					offer.Unavailable = "上游未公开此分组倍率；基础价与其他分组报价仍可查看。"
					offers = append(offers, offer)
					continue
				}
				multiplier.Mul(multiplier, ratio)
			}
			price, ok := publicCatalogRowPrice(variant.row, quota, multiplier)
			if !ok {
				if tariffs := publicDisplayExpression(variant.row, multiplier); len(tariffs) > 0 {
					for _, tariff := range tariffs {
						item := offer
						item.Label += " · " + tariff.label
						item.Unit = tariff.unit
						item.Extras = tariff.extras
						item.Reference = &PublicReference{Model: row.Model, Name: row.Name, Group: group, Price: tariff.price, Currency: currency, Note: "公开报价；档位与数量条件按上游原始规则。"}
						if group == "" {
							item.Reference.Note += " 此项为未乘分组倍率的基础价。"
						}
						if currency == "CNY" {
							item.Reference.Note += " 按本次 /api/status 的 usd_exchange_rate 换算。"
						}
						offers = append(offers, item)
					}
					continue
				}
				offer.Unavailable = "已获取上游计费规则；该复杂规则无法转换为单一价格，请展开原始规则。"
			} else {
				note := "公开分组参考价，实际费用取决于上游账号分组与请求参数。"
				if group == "" {
					note = "上游基础报价，未乘任何分组倍率，不代表账号实付价格。"
				}
				if currency == "CNY" {
					note += " 人民币换算采用本次 /api/status 的 usd_exchange_rate。"
				}
				offer.Reference = &PublicReference{Model: row.Model, Name: row.Name, Group: group, Price: price, Currency: currency, Note: note}
			}
			offers = append(offers, offer)
		}
	}
	return offers
}

// The price page has both task expressions (USD) and token expression results
// (USD per million). Constant token expressions must not be shown a million
// times too high. Ambiguous expressions remain visible as source rules.
func publicCatalogRowPrice(row publicPricingRow, quota, multiplier *big.Rat) (Price, bool) {
	if publicOverridePresent(row.ImageAPI) {
		if publicOverridePresent(row.VideoAPI) || publicOverridePresent(row.Plugins) || row.BillingMode != "" || row.Expression != "" {
			return Price{}, false
		}
		return publicImageAPIPrice(row.ImageAPI, multiplier)
	}
	if row.BillingMode == "tiered_expr" && len(row.Usage) == 0 && !slices.Contains(row.Endpoints, "openai-video") && !strings.Contains(row.Expression, "fixed(") {
		return publicRowPrice(row, quota, new(big.Rat).Quo(multiplier, big.NewRat(1000000, 1)))
	}
	return publicRowPrice(row, quota, multiplier)
}

func publicImageAPIPrice(raw json.RawMessage, multiplier *big.Rat) (Price, bool) {
	var data struct {
		ImagesMax   int             `json:"images_max"`
		Sizes       []string        `json:"sizes"`
		Ratios      []string        `json:"ratios"`
		Resolutions json.RawMessage `json:"resolutions"`
		Pricing     struct {
			Unit  string `json:"unit"`
			Rules []struct {
				Size  string      `json:"size"`
				Price json.Number `json:"price"`
			} `json:"rules"`
		} `json:"pricing"`
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(&data) != nil || data.Pricing.Unit != "per_call" || !validPublicResolutions(data.Sizes) || len(data.Pricing.Rules) != len(data.Sizes) {
		return Price{}, false
	}
	price := Price{Mode: "per_request", ResolutionPrices: map[string]string{}}
	for _, r := range data.Pricing.Rules {
		v, ok := publicDecimal(r.Price)
		if !ok || !slices.Contains(data.Sizes, r.Size) || price.ResolutionPrices[r.Size] != "" {
			return Price{}, false
		}
		price.ResolutionPrices[r.Size] = publicMoney(v, multiplier)
	}
	price.UnitPrice = price.ResolutionPrices[data.Sizes[0]]
	return price, price.Validate(price.Mode) == nil
}
