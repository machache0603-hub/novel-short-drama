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
	return m.beginQuoted(ctx, userID, id, label, quote, false)
}

// BeginText uses the same known-price transaction as BeginQuoted, and persists
// keepOnInterrupt atomically. New text calls may never create unknown holds.
func (m *Module) BeginText(ctx context.Context, userID int64, id, label string, quote meter.Usage) error {
	return m.beginQuoted(ctx, userID, id, label, quote, true)
}

func (m *Module) beginQuoted(ctx context.Context, userID int64, id, label string, quote meter.Usage, keepOnInterrupt bool) error {
	amount, err := providerAmount(quote.EstimatedCost)
	if err != nil || quote.Settled || quote.ActualCost != "" {
		return errAmount
	}
	return m.svc.repo.transact(ctx, []int64{userID}, func(data map[int64]account) error {
		a := data[userID]
		if _, exists := a.Funds[id]; exists {
			return ErrFundsConflict
		}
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
			KeepOnInterrupt: keepOnInterrupt, Active: true, ID: id, Label: label, Usage: usage,
			CreatedAt: time.Now().UTC().Format(time.RFC3339),
		}
		data[userID] = a
		return nil
	})
}

// EnsureQuoted 供持久化账号池队列恢复使用，同一任务和原始报价只预占一次。
// 不改变普通 BeginQuoted 对重复请求的行为，也不能重新打开已退款的任务。
func (m *Module) EnsureQuoted(ctx context.Context, userID int64, id, label string, quote meter.Usage) (meter.Usage, error) {
	amount, err := providerAmount(quote.EstimatedCost)
	if err != nil || quote.Settled || quote.ActualCost != "" {
		return meter.Usage{}, errAmount
	}
	var receipt meter.Usage
	err = m.svc.repo.transact(ctx, []int64{userID}, func(data map[int64]account) error {
		a := data[userID]
		if _, exists := a.Funds[id]; exists {
			return ErrFundsConflict
		}
		if c, exists := a.Charges[id]; exists {
			n, e := providerAmount(c.Usage.EstimatedCost)
			if e != nil || n != amount || c.Label != label || c.Refunded || !c.Active || c.Usage.Settled || c.Usage.PricingMode != quote.PricingMode || c.Usage.UnitPrice != quote.UnitPrice {
				return errConflict
			}
			receipt = c.Usage
			return nil
		}
		if available(a) < amount {
			return errInsufficient
		}
		if a.Charges == nil {
			a.Charges = map[string]charge{}
		}
		receipt = meter.Usage{Status: "pending", EstimatedCost: money(amount)}
		receipt.CopyPricing(quote)
		a.Charges[id] = charge{Active: true, ID: id, Label: label, Usage: receipt, CreatedAt: time.Now().UTC().Format(time.RFC3339)}
		data[userID] = a
		return nil
	})
	return receipt, err
}
