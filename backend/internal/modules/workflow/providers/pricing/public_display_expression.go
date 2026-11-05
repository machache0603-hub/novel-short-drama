package pricing

import (
	"encoding/json"
	"math/big"
	"regexp"
	"strings"
)

const catalogNumber = `(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]{1,3})?`
const catalogString = `"(?:[^"\\]|\\.)*"`

var catalogFixedImage = regexp.MustCompile(`^\s*tier\(\s*(` + catalogString + `)\s*,\s*fixed\(\s*(` + catalogNumber + `)\s*\)\s*\)\s*\*\s*image_count\s*$`)
var catalogTokenContexts = regexp.MustCompile(`^\s*\(\s*len\s*<=\s*([0-9]{1,9})\s*\?\s*tier\(\s*(` + catalogString + `)\s*,\s*([^()]+)\)\s*:\s*tier\(\s*(` + catalogString + `)\s*,\s*([^()]+)\)\s*\)\s*\*\s*(` + catalogNumber + `)\s*$`)
var catalogTokenTerm = regexp.MustCompile(`^\s*(p|c|cr|cc|cc1h)\s*\*\s*(` + catalogNumber + `)\s*$`)
var catalogSizes = regexp.MustCompile(`^\s*\(?\s*param\(\s*"size"\s*\)\s*==\s*nil\s*\|\|\s*param\(\s*"size"\s*\)\s*in\s*(\[[^\[\]]+\])\s*\?\s*tier\(\s*(` + catalogString + `)\s*,\s*(` + catalogNumber + `)\s*\)\s*:\s*tier\(\s*(` + catalogString + `)\s*,\s*(` + catalogNumber + `)\s*\)\s*\)?\s*(?:\*\s*(` + catalogNumber + `))?\s*$`)

type catalogExpressionTariff struct {
	label, unit string
	price       Price
	extras      []PublicCatalogExtra
}

var catalogSearchBranches = regexp.MustCompile(`^\s*param\(\s*"web_search_options"\s*\)\s*!=\s*nil\s*\|\|\s*has\(\s*param\(\s*"tools\.#\.type"\s*\)\s*,\s*"web_search"\s*\)\s*\?\s*(\(\s*len[\s\S]+\))\s*:\s*(\(\s*len[\s\S]+\))\s*$`)

// Display known complete expression shapes without executing an expression or
// silently dropping conditions, cache rates, image counts or outer multipliers.
func publicDisplayExpression(row publicPricingRow, multiplier *big.Rat) []catalogExpressionTariff {
	if row.BillingMode != "tiered_expr" || publicOverridePresent(row.Plugins) || len(row.Expression) > 8192 {
		return nil
	}
	if m := catalogSearchBranches.FindStringSubmatch(row.Expression); m != nil {
		var result []catalogExpressionTariff
		for i, branch := range m[1:] {
			r := row
			r.Expression = branch + " * 1"
			parts := publicDisplayExpression(r, multiplier)
			if len(parts) != 2 {
				return nil
			}
			for _, part := range parts {
				if i == 0 {
					part.label = "启用网页搜索 · " + part.label
				} else {
					part.label = "未启用网页搜索 · " + part.label
				}
				result = append(result, part)
			}
		}
		return result
	}
	if m := catalogFixedImage.FindStringSubmatch(row.Expression); m != nil {
		value, ok := publicDecimal(json.Number(m[2]))
		if !ok {
			return nil
		}
		price := Price{Mode: "per_request", UnitPrice: publicMoney(value, multiplier)}
		if price.Validate(price.Mode) != nil {
			return nil
		}
		return []catalogExpressionTariff{{label: "按图片张数", unit: "张", price: price}}
	}
	if m := catalogTokenContexts.FindStringSubmatch(row.Expression); m != nil {
		factor, ok := publicDecimal(json.Number(m[6]))
		if !ok {
			return nil
		}
		combined := new(big.Rat).Mul(multiplier, factor)
		var result []catalogExpressionTariff
		for i, body := range []string{m[3], m[5]} {
			label := ""
			if json.Unmarshal([]byte([]string{m[2], m[4]}[i]), &label) != nil {
				return nil
			}
			if i == 0 {
				label += "（上下文 ≤ " + m[1] + " Token）"
			} else {
				label += "（上下文 > " + m[1] + " Token）"
			}
			tariff, valid := catalogLinearTokens(body, combined)
			if !valid {
				return nil
			}
			tariff.label = label
			result = append(result, tariff)
		}
		return result
	}
	if m := catalogSizes.FindStringSubmatch(row.Expression); m != nil && strings.Count(row.Expression, "(") == strings.Count(row.Expression, ")") {
		var sizes []string
		if json.Unmarshal([]byte(m[1]), &sizes) != nil || len(sizes) == 0 || len(sizes) > 32 {
			return nil
		}
		factor := big.NewRat(1, 1000000)
		if m[6] != "" {
			outer, ok := publicDecimal(json.Number(m[6]))
			if !ok {
				return nil
			}
			factor.Mul(factor, outer)
		}
		factor.Mul(factor, multiplier)
		price := Price{Mode: "per_request", ResolutionPrices: map[string]string{}}
		for _, pair := range [][2]string{{m[2], m[3]}, {m[4], m[5]}} {
			label := ""
			if json.Unmarshal([]byte(pair[0]), &label) != nil || label == "" || len(label) > 32 || price.ResolutionPrices[label] != "" {
				return nil
			}
			value, ok := publicDecimal(json.Number(pair[1]))
			if !ok {
				return nil
			}
			price.ResolutionPrices[label] = publicMoney(value, factor)
		}
		if price.Validate(price.Mode) != nil {
			return nil
		}
		return []catalogExpressionTariff{{label: "图片尺寸档位（按上游条件）", price: price}}
	}
	return nil
}

func catalogLinearTokens(body string, multiplier *big.Rat) (catalogExpressionTariff, bool) {
	values := map[string]string{}
	var extras []PublicCatalogExtra
	for _, term := range strings.Split(body, "+") {
		if value, ok := publicDecimal(json.Number(strings.TrimSpace(term))); ok {
			if len(extras) > 0 {
				return catalogExpressionTariff{}, false
			}
			amount := publicMoney(new(big.Rat).Quo(value, big.NewRat(1000000, 1)), multiplier)
			if amount == "" {
				return catalogExpressionTariff{}, false
			}
			extras = append(extras, PublicCatalogExtra{"每次附加费", amount, "次"})
			continue
		}
		m := catalogTokenTerm.FindStringSubmatch(term)
		if m == nil || values[m[1]] != "" {
			return catalogExpressionTariff{}, false
		}
		value, ok := publicDecimal(json.Number(m[2]))
		if !ok {
			return catalogExpressionTariff{}, false
		}
		amount := publicMoney(value, multiplier)
		if amount == "" {
			return catalogExpressionTariff{}, false
		}
		values[m[1]] = amount
	}
	price := Price{Mode: "per_token", InputPrice: values["p"], OutputPrice: values["c"]}
	if price.Validate(price.Mode) != nil {
		return catalogExpressionTariff{}, false
	}
	tariff := catalogExpressionTariff{price: price, extras: extras}
	for _, field := range []struct{ key, label string }{{"cr", "缓存命中"}, {"cc", "缓存写入"}, {"cc1h", "缓存写入（1小时）"}} {
		if amount, ok := values[field.key]; ok {
			tariff.extras = append(tariff.extras, PublicCatalogExtra{field.label, amount, "百万 Token"})
		}
	}
	return tariff, true
}
