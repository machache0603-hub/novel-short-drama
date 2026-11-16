package pricing

import (
	"backend/internal/pkg/meter"
	"fmt"
	"math/big"
	"regexp"
)

// Decimal strings are stored without floating-point conversion. Token rates are yuan / million tokens.
type Price struct {
	SupportsTools        *bool             `json:"supportsTools,omitempty"`
	ResolutionPrices     map[string]string `json:"resolutionPrices,omitempty"`
	Mode                 string            `json:"mode"`
	UnitPrice            string            `json:"unitPrice,omitempty"`
	InputPrice           string            `json:"inputPrice,omitempty"`
	OutputPrice          string            `json:"outputPrice,omitempty"`
	MaxOutputTokens      int               `json:"maxOutputTokens,omitempty"`
	OutputTokenParameter string            `json:"outputTokenParameter,omitempty"`
}

var modelPricePattern = regexp.MustCompile(`^(0|[1-9][0-9]{0,5})(\.[0-9]{1,6})?$`)

func (p Price) Validate(mode string) error {
	if p.MaxOutputTokens < 0 || p.MaxOutputTokens > 65536 {
		return fmt.Errorf("最大输出 Token 须为 1–65536 的整数，留空沿用默认值")
	}
	if p.OutputTokenParameter != "" && p.OutputTokenParameter != "max_tokens" && p.OutputTokenParameter != "max_completion_tokens" {
		return fmt.Errorf("输出上限参数仅支持 max_tokens 或 max_completion_tokens")
	}
	if mode != "per_token" && (p.MaxOutputTokens != 0 || p.OutputTokenParameter != "") {
		return fmt.Errorf("输出 Token 设置仅适用于文本模型")
	}
	if p.Mode != mode {
		return fmt.Errorf("本站计费方式必须与上游一致，请重新获取计费信息")
	}
	values := []string{p.UnitPrice}
	if len(p.ResolutionPrices) > 0 {
		if (mode != "per_second" && mode != "per_request") || len(p.ResolutionPrices) > 16 {
			return fmt.Errorf("分辨率价格仅适用于按次或按秒计费")
		}
		values = nil
		for resolution, value := range p.ResolutionPrices {
			if resolution == "" || len(resolution) > 32 {
				return fmt.Errorf("分辨率价格档位不合法")
			}
			values = append(values, value)
		}
	}
	if mode == "per_token" {
		values = []string{p.InputPrice, p.OutputPrice}
	} else if mode != "per_request" && mode != "per_second" {
		return fmt.Errorf("上游计费方式尚未获取或暂不支持独立售价")
	}
	for _, v := range values {
		if !modelPricePattern.MatchString(v) {
			return fmt.Errorf("价格须为非负金额，最多 6 位小数，最大 999999.999999")
		}
	}
	return nil
}
func (p Price) Receipt(u meter.Usage) meter.Usage {
	if len(p.ResolutionPrices) > 0 {
		// 缺少分辨率时不猜测档位，保留待核对状态。
		p.UnitPrice = p.ResolutionPrices[u.Resolution]
	}
	u.CostSource = "configured_price"
	u.PricingMode = p.Mode
	u.UnitPrice = p.UnitPrice
	u.InputPrice = p.InputPrice
	u.OutputPrice = p.OutputPrice
	u.EstimatedCost = ""
	u.ActualCost = ""
	u.Settled = false
	if p.Mode == "per_request" {
		u.EstimatedCost = p.UnitPrice
	}
	if p.Mode == "per_second" && u.DurationSec > 0 {
		if rate, ok := new(big.Rat).SetString(p.UnitPrice); ok {
			u.EstimatedCost = rate.Mul(rate, new(big.Rat).SetInt64(int64(u.DurationSec))).FloatString(6)
		}
	}
	if u.Status == "failed" {
		u.ActualCost = "0"
		u.Settled = true
		return u
	}
	if u.Status != "succeeded" && u.Status != "succeeded_storage_failed" {
		return u
	}
	if (p.Mode == "per_request" || p.Mode == "per_second") && u.EstimatedCost != "" {
		u.ActualCost = u.EstimatedCost
		u.Settled = true
		return u
	}
	if p.Mode != "per_token" || u.InputTokens == nil || u.OutputTokens == nil || *u.InputTokens < 0 || *u.OutputTokens < 0 {
		return u
	}
	// Round once to the wallet's micro-yuan precision; never round input and output separately.
	sum := new(big.Rat)
	for _, v := range []struct {
		price string
		count int
	}{{p.InputPrice, *u.InputTokens}, {p.OutputPrice, *u.OutputTokens}} {
		rate, ok := new(big.Rat).SetString(v.price)
		if !ok {
			return u
		}
		sum.Add(sum, rate.Mul(rate, new(big.Rat).SetInt64(int64(v.count))))
	}
	sum.Quo(sum, big.NewRat(1000000, 1))
	u.ActualCost = sum.FloatString(6)
	u.Settled = true
	return u
}
