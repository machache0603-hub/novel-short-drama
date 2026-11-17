package contract

import (
	"backend/internal/pkg/chat"
	"fmt"
	"slices"
	"strings"
)

// Capabilities 合并能力覆盖与系列默认值。
func Capabilities(s Settings, tools, vision bool) chat.Capabilities {
	if s.Tools != nil {
		tools = *s.Tools
	}
	if s.Vision != nil {
		vision = *s.Vision
	}
	return chat.Capabilities{Tools: tools, Vision: vision}
}

// ApplyEffort 按协议写入思考强度字段：Chat Completions 为 reasoning_effort，
// Responses 为 reasoning.effort，Messages 为 output_config.effort。值须已由系列适配器校验。
func ApplyEffort(call *Call, effort string) {
	if effort == "" {
		return
	}
	switch call.Protocol {
	case ProtocolChatCompletions:
		call.SetExtra("reasoning_effort", effort)
	case ProtocolResponses:
		reasoning, _ := call.Extra["reasoning"].(map[string]any)
		if reasoning == nil {
			reasoning = map[string]any{}
		}
		reasoning["effort"] = effort
		call.SetExtra("reasoning", reasoning)
	case ProtocolMessages:
		call.SetExtra("output_config", map[string]any{"effort": effort})
	}
}

// OneOf 校验取值是否在允许集合内，返回带说明的错误。
func OneOf(label, value string, allowed []string) error {
	if value == "" || slices.Contains(allowed, value) {
		return nil
	}
	return fmt.Errorf("%s不支持 %s，可选：%s", label, value, strings.Join(allowed, "、"))
}

// MatchModel 判断型号是否为某个已知型号或其带日期的快照（如 claude-opus-4-5-20251101），
// 不把 claude-opus-5-5 误认成 claude-opus-5。
func MatchModel(model, known string) bool {
	if model == known {
		return true
	}
	rest, ok := strings.CutPrefix(model, known+"-")
	if !ok || len(rest) < 8 {
		return false
	}
	for _, r := range rest[:8] {
		if r < '0' || r > '9' {
			return false
		}
	}
	return len(rest) == 8 || rest[8] == '-'
}
