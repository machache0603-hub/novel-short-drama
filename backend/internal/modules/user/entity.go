package user

import "time"

type registrationSettingsEntity struct {
	InviteEnabled bool   `json:"inviteEnabled"`
	InviteHash    string `json:"inviteHash"`
}

// userEntity 用户数据库实体,不导出到模块外。
// json 标签仅供文件回落仓库(repository_fs)序列化使用。
type userEntity struct {
	InvitedBy    int64     `json:"invitedBy,omitempty"`
	ID           int64     `json:"id"`
	Phone        string    `json:"phone"` // 空串表示未绑定
	Email        string    `json:"email"` // 空串表示未绑定
	Nickname     string    `json:"nickname"`
	PasswordHash string    `json:"passwordHash"` // 空串表示尚未设置密码(验证码登录自动建号)
	Role         string    `json:"role"`         // "user" | "admin"
	Status       string    `json:"status"`       // "active" | "disabled"
	CreatedAt    time.Time `json:"createdAt"`
}

// sessionEntity 会话实体:只存令牌哈希,原始令牌不落库。
type sessionEntity struct {
	TokenHash string    `json:"tokenHash"`
	UserID    int64     `json:"userId"`
	ExpiresAt time.Time `json:"expiresAt"`
}

// registrationEntity 注册记录,仅供注册趋势聚合,只含创建时间与账号通道。
type registrationEntity struct {
	CreatedAt time.Time
	Kind      string // "phone" | "email"
}
