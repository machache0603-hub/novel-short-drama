package admin

import "context"

// BalanceReader 提供管理员用户列表所需的余额快照。
// 余额仍由 wallet 模块负责存储，admin 只依赖这个最小接口。
type BalanceReader interface {
	Balances(context.Context, []int64) (map[int64]string, error)
}

// UserManager 由 admin 模块定义所需的最小用户管理能力。
type UserManager interface {
	RegistrationSettings(ctx context.Context) (RegistrationSettingsDTO, error)
	UpdateRegistrationSettings(ctx context.Context, req UpdateRegistrationSettingsReq) (RegistrationSettingsDTO, error)
	ListUsers(ctx context.Context, query, role, status string, page, pageSize int) (UserPageDTO, error)
	UpdateUser(ctx context.Context, id int64, role, status string) error
	UserStats(ctx context.Context) (UserStatsDTO, error)
	RegTrend(ctx context.Context, days int) ([]TrendPointDTO, error)
}

// ContentReader 提供管理员按用户查看创作数据的只读能力。
// 返回值由组装层组合各业务模块 DTO,admin 模块不依赖具体业务模块。
type ContentReader interface {
	UserContent(ctx context.Context, userID int64) (any, error)
	UserAsset(ctx context.Context, userID int64, assetID string) (UserAssetFile, error)
}
