package admin

import (
	"backend/internal/pkg/hoststats"
	"context"
)

func (s *service) SystemMonitor(ctx context.Context) (hoststats.Snapshot, error) {
	if err := requireAdmin(ctx); err != nil {
		return hoststats.Snapshot{}, err
	}
	return s.monitor.Sample(ctx)
}
