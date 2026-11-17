package ai

import (
	"backend/internal/modules/workflow/providers/ai/anthropic"
	"backend/internal/modules/workflow/providers/ai/contract"
	"backend/internal/modules/workflow/providers/ai/deepseek"
	"backend/internal/modules/workflow/providers/ai/generic"
	"backend/internal/modules/workflow/providers/ai/openai"
	"backend/internal/modules/workflow/providers/ai/protocol/chatcompletions"
	"backend/internal/modules/workflow/providers/ai/protocol/messages"
	"backend/internal/modules/workflow/providers/ai/protocol/responses"
	"backend/internal/modules/workflow/providers/ai/transport"
	"context"
	"fmt"
	"net/url"
	"strings"
)

// 便于调用方引用的契约类型。
type (
	Family            = contract.Family
	Protocol          = contract.Protocol
	Gateway           = contract.Gateway
	Settings          = contract.Settings
	ExecutionSettings = contract.ExecutionSettings
	Endpoint          = contract.Endpoint
)

const (
	FamilyGeneric           = contract.FamilyGeneric
	FamilyDeepSeek          = contract.FamilyDeepSeek
	FamilyOpenAI            = contract.FamilyOpenAI
	FamilyAnthropic         = contract.FamilyAnthropic
	ProtocolChatCompletions = contract.ProtocolChatCompletions
	ProtocolResponses       = contract.ProtocolResponses
	ProtocolMessages        = contract.ProtocolMessages
	GatewayStandard         = contract.GatewayStandard
	GatewayNewAPI           = contract.GatewayNewAPI
	GatewaySub2API          = contract.GatewaySub2API
)

// Registry 持有系列适配器、协议编解码器与网络客户端，按配置为每个端点选择实现。
// 通过构造注入，不使用可变全局状态；新增系列只需实现 contract.Adapter 并在构造时传入。
type Registry struct {
	adapters map[contract.Family]contract.Adapter
	codecs   map[contract.Protocol]contract.Codec
	clients  *transport.Clients
}

// NewRegistry 用给定的客户端、适配器与编解码器构造注册表。
func NewRegistry(clients *transport.Clients, adapters []contract.Adapter, codecs []contract.Codec) *Registry {
	r := &Registry{adapters: map[contract.Family]contract.Adapter{}, codecs: map[contract.Protocol]contract.Codec{}, clients: clients}
	for _, a := range adapters {
		r.adapters[a.Family()] = a
	}
	for _, c := range codecs {
		r.codecs[c.Protocol()] = c
	}
	return r
}

// NewDefaultRegistry 注册四个系列与三种协议；每次调用都构造新的实例。
func NewDefaultRegistry() *Registry {
	return NewRegistry(transport.NewClients(),
		[]contract.Adapter{generic.Adapter{}, deepseek.Adapter{}, openai.Adapter{}, anthropic.Adapter{}},
		[]contract.Codec{chatcompletions.Codec{}, responses.Codec{}, messages.Codec{}})
}

// isAnthropicBase 仅用于兼容旧配置：未配置协议时，Anthropic 官方地址沿用原先的 Messages 调用。
// 已配置协议的端点一律按配置，不再按域名决定。
func isAnthropicBase(base string) bool {
	u, err := url.Parse(strings.TrimSpace(base))
	if err != nil || u.Host == "" {
		return strings.Contains(base, "anthropic.com")
	}
	host := strings.ToLower(u.Hostname())
	return host == "anthropic.com" || strings.HasSuffix(host, ".anthropic.com")
}

// ResolveProtocol 返回端点实际使用的协议：配置优先，未配置时保持旧行为。
func ResolveProtocol(ep contract.Endpoint) contract.Protocol {
	if ep.Settings.Protocol != "" {
		return ep.Settings.Protocol
	}
	if isAnthropicBase(ep.Base) {
		return contract.ProtocolMessages
	}
	return contract.ProtocolChatCompletions
}

// ResolveFamily 返回端点的模型系列：配置优先，未配置时旧 Anthropic 官方地址视为 Anthropic，其余为通用。
func ResolveFamily(ep contract.Endpoint) contract.Family {
	if ep.Settings.Family != "" {
		return ep.Settings.Family
	}
	if isAnthropicBase(ep.Base) {
		return contract.FamilyAnthropic
	}
	return contract.FamilyGeneric
}

// Provider 为端点构造执行器。配置无效时返回错误，调用方据此拒绝而不是退回其他协议。
func (r *Registry) Provider(ep contract.Endpoint) (*EndpointProvider, error) {
	if err := ep.Settings.Validate(); err != nil {
		return nil, err
	}
	ep.Base = transport.TrimBase(ep.Base)
	protocol, family := ResolveProtocol(ep), ResolveFamily(ep)
	gateway := ep.Settings.Gateway
	if gateway == "" {
		gateway = contract.GatewayStandard
	}
	adapter, codec := r.adapters[family], r.codecs[protocol]
	if adapter == nil {
		return nil, fmt.Errorf("未注册的模型系列：%s", family)
	}
	if codec == nil {
		return nil, fmt.Errorf("未注册的接口协议：%s", protocol)
	}
	return &EndpointProvider{endpoint: ep, family: family, protocol: protocol, gateway: gateway, adapter: adapter, codec: codec, client: r.clients.For(ep.Public, protocol)}, nil
}

// ProviderOrUnavailable 与 Provider 相同，但配置无效时返回调用即失败的执行器，便于沿用 Provider 门面。
func (r *Registry) ProviderOrUnavailable(ep contract.Endpoint) Provider {
	p, err := r.Provider(ep)
	if err != nil {
		return invalidProvider{model: ep.Model, err: err}
	}
	return p
}

type invalidProvider struct {
	model string
	err   error
}

func (p invalidProvider) Name() string { return p.model }
func (p invalidProvider) Generate(context.Context, string, string) (string, int, error) {
	return "", 0, fmt.Errorf("模型配置无效：%w", p.err)
}
