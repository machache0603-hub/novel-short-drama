package user

// UserDTO 对外的用户信息;手机号打码后下发。
type UserDTO struct {
	InviteCode string `json:"inviteCode"`
	ID         int64  `json:"id"`
	Phone      string `json:"phone,omitempty"`
	Email      string `json:"email,omitempty"`
	Nickname   string `json:"nickname"`
	Role       string `json:"role"`
	CreatedAt  string `json:"createdAt"`
}

// SendCodeReq 发送验证码:target 为手机号或邮箱,scene 为使用场景。
type SendCodeReq struct {
	ClientIP      string `json:"-"`
	CaptchaID     string `json:"captchaId,omitempty"`
	CaptchaAnswer string `json:"captchaAnswer,omitempty"`
	Target        string `json:"target"`
	Scene         string `json:"scene"` // register | login | reset
}

// SendCodeResp 发送结果;未接入短信/邮件服务商时返回 devCode 供联调。
type SendCodeResp struct {
	Message string `json:"message,omitempty"`
	DevCode string `json:"devCode,omitempty"`
}

type CodeChallengeDTO struct {
	ID    string `json:"id"`
	Image string `json:"image"`
}

// RegisterReq 注册:账号类型由 account 格式自动判别。
type RegisterReq struct {
	InviteCode string `json:"inviteCode,omitempty"`
	Account    string `json:"account"`
	Code       string `json:"code"`
	Password   string `json:"password"`
}

// InviteRegisterReq 邀请码注册仅支持手机号，无需短信验证码。
type InviteRegisterReq struct {
	Phone      string `json:"phone"`
	Password   string `json:"password"`
	InviteCode string `json:"inviteCode"`
}

// RegistrationOptionsDTO 公开的注册入口配置，不包含邀请码或其哈希。
type RegistrationOptionsDTO struct {
	InviteEnabled bool `json:"inviteEnabled"`
}

type RegistrationSettingsDTO struct {
	InviteEnabled bool `json:"inviteEnabled"`
	HasInviteCode bool `json:"hasInviteCode"`
}

// UpdateRegistrationSettingsReq 邀请码留空表示保留原值。
type UpdateRegistrationSettingsReq struct {
	InviteEnabled bool   `json:"inviteEnabled"`
	InviteCode    string `json:"inviteCode"`
}

// LoginReq 登录:password 模式校验密码,code 模式校验验证码(未注册自动建号)。
type LoginReq struct {
	CaptchaID     string `json:"captchaId,omitempty"`
	CaptchaAnswer string `json:"captchaAnswer,omitempty"`
	Mode          string `json:"mode"` // password | code
	Account       string `json:"account"`
	Password      string `json:"password,omitempty"`
	Code          string `json:"code,omitempty"`
	Remember      bool   `json:"remember"` // 记住我:会话 30 天,否则 24 小时
}

// ResetReq 重置密码:验证码即身份凭证,成功后该用户旧会话全部失效。
type ResetReq struct {
	Account  string `json:"account"`
	Code     string `json:"code"`
	Password string `json:"password"`
}

// AuthResp 注册 / 登录结果；Token 仅供 handler 写入 HttpOnly Cookie，不序列化到浏览器。
type AuthResp struct {
	Token string  `json:"-"`
	User  UserDTO `json:"user"`
}

// AdminUserDTO 管理后台用户列表项；账号敏感字段仍按用户端相同规则脱敏。
type AdminUserDTO struct {
	InviteCode string `json:"inviteCode"`
	InvitedBy  int64  `json:"invitedBy,omitempty"`
	ID         int64  `json:"id"`
	Phone      string `json:"phone,omitempty"`
	Email      string `json:"email,omitempty"`
	Nickname   string `json:"nickname"`
	Role       string `json:"role"`
	Status     string `json:"status"`
	CreatedAt  string `json:"createdAt"`
}

type AdminUserPageDTO struct {
	List     []AdminUserDTO `json:"list"`
	Total    int            `json:"total"`
	Page     int            `json:"page"`
	PageSize int            `json:"pageSize"`
}

type UserStatsDTO struct {
	Total    int `json:"total"`
	Active   int `json:"active"`
	Disabled int `json:"disabled"`
	Admins   int `json:"admins"`
}

// AdminTrendPointDTO 注册趋势中的一天,按注册通道拆分计数。
type AdminTrendPointDTO struct {
	Date  string `json:"date"` // YYYY-MM-DD(服务器本地时区)
	Email int    `json:"email"`
	Phone int    `json:"phone"`
}
