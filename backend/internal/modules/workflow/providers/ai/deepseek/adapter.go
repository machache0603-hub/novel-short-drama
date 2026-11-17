// Package deepseek 处理 DeepSeek 系列：思考开关与强度参数，以及思考模式下
// reasoning_content 的续轮回传（带工具时每轮都必须完整回传，否则上游返回 400）。
// 依据 https://api-docs.deepseek.com/guides/thinking_mode/ 与 create-chat-completion 接口说明。
package deepseek

import (
	"backend/internal/modules/workflow/providers/ai/contract"
	"backend/internal/pkg/chat"
	"fmt"
)

// 官方取值 none/low/high/max；minimal、medium、xhigh 为兼容写法，由上游映射。
var efforts = []string{"none", "minimal", "low", "medium", "high", "xhigh", "max"}

type Adapter struct{}

func (Adapter) Family() contract.Family { return contract.FamilyDeepSeek }

// Capabilities：DeepSeek 接口支持函数调用，不接受图片输入（可由配置覆盖）。
func (Adapter) Capabilities(ep contract.Endpoint, _ contract.Protocol) chat.Capabilities {
	return contract.Capabilities(ep.Settings, true, false)
}

func (Adapter) Prepare(call *contract.Call) error {
	s := call.Endpoint.Settings
	if err := contract.OneOf("DeepSeek 思考强度", s.Effort, efforts); err != nil {
		return err
	}
	switch call.Protocol {
	case contract.ProtocolChatCompletions:
		if err := contract.OneOf("DeepSeek 思考模式", s.Thinking, []string{"enabled", "disabled"}); err != nil {
			return err
		}
		if s.Thinking != "" {
			call.SetExtra("thinking", map[string]any{"type": s.Thinking})
		}
		contract.ApplyEffort(call, s.Effort)
		// 思考模式下 reasoning_content 由服务器保存；带工具时必须原样回传，不带工具时上游会忽略。
		call.ReplayReasoning = true
	case contract.ProtocolMessages:
		// DeepSeek 的 Anthropic 兼容格式：强度放在 output_config.effort，思考块由编解码器原样续传。
		if err := contract.OneOf("DeepSeek 思考强度", s.Effort, []string{"low", "high", "max"}); err != nil {
			return err
		}
		contract.ApplyEffort(call, s.Effort)
	default:
		return fmt.Errorf("DeepSeek 系列不支持 %s 协议，请选择 Chat Completions 或 Anthropic Messages", call.Protocol)
	}
	return nil
}
