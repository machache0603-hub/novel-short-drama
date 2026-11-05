package app

import (
	"context"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/meter"
)

// Supply accepted request coordinates before the route applies its retail
// tariff. Native task APIs may report money/tokens without repeating duration.
func videoPricingContext(ctx context.Context, generator videoGenerator, params videoParams) (context.Context, func() error) {
	if modes, ok := generator.(interface {
		Modes() ([]contract.VideoModeDTO, string)
	}); ok {
		list, fallback := modes.Modes()
		modeID := params.Mode
		if modeID == "" {
			modeID = fallback
		}
		for _, mode := range list {
			if mode.ID != modeID {
				continue
			}
			if params.DurationSec == 0 {
				params.DurationSec = mode.DurationDefault
			}
			if params.Resolution == "" && len(mode.Resolutions) == 1 {
				params.Resolution = mode.Resolutions[0]
			}
		}
	}
	var last meter.Usage
	succeeded := false
	observed := meter.WithObserver(ctx, func(usage meter.Usage) error {
		if usage.DurationSec == 0 {
			usage.DurationSec = params.DurationSec
		}
		if usage.Resolution == "" {
			usage.Resolution = params.Resolution
		}
		last = usage
		succeeded = succeeded || usage.Status == "succeeded" || usage.Status == "succeeded_storage_failed"
		return meter.Observe(ctx, usage)
	})
	return observed, func() error {
		if succeeded {
			return nil
		}
		// Legacy generators have no billing receipt. Only a successful return
		// can finalize their configured tariff; no token counts are invented.
		last.Status = "succeeded"
		return meter.Observe(observed, last)
	}
}
