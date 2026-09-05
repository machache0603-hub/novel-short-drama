package admin

import "context"

// UserManager 由 admin 模块定义所需的最小用户管理能力。
type UserManager interface {
	RegistrationSettings(ctx context.Context) (RegistrationSettingsDTO, error)
	UpdateRegistrationSettings(ctx context.Context, req UpdateRegistrationSettingsReq) (RegistrationSettingsDTO, error)
	ListUsers(ctx context.Context, query, role, status string, page, pageSize int) (UserPageDTO, error)
	UpdateUser(ctx context.Context, id int64, role, status string) error
	UserStats(ctx context.Context) (UserStatsDTO, error)
	RegTrend(ctx context.Context, days int) ([]TrendPointDTO, error)
}
