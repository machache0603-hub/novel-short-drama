package app

import (
	"context"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/meter"
)

// Supply accepted request coordinates before the route applies its retail
// tariff. Native task APIs may report money/tokens without repeating duration.
func videoPricingContext(ctx context.Context, generator videoGenerator, params videoParams) (context.Context, func() error) {
	params = videoPricingParams(generator, params)
	var last meter.Usage
	succeeded := false
	observed := meter.WithObserver(ctx, func(usage meter.Usage) error {
		usage = billingUsage(ctx, usage)
		if usage.DurationSec == 0 {
			usage.DurationSec = params.DurationSec
		}
		if params.DurationSec > 0 {
			value := int64(params.DurationSec) * 1000
			usage.DurationMS = &value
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
		last.Status = "succeeded"
		return meter.Observe(observed, last)
	}
}

func videoPricingParams(generator videoGenerator, params videoParams) videoParams {
	if modes, ok := generator.(interface {
		Modes() ([]contract.VideoModeDTO, string)
	}); ok {
		list, fallback := modes.Modes()
		modeID := params.Mode
		if modeID == "" {
			modeID = fallback
		}
		if params.Mode == "" {
			params.Mode = modeID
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
	return params
}
