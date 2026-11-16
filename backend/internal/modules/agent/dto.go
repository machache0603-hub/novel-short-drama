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
	CreatedAt time.Time   `json:"createdAt"`
}
type ThreadDTO struct {
	ID         string       `json:"id"`
	Title      string       `json:"title"`
	CanvasID   string       `json:"canvasId"`
	Model      string       `json:"model"`
	Messages   []MessageDTO `json:"messages"`
	Summary    string       `json:"summary,omitempty"`
	CostMicros int64        `json:"costMicros"`
	Pending    bool         `json:"pending"`
	CreatedAt  time.Time    `json:"createdAt"`
	UpdatedAt  time.Time    `json:"updatedAt"`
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
}
type AdminSettingsDTO struct {
	Settings SettingsDTO `json:"settings"`
	Catalog  CatalogDTO  `json:"catalog"`
}
