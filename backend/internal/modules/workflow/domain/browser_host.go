package domain

import (
	"backend/internal/pkg/browserhost"
	"encoding/json"
)

// 公开登录摘要，不包含 Cookie 值、个人信息或服务器路径。
type HostedSession = browserhost.Session
type HostedCookieImport struct {
	ID        string          `json:"id,omitempty"`
	Name      string          `json:"name"`
	RequestID string          `json:"requestId"`
	Revision  uint64          `json:"revision"`
	Cookies   json.RawMessage `json:"cookies"`
}
type HostedCookieImports struct {
	Accounts []HostedCookieImport `json:"accounts"`
}
type HostedCookieResult struct {
	Index   int           `json:"index"`
	ID      string        `json:"id,omitempty"`
	Name    string        `json:"name"`
	Error   string        `json:"error,omitempty"`
	Session HostedSession `json:"session"`
}

type HostedAccountRequest struct {
	Name      string `json:"name"`
	RequestID string `json:"requestId"`
}
type HostedAccountResult struct {
	ID string `json:"id"`
}

type HostedControl struct {
	SessionID string `json:"sessionId,omitempty"`
}
