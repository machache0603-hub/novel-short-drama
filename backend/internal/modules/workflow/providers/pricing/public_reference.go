package pricing

import (
	"backend/internal/pkg/netguard"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"regexp"
	"slices"
	"strings"
)

// PublicReference is a fresh public group quote, never an account bill
// or a tariff to persist. Only explicitly supported upstream billing rules are
// converted; unknown rules are omitted rather than replaced with base prices.
type PublicReference struct {
	Model    string
	Name     string
	Group    string
	Price    Price
	Currency string
	Source   string
	Note     string
}

// PublicCatalogEntry retains the upstream's exact model identity even when its
// tariff cannot be safely converted. Source is the live anonymous API endpoint.
type PublicCatalogEntry struct {
	Model       string
	Name        string
	Source      string
	Reference   *PublicReference
	Unavailable string
	Offers      []PublicCatalogOffer
	Rule        string
}

// Offers retain every publicly advertised group. Missing ratios affect only
// that group's quote; they do not hide the other groups or the base tariff.
type PublicCatalogOffer struct {
	Group, Label, Unavailable string
	Reference                 *PublicReference
	Unit                      string
	Extras                    []PublicCatalogExtra
}
type PublicCatalogExtra struct{ Label, Amount, Unit string }

type publicPricingRow struct {
	Model       string                     `json:"model_name"`
	Name        string                     `json:"display_name"`
	Quota       *int                       `json:"quota_type"`
	Price       json.Number                `json:"model_price"`
	Ratio       json.Number                `json:"model_ratio"`
	Completion  json.Number                `json:"completion_ratio"`
	Groups      []string                   `json:"enable_groups"`
	BillingMode string                     `json:"billing_mode"`
	Expression  string                     `json:"billing_expr"`
	Plugins     json.RawMessage            `json:"billing_plugin_variants"`
	VideoAPI    json.RawMessage            `json:"video_api"`
	ImageAPI    json.RawMessage            `json:"image_api"`
	Endpoints   []string                   `json:"supported_endpoint_types"`
	Usage       map[string]publicUsageUnit `json:"billing_usage_schema"`
}

type publicUsageUnit struct {
	Type        string          `json:"type"`
	Unit        string          `json:"unit"`
	Enum        []string        `json:"enum"`
	Description json.RawMessage `json:"description"`
	EnumLabels  json.RawMessage `json:"enumLabels"`
}

type publicPricingEnvelope struct {
	Success    bool                   `json:"success"`
	Data       []publicPricingRow     `json:"data"`
	Groups     map[string]json.Number `json:"group_ratio"`
	GroupNames map[string]string      `json:"usable_group"`
}

type publicPricingStatus struct {
	Success bool `json:"success"`
	Data    struct {
		QuotaPerUnit json.Number `json:"quota_per_unit"`
		USDExchange  json.Number `json:"usd_exchange_rate"`
	} `json:"data"`
}

var publicPriceNumber = regexp.MustCompile(`^(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]{1,3})?$`)

// DiscoverPublicReferences reads New API's anonymous public pricing and status
// contracts. model_price is USD/request; model_ratio is quota/token. The
// quota-to-USD denominator and optional USD-to-CNY exchange rate must come from
// this request's status response, never an embedded exchange rate or price list.
func DiscoverPublicReferences(ctx context.Context, client *http.Client, base string) (map[string]PublicReference, error) {
	entries, err := discoverPublicCatalog(ctx, client, base)
	if err != nil {
		return nil, err
	}
	refs := make(map[string]PublicReference)
	for _, entry := range entries {
		if entry.Reference != nil {
			refs[entry.Model] = *entry.Reference
		}
	}
	return refs, nil
}

// DiscoverPublicCatalog uses the public API actually used by the pricing page.
// There is no guessed HTML fallback or embedded provider price list. Failure to
// obtain conversion metadata preserves the model list with unavailable quotes.
func DiscoverPublicCatalog(ctx context.Context, client *http.Client, base string) ([]PublicCatalogEntry, error) {
	entries, err := discoverPublicCatalog(ctx, client, base)
	if err != nil && entries != nil {
		for i := range entries {
			entries[i].Reference = nil
			entries[i].Offers = nil
			entries[i].Unavailable = err.Error()
		}
		return entries, nil
	}
	return entries, err
}

func discoverPublicCatalog(ctx context.Context, client *http.Client, base string) ([]PublicCatalogEntry, error) {
	u, err := netguard.PublicHTTPSURL(base)
	if err != nil || u.Path != "" || u.RawQuery != "" {
		return nil, errors.New("上游价格接口地址无效")
	}
	var payload publicPricingEnvelope
	if err := getPublicPriceJSON(ctx, client, base+"/api/pricing", &payload); err != nil || !payload.Success || payload.Data == nil || len(payload.Data) > 10000 {
		return nil, errors.New("上游未提供可识别的实时价格接口")
	}
	entries := make([]PublicCatalogEntry, 0, len(payload.Data))
	seen := make(map[string]int)
	for _, row := range payload.Data {
		if row.Model == "" || strings.TrimSpace(row.Model) != row.Model || len(row.Model) > 256 {
			continue
		}
		if index, exists := seen[row.Model]; exists {
			entries[index].Unavailable = "上游返回重复型号，无法确认对应报价"
			continue
		}
		name := row.Name
		if strings.TrimSpace(name) == "" || len(name) > 256 {
			name = row.Model
		}
		seen[row.Model] = len(entries)
		entries = append(entries, PublicCatalogEntry{Model: row.Model, Name: name, Source: base + "/api/pricing", Rule: publicCatalogRule(row)})
	}
	var status publicPricingStatus
	if err := getPublicPriceJSON(ctx, client, base+"/api/status", &status); err != nil || !status.Success {
		return entries, errors.New("上游实时计费换算规则无法获取")
	}
	quota, ok := publicDecimal(status.Data.QuotaPerUnit)
	if !ok || quota.Sign() == 0 {
		return entries, errors.New("上游实时计费换算规则无效")
	}
	currency, conversion := "USD", big.NewRat(1, 1)
	conversionNote := "美元参考价"
	if exchange, valid := publicDecimal(status.Data.USDExchange); valid && exchange.Sign() > 0 {
		currency = "CNY"
		conversion = exchange
		conversionNote = "参考价，按上游 /api/status 实时 usd_exchange_rate 换算人民币"
	}
	for _, row := range payload.Data {
		index, exists := seen[row.Model]
		if !exists {
			continue
		}
		entry := &entries[index]
		if entry.Unavailable != "" {
			continue
		}
		row.Name = entry.Name
		entry.Offers = publicCatalogOffers(row, quota, conversion, currency, payload.Groups, payload.GroupNames)
		groupName, group, reason := publicGroup(row.Groups, payload.Groups)
		if reason != "" {
			entry.Unavailable = reason
			continue
		}
		multiplier := new(big.Rat).Mul(group, conversion)
		price, valid := publicRowPrice(row, quota, multiplier)
		if !valid {
			entry.Unavailable = "无法获取上游价格：公开计费规则不完整或暂不支持，未采用基础占位价格"
			continue
		}
		note := fmt.Sprintf("本次查询的 %s 分组%s；这是公开分组报价，实际采购价以上游账号分组和账单为准。本站售价独立保存。", groupName, conversionNote)
		entry.Reference = &PublicReference{Model: row.Model, Name: entry.Name, Group: groupName, Price: price, Currency: currency, Source: entry.Source, Note: note}
	}
	return entries, nil
}

func publicGroup(enabled []string, ratios map[string]json.Number) (string, *big.Rat, string) {
	group := ""
	if slices.Contains(enabled, "default") {
		group = "default"
	} else if len(enabled) == 1 {
		group = enabled[0]
	} else {
		return "", nil, "无法确认报价分组：未提供 default，且没有唯一的公开可用分组"
	}
	if group == "" || len(group) > 128 {
		return "", nil, "上游公开报价分组无效"
	}
	ratio, valid := publicDecimal(ratios[group])
	if !valid {
		return "", nil, "上游公开分组倍率无法确认"
	}
	return group, ratio, ""
}

func getPublicPriceJSON(ctx context.Context, client *http.Client, address string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return errors.New("无法构造上游价格请求")
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Cache-Control", "no-cache")
	resp, err := client.Do(req)
	if err != nil {
		return errors.New("上游价格接口查询失败")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return errors.New("上游价格接口不可用")
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, (2<<20)+1))
	if err != nil || len(raw) > 2<<20 || json.Unmarshal(raw, out) != nil {
		return errors.New("上游价格响应无效")
	}
	return nil
}

func publicRowPrice(row publicPricingRow, quota, multiplier *big.Rat) (Price, bool) {
	// Video API rules and billing plugins can override the apparently simple
	// model_price/quota_type fields. Never use those placeholders as quotes.
	if publicOverridePresent(row.Plugins) {
		return Price{}, false
	}
	if publicOverridePresent(row.VideoAPI) {
		if row.BillingMode != "" || row.Expression != "" {
			return Price{}, false
		}
		return publicVideoAPIPrice(row.VideoAPI, multiplier)
	}
	var price Price
	switch row.BillingMode {
	case "tiered_expr":
		return publicExpressionPrice(row.Expression, row.Usage, multiplier)
	case "":
		if row.Expression != "" || row.Quota == nil {
			return Price{}, false
		}
		switch *row.Quota {
		case 1:
			value, valid := publicDecimal(row.Price)
			if !valid {
				return Price{}, false
			}
			price = Price{Mode: "per_request", UnitPrice: publicMoney(value, multiplier)}
		case 0:
			input, valid := publicDecimal(row.Ratio)
			completion, completionValid := publicDecimal(row.Completion)
			if !valid || !completionValid {
				return Price{}, false
			}
			input.Mul(input, big.NewRat(1000000, 1)).Quo(input, quota)
			output := new(big.Rat).Mul(input, completion)
			price = Price{Mode: "per_token", InputPrice: publicMoney(input, multiplier), OutputPrice: publicMoney(output, multiplier)}
		default:
			return Price{}, false
		}
	default:
		return Price{}, false
	}
	return price, price.Validate(price.Mode) == nil
}

func publicOverridePresent(raw json.RawMessage) bool {
	return len(raw) > 0 && string(raw) != "null"
}

func publicDecimal(number json.Number) (*big.Rat, bool) {
	value := number.String()
	if len(value) == 0 || len(value) > 64 || !publicPriceNumber.MatchString(value) {
		return nil, false
	}
	n, ok := new(big.Rat).SetString(value)
	return n, ok && n.Sign() >= 0 && n.Cmp(big.NewRat(1000000000000, 1)) <= 0
}

func publicMoney(value, multiplier *big.Rat) string {
	amount := new(big.Rat).Mul(value, multiplier)
	formatted := strings.TrimRight(strings.TrimRight(amount.FloatString(6), "0"), ".")
	if formatted == "0" && amount.Sign() != 0 {
		// A positive rate below supported display precision is not free.
		return ""
	}
	return formatted
}
