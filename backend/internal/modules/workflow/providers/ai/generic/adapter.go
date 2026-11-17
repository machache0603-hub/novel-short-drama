// Package generic 是暂无专用系列适配的通用兼容模型：沿用原有默认能力，
// 只发送管理员或本人明确配置的思考参数，不按型号名称推断任何专有字段。
package generic

import (
	"backend/internal/modules/workflow/providers/ai/contract"
	"backend/internal/pkg/chat"
)

type Adapter struct{}

func (Adapter) Family() contract.Family { return contract.FamilyGeneric }

// Capabilities 保持旧行为：未覆盖时视为支持工具与图片输入。
func (Adapter) Capabilities(ep contract.Endpoint, _ contract.Protocol) chat.Capabilities {
	return contract.Capabilities(ep.Settings, true, true)
}

func (Adapter) Prepare(call *contract.Call) error {
	s := call.Endpoint.Settings
	contract.ApplyEffort(call, s.Effort)
	if call.Protocol == contract.ProtocolMessages && s.Thinking != "" {
		thinking := map[string]any{"type": s.Thinking}
		if s.Thinking == "enabled" && s.ThinkingBudget > 0 {
			thinking["budget_tokens"] = s.ThinkingBudget
		}
		call.SetExtra("thinking", thinking)
	}
	return nil
}
