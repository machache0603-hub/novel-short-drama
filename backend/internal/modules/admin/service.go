package admin

import (
	"context"
	"fmt"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/hoststats"
)

type Service interface {
	MyPermissions(ctx context.Context) (MyPermissionsDTO, error)
	SystemMonitor(context.Context) (hoststats.Snapshot, error)
	RegistrationSettings(ctx context.Context) (RegistrationSettingsDTO, error)
	UpdateRegistrationSettings(ctx context.Context, req UpdateRegistrationSettingsReq) (RegistrationSettingsDTO, error)
	Stats(ctx context.Context) (DashboardStatsDTO, error)
	Trend(ctx context.Context, days int) (RegTrendDTO, error)
	ListUsers(ctx context.Context, query, role, status string, page, pageSize int) (UserPageDTO, error)
	UpdateUser(ctx context.Context, id int64, req UpdateUserReq) error
	UserContent(ctx context.Context, id int64) (any, error)
	UserAsset(ctx context.Context, id int64, assetID string) (UserAssetFile, error)
}

func (s *service) RegistrationSettings(ctx context.Context) (RegistrationSettingsDTO, error) {
	if err := requireAdmin(ctx); err != nil {
		return RegistrationSettingsDTO{}, err
	}
	dto, err := s.users.RegistrationSettings(ctx)
	if err != nil {
		return RegistrationSettingsDTO{}, fmt.Errorf("get registration settings: %w", err)
	}
	return dto, nil
}

func (s *service) UpdateRegistrationSettings(ctx context.Context, req UpdateRegistrationSettingsReq) (RegistrationSettingsDTO, error) {
	if err := requireAdmin(ctx); err != nil {
		return RegistrationSettingsDTO{}, err
	}
	dto, err := s.users.UpdateRegistrationSettings(ctx, req)
	if err != nil {
		return RegistrationSettingsDTO{}, fmt.Errorf("update registration settings: %w", err)
	}
	return dto, nil
}

type service struct {
	monitor  *hoststats.Collector
	users    UserManager
	balances BalanceReader
	content  ContentReader
}

func newService(users UserManager, readers ...BalanceReader) *service {
	var balances BalanceReader
	if len(readers) > 0 {
		balances = readers[0]
	}
	return &service{users: users, balances: balances, monitor: hoststats.New()}
}

func (s *service) SetContentReader(reader ContentReader) {
	s.content = reader
}

func requireAdmin(ctx context.Context) error {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok {
		return ErrUnauthorized
	}
	if u.Role != "admin" {
		return ErrForbidden
	}
	return nil
}

func (s *service) Stats(ctx context.Context) (DashboardStatsDTO, error) {
	if err := requireAdmin(ctx); err != nil {
		return DashboardStatsDTO{}, err
	}
	users, err := s.users.UserStats(ctx)
	if err != nil {
		return DashboardStatsDTO{}, fmt.Errorf("get user stats: %w", err)
	}
	return DashboardStatsDTO{Users: users}, nil
}

// Trend 注册趋势;days 越界时回落默认 14 天(与 user 模块的聚合口径一致)。
func (s *service) Trend(ctx context.Context, days int) (RegTrendDTO, error) {
	if err := requireAdmin(ctx); err != nil {
		return RegTrendDTO{}, err
	}
	if days < 1 || days > 90 {
		days = 14
	}
	list, err := s.users.RegTrend(ctx, days)
	if err != nil {
		return RegTrendDTO{}, fmt.Errorf("get registration trend: %w", err)
	}
	return RegTrendDTO{Days: days, List: list}, nil
}

func (s *service) ListUsers(ctx context.Context, query, role, status string, page, pageSize int) (UserPageDTO, error) {
	if err := requireAdmin(ctx); err != nil {
		return UserPageDTO{}, err
	}
	result, err := s.users.ListUsers(ctx, query, role, status, page, pageSize)
	if err != nil || s.balances == nil || len(result.List) == 0 {
		return result, err
	}
	ids := make([]int64, 0, len(result.List))
	for _, item := range result.List {
		ids = append(ids, item.ID)
	}
	balances, err := s.balances.Balances(ctx, ids)
	if err != nil {
		return UserPageDTO{}, fmt.Errorf("get user balances: %w", err)
	}
	for i := range result.List {
		result.List[i].Balance = balances[result.List[i].ID]
	}
	return result, nil
}

func (s *service) UpdateUser(ctx context.Context, id int64, req UpdateUserReq) error {
	if err := requireAdmin(ctx); err != nil {
		return err
	}
	if id <= 0 {
		return ErrInvalidUser
	}
	return s.users.UpdateUser(ctx, id, req.Role, req.Status)
}

func (s *service) UserContent(ctx context.Context, id int64) (any, error) {
	if err := requireAdmin(ctx); err != nil {
		return nil, err
	}
	if id <= 0 {
		return nil, ErrInvalidUser
	}
	if s.content == nil {
		return nil, ErrContentUnavailable
	}
	return s.content.UserContent(ctx, id)
}

func (s *service) UserAsset(ctx context.Context, id int64, assetID string) (UserAssetFile, error) {
	if err := requireAdmin(ctx); err != nil {
		return UserAssetFile{}, err
	}
	if id <= 0 || assetID == "" {
		return UserAssetFile{}, ErrInvalidUser
	}
	if s.content == nil {
		return UserAssetFile{}, ErrContentUnavailable
	}
	return s.content.UserAsset(ctx, id, assetID)
}
