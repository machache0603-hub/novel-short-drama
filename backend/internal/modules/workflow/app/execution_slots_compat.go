package app

import (
	"context"

	"backend/internal/modules/workflow/execution"
)

type RunLimitsDTO = execution.Limits

type executionSlots struct {
	*execution.Slots
}

func newExecutionSlots(limits RunLimitsDTO) *executionSlots {
	return &executionSlots{Slots: execution.NewSlots(limits)}
}

func (s *executionSlots) acquire(ctx context.Context, user int64, provider string) (func(), error) {
	return s.Acquire(ctx, user, provider)
}

func (s *executionSlots) acquireProvider(ctx context.Context, provider string) (func(), error) {
	return s.AcquireProvider(ctx, provider)
}
