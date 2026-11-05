package wallet

import (
	"context"
	"time"

	"backend/internal/pkg/meter"
)

// BeginQuoted atomically opens a generation charge and reserves its known local
// price. There is no intermediate unknown hold that would occupy the user's
// entire balance and reject other affordable concurrent requests.
func (m *Module) BeginQuoted(ctx context.Context, userID int64, id, label string, quote meter.Usage) error {
	amount, err := providerAmount(quote.EstimatedCost)
	if err != nil || quote.Settled || quote.ActualCost != "" {
		return errAmount
	}
	return m.svc.repo.transact(ctx, []int64{userID}, func(data map[int64]account) error {
		a := data[userID]
		if _, exists := a.Charges[id]; exists {
			return errConflict
		}
		if available(a) < amount {
			return errInsufficient
		}
		if a.Charges == nil {
			a.Charges = map[string]charge{}
		}
		usage := meter.Usage{Status: "pending", EstimatedCost: money(amount)}
		usage.CopyPricing(quote)
		if quote.Status != "" {
			usage.Status = quote.Status
		}
		a.Charges[id] = charge{
			Active: true, ID: id, Label: label, Usage: usage,
			CreatedAt: time.Now().UTC().Format(time.RFC3339),
		}
		data[userID] = a
		return nil
	})
}
