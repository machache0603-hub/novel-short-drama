package agent

import (
	"backend/internal/pkg/chat"
	"encoding/json"
	"time"
)

type MessageDTO struct {
	ID        string      `json:"id"`
	Role      string      `json:"role"`
	Content   string      `json:"content"`
	Calls     []chat.Call `json:"calls,omitempty"`
	CallID    string      `json:"callId,omitempty"`
	Status    string      `json:"status,omitempty"`
	Code      int         `json:"code,omitempty"`
	CreatedAt time.Time   `json:"createdAt"`
	// State 是上游协议的续轮状态（思考签名、Responses 输出项、reasoning_content），只在服务器保存，
	// 对外返回对话时一律清除；旧后端读到会忽略。
	State json.RawMessage `json:"state,omitempty"`
}
type ThreadDTO struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	TitleSet bool   `json:"titleSet,omitempty"` // 用户手动改过名，首条消息不再覆盖标题。
	CanvasID string `json:"canvasId"`
	// 画布名称只用于对话列表显示；旧后端读到会忽略，改写时丢弃也只影响显示。
	CanvasName string       `json:"canvasName,omitempty"`
	Model      string       `json:"model"`
	Messages   []MessageDTO `json:"messages"`
	Summary    string       `json:"summary,omitempty"`
	CostMicros int64        `json:"costMicros"`
	Pending    bool         `json:"pending"`
	// 网站模型费用拆分：已按真实用量结算的金额，与仍按预留报价计入、待核对的金额（CostMicros 为两者之和）。
	SettledMicros int64     `json:"settledMicros,omitempty"`
	PendingMicros int64     `json:"pendingMicros,omitempty"`
	CreatedAt     time.Time `json:"createdAt"`
	UpdatedAt     time.Time `json:"updatedAt"`
	// 以下两项只出现在响应里，不保存：搜索命中的正文片段、新建时自动清理的旧对话数。
	Match   string `json:"match,omitempty"`
	Trimmed int    `json:"trimmed,omitempty"`
}
type CreateReq struct {
	CanvasID string `json:"canvasId"`
	Title    string `json:"title"`
}
type SendReq struct {
	Content  string          `json:"content"`
	Model    string          `json:"model"`
	Page     string          `json:"page"`
	Mode     string          `json:"mode"`
	CanvasID string          `json:"canvasId"`
	ReadOnly bool            `json:"readOnly"`
	Context  json.RawMessage `json:"context"`
	Docs     json.RawMessage `json:"docs,omitempty"`
}
type RenameReq struct {
	Title string `json:"title"`
}
type UndoneReq struct {
	CallID string `json:"callId"`
}
type ToolResultReq struct {
	RunID  string          `json:"runId"`
	CallID string          `json:"callId"`
	Result json.RawMessage `json:"result"`
}
type EventDTO struct {
	Type   string     `json:"type"`
	RunID  string     `json:"runId,omitempty"`
	Text   string     `json:"text,omitempty"`
	Call   *chat.Call `json:"call,omitempty"`
	Thread *ThreadDTO `json:"thread,omitempty"`
	Risk   string     `json:"risk,omitempty"`
	Code   int        `json:"code,omitempty"`
}
type SettingsDTO struct {
	Revision        int64    `json:"revision"`
	EnabledSkills   []string `json:"enabledSkills"`
	Models          []string `json:"models"`
	DefaultModel    string   `json:"defaultModel"`
	CostLimitMicros int64    `json:"costLimitMicros"`
}
type SkillDTO struct {
	ID               string   `json:"id"`
	Title            string   `json:"title"`
	SystemPrompt     string   `json:"-"`
	Tools            []string `json:"tools"`
	Modes            []string `json:"modes"`
	Pages            []string `json:"pages"`
	EnabledByDefault bool     `json:"enabledByDefault"`
}
type ToolDTO struct {
	chat.Tool
	Side    string   `json:"side"`
	Risk    string   `json:"risk"`
	Confirm string   `json:"confirm"`
	Scopes  []string `json:"scopes"`
}
type CatalogDTO struct {
	Available       string           `json:"available,omitempty"`
	Skills          []SkillDTO       `json:"skills"`
	Models          []chat.ModelInfo `json:"models"`
	Tools           []ToolDTO        `json:"tools"`
	DefaultModel    string           `json:"defaultModel"`
	CostLimitMicros int64            `json:"costLimitMicros"`
	ThreadLimit     int              `json:"threadLimit,omitempty"`
}
type AdminSettingsDTO struct {
	Settings SettingsDTO `json:"settings"`
	Catalog  CatalogDTO  `json:"catalog"`
}
