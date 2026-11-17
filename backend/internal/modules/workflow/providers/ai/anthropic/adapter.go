// Package anthropic 处理 Anthropic 系列（Fable、Mythos、Opus、Sonnet、Haiku）：
// 按型号区分可用的思考模式与 effort 取值，并在 Messages 协议下写入 thinking / output_config。
// 思考块与签名的续轮保留由 Messages 编解码器负责。Claude 由中转站以 Chat Completions 或
// Responses 提供时，按所配置的协议编解码，这里不强制改用 Messages。
// 依据 https://platform.claude.com/docs/en/build-with-claude/thinking 与 effort 文档（2026-11 版本）。
// 新型号沿用既有协议时只需在 specs 中增加一行配置。
package anthropic

import (
	"backend/internal/modules/workflow/providers/ai/contract"
	"backend/internal/pkg/chat"
	"fmt"
	"slices"
)

type spec struct {
	// modes：可显式发送的 thinking.type；未列出的取值会被上游以 400 拒绝。
	modes []string
	// offMaxEffort：disabled / between_tools 仅在 effort 不高于 high 时可用。
	offMaxEffort bool
	efforts      []string
}

var (
	allEfforts = []string{"low", "medium", "high", "xhigh", "max"}
	noXHigh    = []string{"low", "medium", "high", "max"}
)

var specs = map[string]spec{
	"claude-fable-5-2":      {modes: []string{"adaptive"}, efforts: allEfforts},
	"claude-mythos-5-2":     {modes: []string{"adaptive"}, efforts: allEfforts},
	"claude-fable-5-1":      {modes: []string{"adaptive"}, efforts: allEfforts},
	"claude-mythos-5-1":     {modes: []string{"adaptive"}, efforts: allEfforts},
	"claude-fable-5":        {modes: []string{"adaptive"}, efforts: allEfforts},
	"claude-mythos-5":       {modes: []string{"adaptive"}, efforts: allEfforts},
	"claude-opus-5-5":       {modes: []string{"adaptive"}, efforts: allEfforts},
	"claude-sonnet-5-5":     {modes: []string{"adaptive", "between_tools"}, offMaxEffort: true, efforts: allEfforts},
	"claude-haiku-5-5":      {modes: []string{"adaptive", "disabled"}, offMaxEffort: true, efforts: allEfforts},
	"claude-opus-5":         {modes: []string{"adaptive", "disabled"}, offMaxEffort: true, efforts: allEfforts},
	"claude-sonnet-5":       {modes: []string{"adaptive", "disabled"}, efforts: allEfforts},
	"claude-opus-4-8":       {modes: []string{"adaptive", "disabled"}, efforts: allEfforts},
	"claude-opus-4-7":       {modes: []string{"adaptive", "disabled"}, efforts: allEfforts},
	"claude-mythos-preview": {modes: []string{"adaptive", "enabled"}, efforts: noXHigh},
	"claude-opus-4-6":       {modes: []string{"adaptive", "enabled", "disabled"}, efforts: noXHigh},
	"claude-sonnet-4-6":     {modes: []string{"adaptive", "enabled", "disabled"}, efforts: noXHigh},
	"claude-opus-4-5":       {modes: []string{"enabled", "disabled"}, efforts: []string{"low", "medium", "high"}},
	"claude-sonnet-4-5":     {modes: []string{"enabled", "disabled"}},
	"claude-haiku-4-5":      {modes: []string{"enabled", "disabled"}},
}

func specFor(model string) (spec, bool) {
	for name, s := range specs {
		if contract.MatchModel(model, name) {
			return s, true
		}
	}
	return spec{}, false
}

type Adapter struct{}

func (Adapter) Family() contract.Family { return contract.FamilyAnthropic }

// Capabilities：当前 Claude 型号均支持工具与图片输入（可由配置覆盖）。
func (Adapter) Capabilities(ep contract.Endpoint, _ contract.Protocol) chat.Capabilities {
	return contract.Capabilities(ep.Settings, true, true)
}

func (Adapter) Prepare(call *contract.Call) error {
	s := call.Endpoint.Settings
	if call.Protocol != contract.ProtocolMessages {
		// 中转站的 Chat Completions / Responses：只发送明确配置的强度，思考开关由中转实现决定。
		contract.ApplyEffort(call, s.Effort)
		return nil
	}
	sp, known := specFor(call.Endpoint.Model)
	if known {
		if s.Thinking != "" && !slices.Contains(sp.modes, s.Thinking) {
			return fmt.Errorf("%s 不支持思考模式 %s", call.Endpoint.Model, s.Thinking)
		}
		if s.Effort != "" && !slices.Contains(sp.efforts, s.Effort) {
			if len(sp.efforts) == 0 {
				return fmt.Errorf("%s 不支持思考强度参数", call.Endpoint.Model)
			}
			return contract.OneOf(call.Endpoint.Model+" 思考强度", s.Effort, sp.efforts)
		}
		if sp.offMaxEffort && (s.Thinking == "disabled" || s.Thinking == "between_tools") && (s.Effort == "xhigh" || s.Effort == "max") {
			return fmt.Errorf("%s 在 %s 强度下不能关闭思考", call.Endpoint.Model, s.Effort)
		}
	} else if err := contract.OneOf("思考强度", s.Effort, allEfforts); err != nil {
		return err
	}
	if s.Thinking != "" {
		thinking := map[string]any{"type": s.Thinking}
		if s.Thinking == "enabled" {
			limit := call.MaxOutput
			if s.ThinkingBudget < 1024 || limit > 0 && s.ThinkingBudget >= limit {
				return fmt.Errorf("enabled 思考需要 1024 以上且小于输出上限的思考预算")
			}
			thinking["budget_tokens"] = s.ThinkingBudget
		}
		call.SetExtra("thinking", thinking)
	}
	contract.ApplyEffort(call, s.Effort)
	return nil
}
