package wallet

import (
	"backend/internal/pkg/errs"
	"backend/internal/pkg/meter"
	"context"
	"maps"
)

// Reserve checks a known local quote before any paid external API submission.
// Updating a reservation never debits the balance or creates a ledger entry.
func (m *Module) Reserve(ctx context.Context, userID int64, id string, quote meter.Usage) error {
	amount, err := providerAmount(quote.EstimatedCost)
	if err != nil || quote.Settled || quote.ActualCost != "" {
		return errAmount
	}
	return m.svc.repo.transact(ctx, []int64{userID}, func(data map[int64]account) error {
		a := data[userID]
		c, ok := a.Charges[id]
		if !ok {
			return errs.NotFound(140010, "计费记录不存在")
		}
		if !c.Active || c.Refunded || c.Usage.Settled {
			return errConflict
		}
		other := a
		other.Charges = maps.Clone(a.Charges)
		delete(other.Charges, id)
		if available(other) < amount {
			return errInsufficient
		}
		c.Usage.CopyPricing(quote)
		c.Usage.EstimatedCost = money(amount)
		if quote.Status != "" {
			c.Usage.Status = quote.Status
		}
		a.Charges[id] = c
		data[userID] = a
		return nil
	})
}
