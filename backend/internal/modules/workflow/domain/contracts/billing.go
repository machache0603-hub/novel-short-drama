package contracts

import (
	"backend/internal/pkg/meter"
	"context"
)

// Billing is supplied at composition time; workflow does not depend on wallet storage.
type Billing interface {
	Begin(context.Context, int64, string, string) error
	Observe(context.Context, int64, string, meter.Usage) error
	Finish(context.Context, int64, string) error
	Refund(context.Context, int64, string) (meter.Usage, error)
}
