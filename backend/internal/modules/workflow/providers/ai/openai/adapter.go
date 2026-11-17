// Package openai 处理 OpenAI 系列（Astra、Sol、Terra、Luna 等）：按型号校验思考强度，
// 并按官方要求限制 Chat Completions 下的工具调用（部分型号的工具调用必须使用 Responses）。
// 依据 https://developers.openai.com/api/docs/guides/latest-model 与 migrate-to-responses。
// 新型号沿用既有协议时只需在 specs 中增加一行配置。
package openai

import (
	"backend/internal/modules/workflow/providers/ai/contract"
	"backend/internal/pkg/chat"
	"fmt"
)

type spec struct {
	efforts []string
	// chatToolsNeedResponses：Chat Completions 可用，但工具调用必须使用 Responses。
	chatToolsNeedResponses bool
	// chatToolsOnlyWithoutReasoning：Chat Completions 下只有思考强度为 none 才能函数调用。
	chatToolsOnlyWithoutReasoning bool
	// reasoningContext：Responses 下复用前几轮推理的设置（GPT-6.1 Sol 为 all_turns）。
	reasoningContext string
}

var (
	noNone   = []string{"low", "medium", "high", "xhigh", "max"}
	withNone = []string{"none", "low", "medium", "high", "xhigh", "max"}
	anyValue = []string{"none", "minimal", "low", "medium", "high", "xhigh"}
)

// 官方文档列出的型号差异：Astra 与 6.1 Sol 不支持 none；Astra、6.1 Sol、6.1 Terra 的工具调用需要 Responses；
// GPT-6 Sol 与 Luna 在 Chat Completions 中仅在 none 时支持函数调用。
var specs = map[string]spec{
	"gpt-6-astra":   {efforts: noNone, chatToolsNeedResponses: true},
	"gpt-6.1-sol":   {efforts: noNone, chatToolsNeedResponses: true, reasoningContext: "all_turns"},
	"gpt-6.1-terra": {efforts: withNone, chatToolsNeedResponses: true},
	"gpt-6-sol":     {efforts: withNone, chatToolsOnlyWithoutReasoning: true},
	"gpt-6-luna":    {efforts: withNone, chatToolsOnlyWithoutReasoning: true},
}

func specFor(model string) (spec, bool) {
	for name, s := range specs {
		if contract.MatchModel(model, name) {
			return s, true
		}
	}
	return spec{efforts: anyValue}, false
}

type Adapter struct{}

func (Adapter) Family() contract.Family { return contract.FamilyOpenAI }

func (Adapter) Capabilities(ep contract.Endpoint, protocol contract.Protocol) chat.Capabilities {
	caps := contract.Capabilities(ep.Settings, true, true)
	s, _ := specFor(ep.Model)
	if protocol == contract.ProtocolChatCompletions {
		if s.chatToolsNeedResponses || s.chatToolsOnlyWithoutReasoning && ep.Settings.Effort != "none" {
			caps.Tools = false
		}
	}
	return caps
}

func (a Adapter) Prepare(call *contract.Call) error {
	if call.Protocol == contract.ProtocolMessages {
		return fmt.Errorf("OpenAI 系列不支持 Anthropic Messages 协议")
	}
	s, _ := specFor(call.Endpoint.Model)
	effort := call.Endpoint.Settings.Effort
	if err := contract.OneOf(call.Endpoint.Model+" 思考强度", effort, s.efforts); err != nil {
		return err
	}
	if len(call.Request.Tools) > 0 && !a.Capabilities(call.Endpoint, call.Protocol).Tools {
		return fmt.Errorf("%s 在 Chat Completions 下不能调用工具，请改用 Responses 协议", call.Endpoint.Model)
	}
	contract.ApplyEffort(call, effort)
	if call.Protocol == contract.ProtocolResponses && s.reasoningContext != "" {
		reasoning, _ := call.Extra["reasoning"].(map[string]any)
		if reasoning == nil {
			reasoning = map[string]any{}
		}
		reasoning["context"] = s.reasoningContext
		call.SetExtra("reasoning", reasoning)
	}
	return nil
}
