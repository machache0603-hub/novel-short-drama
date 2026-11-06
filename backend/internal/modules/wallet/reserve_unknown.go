package wallet

import (
	"backend/internal/pkg/errs"
	"backend/internal/pkg/meter"
	"context"
	"maps"
)

// ReserveUnknown protects a route change from a known fee to an unknown fee.
// It replaces only the pending estimate, never settles or rewrites a charge.
func (m *Module) ReserveUnknown(ctx context.Context, userID int64, id string, quote meter.Usage) error {
	if quote.EstimatedCost != "" || quote.Settled || quote.ActualCost != "" || quote.RefundedCost != "" || quote.TaskID != "" {
		return errAmount
	}
	return m.svc.repo.transact(ctx, []int64{userID}, func(data map[int64]account) error {
		a := data[userID]
		c, ok := a.Charges[id]
		if !ok {
			return errs.NotFound(140010, "计费记录不存在")
		}
		if !c.Active || c.Refunded || c.Usage.Settled || c.Usage.ActualCost != "" || c.Usage.TaskID != "" {
			return errConflict
		}
		other := a
		other.Charges = maps.Clone(a.Charges)
		delete(other.Charges, id)
		if available(other) <= 0 {
			return errInsufficient
		}
		if unpricedReviews(other) > 0 {
			return errReviewRequired
		}
		c.Usage.EstimatedCost = ""
		c.Usage.PricingMode, c.Usage.UnitPrice, c.Usage.InputPrice, c.Usage.OutputPrice, c.Usage.CostSource = "", "", "", "", ""
		c.Usage.CopyPricing(quote)
		a.Charges[id] = c
		data[userID] = a
		return nil
	})
}
