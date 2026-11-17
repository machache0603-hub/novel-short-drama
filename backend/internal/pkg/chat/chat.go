// Package chat 定义跨模块的对话传输契约，不依赖业务模块。
package chat

import (
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"context"
	"encoding/json"
	"errors"
)

type Capabilities struct {
	Tools      bool `json:"tools"`
	Vision     bool `json:"vision"`
	MaxContext int  `json:"maxContext"`
}
type Tool struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Input       json.RawMessage `json:"input"`
}
type Call struct {
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	Arguments json.RawMessage `json:"arguments"`
}
type Message struct {
	Role    string `json:"role"`
	Content string `json:"content"`
	Calls   []Call `json:"calls,omitempty"`
	CallID  string `json:"callId,omitempty"`
	// State 是协议续轮状态（思考签名、Responses 输出项、reasoning_content 等），可选；
	// 由服务器保存并原样回传给同一协议、同一型号，不作为正文展示或公开诊断。
	State json.RawMessage `json:"state,omitempty"`
}
type Request struct {
	System    string    `json:"system"`
	Messages  []Message `json:"messages"`
	Tools     []Tool    `json:"tools,omitempty"`
	MaxOutput int       `json:"maxOutput"`
	// CacheKey 非空表示多轮对话：后续请求会以相同前缀开头，编解码器据此启用上游提示词缓存
	// （Anthropic 标记缓存断点，OpenAI 发送 prompt_cache_key）。单次请求留空，避免为不会复用的前缀支付缓存写入。
	// 只是不含正文的稳定标识（如对话编号的摘要），不进入计费或日志。
	CacheKey string `json:"-"`
}
type Event struct {
	Type  string            `json:"type"`
	Text  string            `json:"text,omitempty"`
	Call  *Call             `json:"call,omitempty"`
	Usage *meter.TokenUsage `json:"usage,omitempty"`
}
type Result struct {
	PriceSnapshot  *rating.Version           `json:"-"`
	PriceSnapshots map[string]rating.Version `json:"-"`
	Billing        *rating.Settlement        `json:"billing,omitempty"`
	Message        Message                   `json:"message"`
	Usage          meter.TokenUsage          `json:"usage"`
	CostMicros     int64                     `json:"costMicros"`
	Pending        bool                      `json:"pending"`
	// UsageID 是本次调用的使用记录编号（网站模型的钱包扣费编号为 "text_" + UsageID），只用于关联与诊断。
	UsageID string `json:"usageId,omitempty"`
}
type Model interface {
	Name() string
	Capabilities() Capabilities
	Stream(context.Context, Request, func(Event)) (Result, error)
}
type ModelInfo struct {
	PriceDescription *rating.Description `json:"priceDescription,omitempty"`
	Ref              string              `json:"ref"`
	Name             string              `json:"name"`
	Source           string              `json:"source"`
	Capabilities     Capabilities        `json:"capabilities"`
	InputPrice       string              `json:"inputPrice,omitempty"`
	OutputPrice      string              `json:"outputPrice,omitempty"`
}
type ceilingKey struct{}

var ErrCostLimit = errors.New("本次对话剩余额度不足")

func WithCostCeiling(ctx context.Context, micros int64) context.Context {
	return context.WithValue(ctx, ceilingKey{}, micros)
}
func CostCeiling(ctx context.Context) (int64, bool) {
	v, ok := ctx.Value(ceilingKey{}).(int64)
	return v, ok
}

// Trace 标识一次模型调用所属的智能助手对话、助手消息与本轮第几次调用，只写入使用记录供关联与诊断。
type Trace struct {
	ThreadID  string
	MessageID string
	Round     int
}
type traceKey struct{}

func WithTrace(ctx context.Context, t Trace) context.Context {
	return context.WithValue(ctx, traceKey{}, t)
}
func TraceFrom(ctx context.Context) (Trace, bool) {
	t, ok := ctx.Value(traceKey{}).(Trace)
	return t, ok
}

type pricesKey struct{}

func WithPriceSnapshots(ctx context.Context, prices map[string]rating.Version) context.Context {
	return context.WithValue(ctx, pricesKey{}, clonePrices(prices))
}
func PriceSnapshots(ctx context.Context) map[string]rating.Version {
	prices, _ := ctx.Value(pricesKey{}).(map[string]rating.Version)
	return clonePrices(prices)
}

func clonePrices(values map[string]rating.Version) map[string]rating.Version {
	out := make(map[string]rating.Version, len(values))
	for key, value := range values {
		out[key] = rating.CloneVersion(value)
	}
	return out
}
