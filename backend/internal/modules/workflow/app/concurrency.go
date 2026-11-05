package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/errs"
	"context"
	"fmt"
)

type ConcurrencySettingsDTO = domain.ConcurrencySettingsDTO

type concurrencyRepository interface {
	Load(context.Context) (*ConcurrencySettingsDTO, error)
	Save(context.Context, ConcurrencySettingsDTO) (ConcurrencySettingsDTO, error)
}

func concurrencyAdmin(ctx context.Context) error {
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	if u.Role != "admin" {
		return errs.Forbidden(10003, "仅管理员可配置任务并发")
	}
	return nil
}

func (s *service) loadConcurrency(ctx context.Context) (ConcurrencySettingsDTO, error) {
	value, err := s.concurrencyStore.Load(ctx)
	if err != nil {
		return ConcurrencySettingsDTO{}, fmt.Errorf("load workflow concurrency: %w", err)
	}
	if value == nil {
		value = &s.concurrencyDefaults
	}
	if err := value.Validate(); err != nil {
		return ConcurrencySettingsDTO{}, err
	}
	if err := s.slots.SetLimits(RunLimitsDTO{PerUser: value.PerUser, PerProvider: value.PerProvider}); err != nil {
		return ConcurrencySettingsDTO{}, err
	}
	return *value, nil
}

func (s *service) ConcurrencySettings(ctx context.Context) (ConcurrencySettingsDTO, error) {
	if err := concurrencyAdmin(ctx); err != nil {
		return ConcurrencySettingsDTO{}, err
	}
	s.concurrencyMu.Lock()
	defer s.concurrencyMu.Unlock()
	return s.loadConcurrency(ctx)
}

func (s *service) UpdateConcurrencySettings(ctx context.Context, req ConcurrencySettingsDTO) (ConcurrencySettingsDTO, error) {
	if err := concurrencyAdmin(ctx); err != nil {
		return ConcurrencySettingsDTO{}, err
	}
	if err := req.Validate(); err != nil {
		return ConcurrencySettingsDTO{}, err
	}
	s.concurrencyMu.Lock()
	defer s.concurrencyMu.Unlock()
	saved, err := s.concurrencyStore.Save(ctx, req)
	if err != nil {
		return ConcurrencySettingsDTO{}, fmt.Errorf("save workflow concurrency: %w", err)
	}
	// 先落盘再更新现有闸门，保留运行计数与等待者，避免切换闸门造成并发突破。
	if err = s.slots.SetLimits(RunLimitsDTO{PerUser: saved.PerUser, PerProvider: saved.PerProvider}); err != nil {
		return ConcurrencySettingsDTO{}, err
	}
	return saved, nil
}
