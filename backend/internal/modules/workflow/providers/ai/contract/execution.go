package contract

import "fmt"

// ExecutionSettings 是执行约束，独立于任何售价或采购价格。
type ExecutionSettings struct {
	MaxOutputTokens      int    `json:"maxOutputTokens,omitempty"`
	OutputTokenParameter string `json:"outputTokenParameter,omitempty"`
	SupportsTools        *bool  `json:"supportsTools,omitempty"`
}

func (s ExecutionSettings) Merge(over ExecutionSettings) ExecutionSettings {
	if over.MaxOutputTokens != 0 {
		s.MaxOutputTokens = over.MaxOutputTokens
	}
	if over.OutputTokenParameter != "" {
		s.OutputTokenParameter = over.OutputTokenParameter
	}
	if over.SupportsTools != nil {
		s.SupportsTools = over.SupportsTools
	}
	return s
}

func (s ExecutionSettings) Validate() error {
	if s.MaxOutputTokens < 0 || s.MaxOutputTokens > 65536 {
		return fmt.Errorf("最大输出 Token 须为 1–65536，留空沿用默认值")
	}
	if s.OutputTokenParameter != "" && s.OutputTokenParameter != "max_tokens" && s.OutputTokenParameter != "max_completion_tokens" {
		return fmt.Errorf("输出上限参数不受支持")
	}
	return nil
}
