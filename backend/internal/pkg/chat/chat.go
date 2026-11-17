// Package chat 定义跨模块的对话传输契约，不依赖业务模块。
package chat

import (
	"backend/internal/pkg/meter"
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
}
type Event struct {
	Type  string            `json:"type"`
	Text  string            `json:"text,omitempty"`
	Call  *Call             `json:"call,omitempty"`
	Usage *meter.TokenUsage `json:"usage,omitempty"`
}
type Result struct {
	Message    Message          `json:"message"`
	Usage      meter.TokenUsage `json:"usage"`
	CostMicros int64            `json:"costMicros"`
	Pending    bool             `json:"pending"`
}
type Model interface {
	Name() string
	Capabilities() Capabilities
	Stream(context.Context, Request, func(Event)) (Result, error)
}
type ModelInfo struct {
	Ref          string       `json:"ref"`
	Name         string       `json:"name"`
	Source       string       `json:"source"`
	Capabilities Capabilities `json:"capabilities"`
	InputPrice   string       `json:"inputPrice,omitempty"`
	OutputPrice  string       `json:"outputPrice,omitempty"`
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
