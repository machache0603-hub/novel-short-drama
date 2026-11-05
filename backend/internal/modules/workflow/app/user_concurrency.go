package app

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"fmt"
)

type userConcurrencyRepository interface {
	Load(context.Context) (map[int64]domain.UserConcurrencyOverride, error)
	Save(context.Context, int64, domain.UserConcurrencyOverride) (domain.UserConcurrencyOverride, error)
}

func (m *Module) SetUserValidator(validate func(context.Context, int64) error) {
	m.svc.requireExistingUser = validate
}

func (s *service) loadUserConcurrency(ctx context.Context) error {
	values, err := s.userConcurrencyStore.Load(ctx)
	if err != nil {
		return fmt.Errorf("load user concurrency: %w", err)
	}
	// Also clear overrides that were removed from storage by another administrator.
	for id := range s.userConcurrency {
		if _, exists := values[id]; !exists {
			if err := s.slots.SetUserLimit(id, 0); err != nil {
				return err
			}
		}
	}
	for id, value := range values {
		if err := s.slots.SetUserLimit(id, value.Limit); err != nil {
			return err
		}
	}
	s.userConcurrency = values
	return nil
}

func (s *service) userConcurrencyDTO(id int64) domain.UserConcurrencyDTO {
	defaults, _ := s.slots.Snapshot()
	effective, _ := s.slots.UserSnapshot(id)
	return domain.UserConcurrencyDTO{UserID: id, UserConcurrencyOverride: s.userConcurrency[id], DefaultLimit: defaults.PerUser, EffectiveLimit: effective.PerUser}
}

func (s *service) UserConcurrencySettings(ctx context.Context, ids []int64) ([]domain.UserConcurrencyDTO, error) {
	if err := concurrencyAdmin(ctx); err != nil {
		return nil, err
	}
	if len(ids) == 0 || len(ids) > 100 {
		return nil, domain.ErrInvalidConcurrency
	}
	for _, id := range ids {
		if id <= 0 {
			return nil, domain.ErrInvalidConcurrency
		}
	}
	s.concurrencyMu.Lock()
	defer s.concurrencyMu.Unlock()
	if _, err := s.loadConcurrency(ctx); err != nil {
		return nil, err
	}
	if err := s.loadUserConcurrency(ctx); err != nil {
		return nil, err
	}
	result := make([]domain.UserConcurrencyDTO, 0, len(ids))
	for _, id := range ids {
		result = append(result, s.userConcurrencyDTO(id))
	}
	return result, nil
}

func (s *service) UpdateUserConcurrency(ctx context.Context, id int64, req domain.UserConcurrencyOverride) (domain.UserConcurrencyDTO, error) {
	if err := concurrencyAdmin(ctx); err != nil {
		return domain.UserConcurrencyDTO{}, err
	}
	if id <= 0 || req.Validate() != nil {
		return domain.UserConcurrencyDTO{}, domain.ErrInvalidConcurrency
	}
	if s.requireExistingUser == nil {
		return domain.UserConcurrencyDTO{}, fmt.Errorf("user validator unavailable")
	}
	if err := s.requireExistingUser(ctx, id); err != nil {
		return domain.UserConcurrencyDTO{}, err
	}
	s.concurrencyMu.Lock()
	defer s.concurrencyMu.Unlock()
	saved, err := s.userConcurrencyStore.Save(ctx, id, req)
	if err != nil {
		return domain.UserConcurrencyDTO{}, fmt.Errorf("save user %d concurrency: %w", id, err)
	}
	if err := s.slots.SetUserLimit(id, saved.Limit); err != nil {
		return domain.UserConcurrencyDTO{}, err
	}
	if s.userConcurrency == nil {
		s.userConcurrency = map[int64]domain.UserConcurrencyOverride{}
	}
	s.userConcurrency[id] = saved
	return s.userConcurrencyDTO(id), nil
}
