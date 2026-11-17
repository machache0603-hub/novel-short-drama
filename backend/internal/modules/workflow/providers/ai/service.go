package ai

import (
	"backend/internal/modules/workflow/providers/ai/contract"
	"backend/internal/modules/workflow/providers/ai/transport"
	"backend/internal/pkg/chat"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/netguard"
	"context"
	"encoding/json"
	"fmt"
	"math/rand"
	"net"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	taskcontract "backend/internal/modules/workflow/internal/task/contract"
)

// Provider 第三方 AI 的最小抽象:输入指令与上游文本,返回输出与消耗 token 数。
// 文本节点与辅助请求沿用这一门面；实际协议与系列由注册表按配置选择。
type Provider interface {
	Name() string
	Generate(ctx context.Context, instruction, input string) (output string, tokens int, err error)
}

// ImageInput 一张随任务下发的图片附件;name 随请求以文本标签下发,
// 提示词里可用【图片附件·名称】指代具体某张图。
type ImageInput = contract.Image

// VisionCapable 支持图片输入的执行器；模型能力关闭图片输入时调用会被拒绝，不发送请求。
type VisionCapable interface {
	GenerateWithImages(ctx context.Context, instruction, input string, images []ImageInput) (string, int, error)
}

// EndpointProvider 是按端点配置构造的执行器：同一实现覆盖普通与流式调用。
// OpenAIProvider / AnthropicProvider 为兼容旧代码保留的别名。
type EndpointProvider struct {
	endpoint contract.Endpoint
	family   contract.Family
	protocol contract.Protocol
	gateway  contract.Gateway
	adapter  contract.Adapter
	codec    contract.Codec
	client   *http.Client
}

type OpenAIProvider = EndpointProvider
type AnthropicProvider = EndpointProvider

func (p *EndpointProvider) Name() string { return p.endpoint.Model }
func (p *EndpointProvider) BaseURL() string {
	// 与旧实现一致：Messages 地址去掉末尾 /v1，避免拼出 /v1/v1/messages。
	if p.protocol == contract.ProtocolMessages {
		return strings.TrimSuffix(p.endpoint.Base, "/v1")
	}
	return p.endpoint.Base
}
func (p *EndpointProvider) Endpoint() contract.Endpoint { return p.endpoint }
func (p *EndpointProvider) Protocol() contract.Protocol { return p.protocol }
func (p *EndpointProvider) Family() contract.Family     { return p.family }

// Capabilities 由系列适配器结合型号与协议给出，并应用管理员或本人的能力覆盖。
func (p *EndpointProvider) Capabilities() chat.Capabilities {
	caps := p.adapter.Capabilities(p.endpoint, p.protocol)
	if setting := p.endpoint.ExecutionSettings.SupportsTools; setting != nil {
		caps.Tools = caps.Tools && *setting
	}
	return caps
}

// NewHTTPProvider 旧入口：未配置系列与协议时保持原有行为（Anthropic 官方地址走 Messages，其余走 Chat Completions）。
func NewHTTPProvider(apiBase, apiKey, model string) Provider {
	return NewDefaultRegistry().ProviderOrUnavailable(contract.Endpoint{Base: apiBase, Key: apiKey, Model: model})
}

// NewUserHTTPProvider 用于用户自行填写的接口地址：每次拨号都重新校验解析结果，
// 并直接连接已校验的公网 IP，阻断 DNS 重绑定和访问云元数据/内网地址。
func NewUserHTTPProvider(apiBase, apiKey, model string) Provider {
	return NewDefaultRegistry().ProviderOrUnavailable(contract.Endpoint{Base: apiBase, Key: apiKey, Model: model, Public: true})
}

// NewOpenAIProvider 创建 Chat Completions 执行器(DeepSeek / Qwen 等通用兼容接口)。
func NewOpenAIProvider(apiBase, apiKey, model string) Provider {
	p, _ := NewDefaultRegistry().Provider(contract.Endpoint{Base: apiBase, Key: apiKey, Model: model, Settings: contract.Settings{Protocol: contract.ProtocolChatCompletions}})
	return p
}

// NewAnthropicProvider 创建 Anthropic Messages 执行器(Claude 系列)。
func NewAnthropicProvider(apiBase, apiKey, model string) *AnthropicProvider {
	p, _ := NewDefaultRegistry().Provider(contract.Endpoint{Base: apiBase, Key: apiKey, Model: model, Settings: contract.Settings{Family: contract.FamilyAnthropic, Protocol: contract.ProtocolMessages}})
	return p
}

/* ---------- 内置模拟(无 API Key 时) ---------- */

type MockProvider struct{}

func (MockProvider) Name() string { return "内置模拟" }

func (MockProvider) Generate(ctx context.Context, instruction, input string) (string, int, error) {
	// 模拟 0.8~1.8 秒的处理耗时,可被停止操作打断
	d := time.Duration(800+rand.Intn(1000)) * time.Millisecond
	select {
	case <-ctx.Done():
		return "", 0, ctx.Err()
	case <-time.After(d):
	}
	instr, prompt := taskcontract.SplitInstruction(instruction)
	var b strings.Builder
	b.WriteString("【模拟输出】已按指令处理输入。\n")
	if instr != "" {
		b.WriteString("任务指令(仅本任务生效):" + firstLine(instr) + "\n")
	}
	b.WriteString("本任务提示词:" + firstLine(prompt) + "\n")
	fmt.Fprintf(&b, "输入规模:%d 字。\n(在根目录 .env 为服务商配置 Key 后,此节点将调用真实模型)",
		utf8.RuneCountInString(input))
	return b.String(), utf8.RuneCountInString(input)/3 + 120, nil
}

func firstLine(s string) string {
	if i := strings.IndexByte(s, '\n'); i > 0 {
		return s[:i]
	}
	return s
}

/* ---------- 统一调用：普通与流式共用同一套请求构造、鉴权与计费上报 ---------- */

// outputLimit 返回本次请求的输出上限与字段名。报价与实际请求使用同一份设置：
// 平台计费调用的上下文必有管理员快照；没有快照的用户自建普通调用不附加字段（Messages 必填，用默认值）。
func (p *EndpointProvider) outputLimit(ctx context.Context, stream bool, requested int) (int, string) {
	settings, configured := ctx.Value(outputLimitKey{}).(OutputTokenSettings)
	if !configured && p.endpoint.ExecutionSettings.MaxOutputTokens > 0 {
		settings = OutputTokenSettings{MaxTokens: p.endpoint.ExecutionSettings.MaxOutputTokens, Parameter: p.endpoint.ExecutionSettings.OutputTokenParameter}
		if settings.Parameter == "" {
			settings.Parameter = "max_tokens"
		}
		configured = true
	}
	if p.protocol == contract.ProtocolMessages {
		switch {
		case configured:
			return settings.MaxTokens, "max_tokens"
		case stream && requested > 0:
			return requested, "max_tokens"
		}
		return AnthropicMaxOutputTokens, "max_tokens"
	}
	param := "max_tokens"
	if configured && settings.Parameter == "max_completion_tokens" {
		param = settings.Parameter
	}
	if stream {
		limit := requested
		if configured {
			limit = settings.MaxTokens
		}
		if limit <= 0 {
			limit = MaxOutputTokens(ctx, p.endpoint.Base)
		}
		return limit, param
	}
	if configured {
		return settings.MaxTokens, param
	}
	return 0, ""
}

func (p *EndpointProvider) newCall(ctx context.Context, req chat.Request, images []ImageInput, stream bool) (*contract.Call, error) {
	call := &contract.Call{Endpoint: p.endpoint, Family: p.family, Protocol: p.protocol, Gateway: p.gateway, Request: req, Images: images, Stream: stream}
	call.MaxOutput, call.OutputParam = p.outputLimit(ctx, stream, req.MaxOutput)
	if err := p.adapter.Prepare(call); err != nil {
		return nil, err
	}
	return call, nil
}

// Check 不发网络请求：按实际调用同样的系列适配与协议编码，生成一次最小请求体（模型声明支持工具时附带一个示例工具），
// 用于后台展示“配置是否可用”。系列与协议不兼容、思考参数不被该型号接受等问题与真实调用在同一处报错。
func (p *EndpointProvider) Check() error {
	req := chat.Request{System: "check", Messages: []chat.Message{{Role: "user", Content: "check"}}, MaxOutput: 16}
	if p.Capabilities().Tools {
		req.Tools = []chat.Tool{{Name: "check.probe", Description: "check", Input: json.RawMessage(`{"type":"object","properties":{}}`)}}
	}
	_, err := p.Encode(context.Background(), req, true)
	return err
}

// Encode 返回本次调用实际会发送的请求体（供报价按真实序列化大小估算输入）。
func (p *EndpointProvider) Encode(ctx context.Context, req chat.Request, stream bool) ([]byte, error) {
	call, err := p.newCall(ctx, req, nil, stream)
	if err != nil {
		return nil, err
	}
	_, body, err := p.codec.Encode(call)
	return body, err
}

func (p *EndpointProvider) invoke(ctx context.Context, req chat.Request, images []ImageInput, stream bool, emit func(chat.Event)) (chat.Result, error) {
	call, err := p.newCall(ctx, req, images, stream)
	if err != nil {
		return chat.Result{}, err
	}
	url, body, err := p.codec.Encode(call)
	if err != nil {
		return chat.Result{}, err
	}
	resp, err := transport.Post(ctx, p.client, url, transport.Headers(p.protocol, p.gateway, p.endpoint.Key, stream), body)
	if err != nil {
		return chat.Result{}, err
	}
	defer resp.Body.Close()
	var result chat.Result
	if stream {
		result, err = p.codec.DecodeStream(call, resp.Body, emit)
	} else {
		var raw []byte
		if raw, err = transport.ReadAll(resp.Body, 8<<20); err == nil {
			result, err = p.codec.Decode(call, raw)
		}
	}
	if err != nil {
		return chat.Result{}, err
	}
	// 记录实际协议，供使用记录与钱包对账；不从上游响应读取。
	result.Usage.Protocol = string(p.protocol)
	if err = meter.Report(ctx, "", "succeeded", meter.Billing{}, result.Usage); err != nil {
		return chat.Result{}, err
	}
	return result, nil
}

func tokensOf(u meter.TokenUsage) int {
	if u.Total != nil {
		return *u.Total
	}
	if input, output := u.Counts(); input != nil && output != nil {
		return *input + *output
	}
	return 0
}

func (p *EndpointProvider) generate(ctx context.Context, instruction, input string, images []ImageInput) (string, int, error) {
	result, err := p.invoke(ctx, chat.Request{System: instruction, Messages: []chat.Message{{Role: "user", Content: input}}}, images, false, nil)
	if err != nil {
		return "", 0, err
	}
	if result.Message.Content == "" && p.protocol == contract.ProtocolMessages {
		return "", 0, fmt.Errorf("anthropic api 响应中没有文本内容")
	}
	return result.Message.Content, tokensOf(result.Usage), nil
}

func (p *EndpointProvider) Generate(ctx context.Context, instruction, input string) (string, int, error) {
	return p.generate(ctx, instruction, input, nil)
}

// GenerateWithImages 多模态输入；模型能力关闭图片输入时直接拒绝，不发送请求。
func (p *EndpointProvider) GenerateWithImages(ctx context.Context, instruction, input string, images []ImageInput) (string, int, error) {
	if !p.Capabilities().Vision {
		return "", 0, fmt.Errorf("该模型未开启图片输入")
	}
	return p.generate(ctx, instruction, input, images)
}

// IsPublicIP reports whether an address is safe for an outbound model endpoint.
func IsPublicIP(ip net.IP) bool { return netguard.IsPublicIP(ip) }

// PublicOnlyHTTPClient creates the SSRF-hardened client used by user models.
func PublicOnlyHTTPClient(timeout time.Duration) *http.Client {
	return transport.PublicOnlyClient(timeout)
}

func publicOnlyHTTPClient(timeout time.Duration) *http.Client {
	return transport.PublicOnlyClient(timeout)
}
func publicOnlyClientWithLookup(timeout time.Duration, lookup func(context.Context, string) ([]net.IPAddr, error)) *http.Client {
	return transport.PublicOnlyClientWithLookup(timeout, lookup)
}
