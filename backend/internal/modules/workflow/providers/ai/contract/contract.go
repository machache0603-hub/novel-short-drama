// Package contract 定义文本模型接入的共享契约：模型系列、接口协议、网关预设、
// 单次调用描述、续轮状态，以及协议编解码器与系列适配器的接口。
// 本包只依赖通用 pkg，不依赖任何协议或系列实现，供各子包共同引用以避免循环依赖。
package contract

import (
	"backend/internal/pkg/chat"
	"encoding/json"
	"fmt"
	"io"
	"slices"
	"strings"
)

// Family 是模型系列：决定型号参数、能力与特殊兼容逻辑，不决定接口协议。
type Family string

const (
	FamilyGeneric   Family = "generic"
	FamilyDeepSeek  Family = "deepseek"
	FamilyOpenAI    Family = "openai"
	FamilyAnthropic Family = "anthropic"
)

// Protocol 是上游实际提供的接口协议，由配置决定，不按域名或型号名称猜测。
type Protocol string

const (
	ProtocolChatCompletions Protocol = "chat_completions"
	ProtocolResponses       Protocol = "responses"
	ProtocolMessages        Protocol = "messages"
)

// Gateway 是网关兼容预设：只描述与标准接口确有差异的约定（目前是 Messages 的鉴权头）。
type Gateway string

const (
	GatewayStandard Gateway = "standard"
	GatewayNewAPI   Gateway = "newapi"
	GatewaySub2API  Gateway = "sub2api"
)

var (
	families  = []Family{FamilyGeneric, FamilyDeepSeek, FamilyOpenAI, FamilyAnthropic}
	protocols = []Protocol{ProtocolChatCompletions, ProtocolResponses, ProtocolMessages}
	gateways  = []Gateway{GatewayStandard, GatewayNewAPI, GatewaySub2API}
)

func ValidFamily(v Family) bool     { return slices.Contains(families, v) }
func ValidProtocol(v Protocol) bool { return slices.Contains(protocols, v) }
func ValidGateway(v Gateway) bool   { return slices.Contains(gateways, v) }

// Settings 是可选的系列、协议、网关、能力与型号参数。空值表示沿用上一级（服务商默认）
// 或原有行为；旧配置没有这些字段时保持原样。
type Settings struct {
	Family   Family   `json:"family,omitempty"`
	Protocol Protocol `json:"protocol,omitempty"`
	Gateway  Gateway  `json:"gateway,omitempty"`
	// 能力覆盖：nil 表示使用系列默认。
	Tools  *bool `json:"tools,omitempty"`
	Vision *bool `json:"vision,omitempty"`
	// 思考强度：OpenAI reasoning effort / Anthropic output_config.effort / DeepSeek reasoning_effort。
	Effort string `json:"effort,omitempty"`
	// 思考模式：DeepSeek enabled|disabled；Anthropic adaptive|disabled|between_tools|enabled。
	Thinking string `json:"thinking,omitempty"`
	// 仅旧版 Anthropic 手动思考（enabled）使用的 budget_tokens。
	ThinkingBudget int `json:"thinkingBudget,omitempty"`
}

// Merge 返回以 over 中非空字段覆盖 s 的结果（服务商默认 + 型号覆盖）。
func (s Settings) Merge(over Settings) Settings {
	if over.Family != "" {
		s.Family = over.Family
	}
	if over.Protocol != "" {
		s.Protocol = over.Protocol
	}
	if over.Gateway != "" {
		s.Gateway = over.Gateway
	}
	if over.Tools != nil {
		s.Tools = over.Tools
	}
	if over.Vision != nil {
		s.Vision = over.Vision
	}
	if over.Effort != "" {
		s.Effort = over.Effort
	}
	if over.Thinking != "" {
		s.Thinking = over.Thinking
	}
	if over.ThinkingBudget != 0 {
		s.ThinkingBudget = over.ThinkingBudget
	}
	return s
}

var effortPattern = []string{"none", "minimal", "low", "medium", "high", "xhigh", "max"}
var thinkingModes = []string{"enabled", "disabled", "adaptive", "between_tools"}

// Validate 只做与系列无关的格式校验；型号相关的取值由系列适配器在调用前校验。
func (s Settings) Validate() error {
	if s.Family != "" && !ValidFamily(s.Family) {
		return fmt.Errorf("不支持的模型系列：%s", s.Family)
	}
	if s.Protocol != "" && !ValidProtocol(s.Protocol) {
		return fmt.Errorf("不支持的接口协议：%s", s.Protocol)
	}
	if s.Gateway != "" && !ValidGateway(s.Gateway) {
		return fmt.Errorf("不支持的网关兼容配置：%s", s.Gateway)
	}
	if s.Effort != "" && !slices.Contains(effortPattern, s.Effort) {
		return fmt.Errorf("思考强度只能是 %s", strings.Join(effortPattern, "、"))
	}
	if s.Thinking != "" && !slices.Contains(thinkingModes, s.Thinking) {
		return fmt.Errorf("思考模式只能是 %s", strings.Join(thinkingModes, "、"))
	}
	if s.ThinkingBudget < 0 || s.ThinkingBudget > 200000 {
		return fmt.Errorf("思考预算需在 0～200000 之间")
	}
	if s.ThinkingBudget > 0 && s.Thinking != "enabled" {
		return fmt.Errorf("思考预算仅用于 enabled 思考模式")
	}
	return nil
}

// Endpoint 是一次调用的上游连接：地址、Key、精确型号与生效配置。Public 为用户自填地址，
// 必须使用逐次校验公网地址的客户端。
type Endpoint struct {
	Base, Key, Model  string
	Settings          Settings
	ExecutionSettings ExecutionSettings
	Public            bool
}

// Image 随最后一条用户消息发送的图片附件。
type Image struct {
	Name string
	Mime string
	Data []byte
}

// Call 是一次上游调用的完整描述，由注册表构造、系列适配器补充参数、协议编解码器序列化。
type Call struct {
	Endpoint Endpoint
	Family   Family
	Protocol Protocol
	Gateway  Gateway
	Request  chat.Request
	Images   []Image
	// MaxOutput 为 0 时不发送输出上限（保持旧版用户自建 OpenAI 兼容请求的原样）；
	// Messages 协议必须带 max_tokens，缺省时由编解码器使用协议默认值。
	MaxOutput int
	// OutputParam 是 Chat Completions 的输出上限字段名：max_tokens 或 max_completion_tokens。
	OutputParam string
	Stream      bool
	// Extra 是系列适配器添加的顶层字段（已按型号校验），编解码器原样合并。
	Extra map[string]any
	// ReplayReasoning 让 Chat Completions 在助手历史消息中回传 reasoning_content（DeepSeek 带工具时必需）。
	ReplayReasoning bool
}

// SetExtra 写入系列参数；nil 值删除字段。
func (c *Call) SetExtra(key string, value any) {
	if c.Extra == nil {
		c.Extra = map[string]any{}
	}
	if value == nil {
		delete(c.Extra, key)
		return
	}
	c.Extra[key] = value
}

// Codec 是一种接口协议的编解码器：同时提供普通与流式调用的请求构造和响应解析。
type Codec interface {
	Protocol() Protocol
	// Encode 返回相对 Base 的请求地址与请求体。
	Encode(call *Call) (url string, body []byte, err error)
	Decode(call *Call, body []byte) (chat.Result, error)
	DecodeStream(call *Call, body io.Reader, emit func(chat.Event)) (chat.Result, error)
}

// Adapter 是一个模型系列的适配器：给出能力、校验型号参数并补充系列专有字段。
type Adapter interface {
	Family() Family
	Capabilities(ep Endpoint, protocol Protocol) chat.Capabilities
	Prepare(call *Call) error
}

// MaxStateBytes 限制单条消息保存的续轮状态大小。
const MaxStateBytes = 512 << 10

// State 是续轮所需的协议状态（DeepSeek reasoning_content、Responses 输出项、Messages 内容块含思考签名），
// 由服务器随助手消息保存，只在同一协议、同一型号的后续请求中原样回传，不作为正文或诊断公开。
type State struct {
	Protocol  Protocol        `json:"protocol"`
	Model     string          `json:"model"`
	Reasoning string          `json:"reasoning,omitempty"`
	Items     json.RawMessage `json:"items,omitempty"`
}

// EncodeState 序列化状态；超出大小限制时放弃保存（之后按正文与工具调用重建历史）。
func EncodeState(s State) json.RawMessage {
	if s.Reasoning == "" && len(s.Items) == 0 {
		return nil
	}
	raw, err := json.Marshal(s)
	if err != nil || len(raw) > MaxStateBytes {
		return nil
	}
	return raw
}

// StateFor 取出与本次调用匹配的状态：协议和型号必须一致，内容必须是合法 JSON。
func StateFor(raw json.RawMessage, protocol Protocol, model string) (State, bool) {
	if len(raw) == 0 || len(raw) > MaxStateBytes {
		return State{}, false
	}
	var s State
	if json.Unmarshal(raw, &s) != nil || s.Protocol != protocol || s.Model != model {
		return State{}, false
	}
	if len(s.Items) > 0 && !json.Valid(s.Items) {
		return State{}, false
	}
	return s, true
}

// WireToolName 与 LocalToolName 在边界往返转换站内工具名：上游函数名不允许点号。
func WireToolName(name string) string  { return strings.ReplaceAll(name, ".", "__") }
func LocalToolName(name string) string { return strings.ReplaceAll(name, "__", ".") }

// 单次回答与工具调用的上限，所有协议共用。
const (
	MaxTextBytes      = 256 << 10
	MaxToolCalls      = 12
	MaxArgumentsBytes = 64 << 10
)

// FinishCalls 校验并整理模型返回的工具调用：名称还原、参数为合法 JSON、数量与大小受限。
func FinishCalls(calls []chat.Call) ([]chat.Call, error) {
	if len(calls) > MaxToolCalls {
		return nil, fmt.Errorf("too many model tool calls")
	}
	out := make([]chat.Call, 0, len(calls))
	for _, c := range calls {
		c.Name = LocalToolName(c.Name)
		if len(c.Arguments) == 0 {
			c.Arguments = json.RawMessage(`{}`)
		}
		if len(c.Arguments) > MaxArgumentsBytes {
			return nil, fmt.Errorf("tool arguments too large")
		}
		if c.ID == "" || c.Name == "" || !json.Valid(c.Arguments) {
			return nil, fmt.Errorf("invalid tool call")
		}
		out = append(out, c)
	}
	return out, nil
}
