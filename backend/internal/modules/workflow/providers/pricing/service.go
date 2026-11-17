package pricing

import (
	"backend/internal/pkg/rating"
	"fmt"
	"regexp"
)

// Decimal strings are stored without floating-point conversion. Token rates are yuan / million tokens.
type Price struct {
	Plan                 *rating.Version   `json:"plan,omitempty"`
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
	if p.Plan != nil {
		return rating.Validate(*p.Plan)
	}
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
