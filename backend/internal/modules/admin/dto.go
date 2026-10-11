package admin

type RegistrationSettingsDTO struct {
	InviteEnabled bool `json:"inviteEnabled"`
	HasInviteCode bool `json:"hasInviteCode"`
}

type UpdateRegistrationSettingsReq struct {
	InviteEnabled bool   `json:"inviteEnabled"`
	InviteCode    string `json:"inviteCode"`
}

type UserDTO struct {
	InviteCode string `json:"inviteCode"`
	InvitedBy  int64  `json:"invitedBy,omitempty"`
	ID         int64  `json:"id"`
	Phone      string `json:"phone,omitempty"`
	Email      string `json:"email,omitempty"`
	Nickname   string `json:"nickname"`
	Role       string `json:"role"`
	Status     string `json:"status"`
	CreatedAt  string `json:"createdAt"`
	Balance    string `json:"balance"`
}

type UserPageDTO struct {
	List     []UserDTO `json:"list"`
	Total    int       `json:"total"`
	Page     int       `json:"page"`
	PageSize int       `json:"pageSize"`
}

type UserStatsDTO struct {
	Total    int `json:"total"`
	Active   int `json:"active"`
	Disabled int `json:"disabled"`
	Admins   int `json:"admins"`
}

type DashboardStatsDTO struct {
	Users UserStatsDTO `json:"users"`
}

// TrendPointDTO 注册趋势中的一天,按注册通道拆分计数。
type TrendPointDTO struct {
	Date  string `json:"date"` // YYYY-MM-DD
	Email int    `json:"email"`
	Phone int    `json:"phone"`
}

// RegTrendDTO 注册趋势响应:days 为实际生效的天数,list 为连续日期序列。
type RegTrendDTO struct {
	Days int             `json:"days"`
	List []TrendPointDTO `json:"list"`
}

type UpdateUserReq struct {
	Role   string `json:"role"`
	Status string `json:"status"`
}

// UserAssetFile 是管理员查看用户资产时使用的只读文件载体。
// 内容不放入用户内容聚合响应,避免一次性返回大型媒体文件。
type UserAssetFile struct {
	Name      string
	Mime      string
	UpdatedAt string
	Data      []byte
}
