package pricing

import (
	"backend/internal/pkg/meter"
	"fmt"
	"math/big"
	"regexp"
)

// Decimal strings are stored without floating-point conversion. Token rates are yuan / million tokens.
type Price struct {
	Mode        string `json:"mode"`
	UnitPrice   string `json:"unitPrice,omitempty"`
	InputPrice  string `json:"inputPrice,omitempty"`
	OutputPrice string `json:"outputPrice,omitempty"`
}

var modelPricePattern = regexp.MustCompile(`^(0|[1-9][0-9]{0,5})(\.[0-9]{1,6})?$`)

func (p Price) Validate(mode string) error {
	if p.Mode != mode {
		return fmt.Errorf("本站计费方式必须与上游一致，请重新获取计费信息")
	}
	values := []string{p.UnitPrice}
	if mode == "per_token" {
		values = []string{p.InputPrice, p.OutputPrice}
	} else if mode != "per_request" {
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
	if u.Status == "failed" {
		u.ActualCost = "0"
		u.Settled = true
		return u
	}
	if u.Status != "succeeded" && u.Status != "succeeded_storage_failed" {
		return u
	}
	if p.Mode == "per_request" {
		u.ActualCost = p.UnitPrice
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
