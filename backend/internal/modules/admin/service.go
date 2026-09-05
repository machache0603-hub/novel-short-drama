package admin

import (
	"context"
	"fmt"

	"backend/internal/pkg/ctxutil"
)

type Service interface {
	RegistrationSettings(ctx context.Context) (RegistrationSettingsDTO, error)
	UpdateRegistrationSettings(ctx context.Context, req UpdateRegistrationSettingsReq) (RegistrationSettingsDTO, error)
	Stats(ctx context.Context) (DashboardStatsDTO, error)
	Trend(ctx context.Context, days int) (RegTrendDTO, error)
	ListUsers(ctx context.Context, query, role, status string, page, pageSize int) (UserPageDTO, error)
	UpdateUser(ctx context.Context, id int64, req UpdateUserReq) error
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
	users UserManager
}

func newService(users UserManager) *service {
	return &service{users: users}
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
	return s.users.ListUsers(ctx, query, role, status, page, pageSize)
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
