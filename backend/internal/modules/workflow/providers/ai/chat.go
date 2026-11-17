package ai

import (
	"backend/internal/modules/workflow/providers/ai/contract"
	"backend/internal/pkg/chat"
	"context"
	"fmt"
)

// ChatModel 与原有 Provider 并存，复用其客户端、协议和安全边界。
type ChatModel = chat.Model
type ChatCapabilities = chat.Capabilities
type ChatRequest = chat.Request
type ChatEvent = chat.Event
type ChatResult = chat.Result

type chatModel struct {
	provider     *EndpointProvider
	capabilities chat.Capabilities
}

// ChatFromProvider 把执行器转换为对话通道。tools 为管理员价格配置中的工具能力覆盖：
// 只能关闭（与系列/协议给出的能力取交集），不能为官方要求改用其他协议的型号强行开启工具。
func ChatFromProvider(provider Provider, tools *bool) (ChatModel, error) {
	p, ok := provider.(*EndpointProvider)
	if !ok || p == nil {
		return nil, fmt.Errorf("此模型不支持对话通道")
	}
	caps := p.Capabilities()
	if tools != nil {
		caps.Tools = caps.Tools && *tools
	}
	return &chatModel{provider: p, capabilities: caps}, nil
}

func (m *chatModel) Name() string                    { return m.provider.Name() }
func (m *chatModel) Capabilities() chat.Capabilities { return m.capabilities }

// Stream 流式调用一次上游：正文逐段回调；工具调用、用量与结束事件在完整解析后发出。
// 上游返回的续轮状态随结果消息返回，由调用方保存并在后续请求中原样回传。
func (m *chatModel) Stream(ctx context.Context, in chat.Request, emit func(chat.Event)) (chat.Result, error) {
	if !m.capabilities.Tools {
		in.Tools = nil
	}
	out, err := m.provider.invoke(ctx, in, nil, true, emit)
	if err != nil {
		return out, err
	}
	if emit != nil {
		for _, c := range out.Message.Calls {
			copy := c
			emit(chat.Event{Type: "tool_call", Call: &copy})
		}
		usage := out.Usage
		emit(chat.Event{Type: "usage", Usage: &usage})
		emit(chat.Event{Type: "done"})
	}
	return out, nil
}

// WireRequest 旧入口：按 Chat Completions（anthropic=false）或 Messages（true）序列化流式请求，
// 输出上限规则与实际请求一致。
func WireRequest(ctx context.Context, req chat.Request, model string, anthropic bool) ([]byte, error) {
	settings := contract.Settings{Protocol: contract.ProtocolChatCompletions}
	if anthropic {
		settings = contract.Settings{Family: contract.FamilyAnthropic, Protocol: contract.ProtocolMessages}
	}
	p, err := NewDefaultRegistry().Provider(contract.Endpoint{Base: "https://wire.invalid", Model: model, Settings: settings})
	if err != nil {
		return nil, err
	}
	return p.Encode(ctx, req, true)
}

// WireBudget 返回三种协议序列化同一请求的最大字节数（含工具定义与续轮状态），
// 供报价在不确定最终路由协议时保守估算输入。
func WireBudget(ctx context.Context, req chat.Request, model string) int {
	budget := 0
	for _, settings := range []contract.Settings{
		{Protocol: contract.ProtocolChatCompletions},
		{Protocol: contract.ProtocolResponses},
		{Family: contract.FamilyAnthropic, Protocol: contract.ProtocolMessages},
	} {
		p, err := NewDefaultRegistry().Provider(contract.Endpoint{Base: "https://wire.invalid", Model: model, Settings: settings})
		if err != nil {
			continue
		}
		// 续轮状态只对同协议同型号回传；预算对所有消息计入状态大小，保持保守。
		raw, err := p.Encode(ctx, req, true)
		if err == nil && len(raw) > budget {
			budget = len(raw)
		}
	}
	for _, m := range req.Messages {
		budget += len(m.State)
	}
	return budget
}
