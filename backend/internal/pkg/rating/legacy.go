package rating

import (
	"fmt"
	"math/big"
	"strings"
)

// LegacyMicros 仅解释旧服务商金额：保留科学计数法及不足一微元向上取整的原语义。
// 新价目配置必须使用 Micros，不得借此接口接受隐藏的精度或舍入规则。
func LegacyMicros(raw string) (int64, error) {
	if raw == "" || len(raw) > 40 {
		return 0, fmt.Errorf("旧回执金额格式或范围无效")
	}
	parts := strings.FieldsFunc(raw, func(char rune) bool { return char == 'e' || char == 'E' })
	if len(parts) > 2 || len(parts) == 0 || strings.HasPrefix(raw, "e") || strings.HasPrefix(raw, "E") || strings.HasSuffix(raw, "e") || strings.HasSuffix(raw, "E") {
		return 0, fmt.Errorf("旧回执金额格式无效")
	}
	if strings.Count(raw, "e")+strings.Count(raw, "E") > 1 {
		return 0, fmt.Errorf("旧回执金额指数无效")
	}
	decimal := strings.Split(parts[0], ".")
	if len(decimal) > 2 {
		return 0, fmt.Errorf("旧回执金额格式无效")
	}
	digits := func(value string) bool {
		if value == "" {
			return false
		}
		for _, char := range value {
			if char < '0' || char > '9' {
				return false
			}
		}
		return true
	}
	for _, part := range decimal {
		if !digits(part) {
			return 0, fmt.Errorf("旧回执金额必须为非负十进制")
		}
	}
	if len(parts) == 2 {
		exponent := parts[1]
		if strings.HasPrefix(exponent, "+") || strings.HasPrefix(exponent, "-") {
			exponent = exponent[1:]
		}
		if len(exponent) > 3 || !digits(exponent) {
			return 0, fmt.Errorf("旧回执金额指数无效")
		}
	}
	value, ok := new(big.Rat).SetString(raw)
	if !ok || value.Sign() < 0 {
		return 0, fmt.Errorf("旧回执金额无效")
	}
	value.Mul(value, big.NewRat(1000000, 1))
	return rounded(value, true)
}
