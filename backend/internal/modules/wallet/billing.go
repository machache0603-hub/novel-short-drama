package wallet

import (
	"backend/internal/pkg/errs"
	"backend/internal/pkg/meter"
	"context"
	"fmt"
	"math/big"
	"regexp"
	"time"
)

type charge struct {
	KeepOnInterrupt bool        `json:"keepOnInterrupt,omitempty"`
	Active          bool        `json:"active,omitempty"`
	Refunded        bool        `json:"refunded,omitempty"`
	ID              string      `json:"id"`
	Label           string      `json:"label"`
	Usage           meter.Usage `json:"usage"`
	CreatedAt       string      `json:"createdAt"`
}
type ChargeDTO struct {
	ID        string      `json:"id"`
	Label     string      `json:"label"`
	Usage     meter.Usage `json:"usage"`
	CreatedAt string      `json:"createdAt"`
}

var providerDecimal = regexp.MustCompile(`^[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]{1,3})?$`)

// Provider amounts are parsed as decimals, rounded upwards only below one micro-yuan.
func providerAmount(raw string) (int64, error) {
	if len(raw) > 40 || !providerDecimal.MatchString(raw) {
		return 0, errAmount
	}
	v, ok := new(big.Rat).SetString(raw)
	if !ok || v.Sign() < 0 {
		return 0, errAmount
	}
	v.Mul(v, big.NewRat(1000000, 1))
	q, r := new(big.Int), new(big.Int)
	q.QuoRem(v.Num(), v.Denom(), r)
	if r.Sign() > 0 {
		q.Add(q, big.NewInt(1))
	}
	if !q.IsInt64() || q.Int64() > 1000000000000 {
		return 0, errAmount
	}
	return q.Int64(), nil
}
func (m *Module) Begin(ctx context.Context, userID int64, id, label string) error {
	return m.begin(ctx, userID, id, label, false)
}

func (m *Module) begin(ctx context.Context, userID int64, id, label string, keepOnInterrupt bool) error {
	return m.svc.repo.transact(ctx, []int64{userID}, func(data map[int64]account) error {
		a := data[userID]
		if _, exists := a.Funds[id]; exists {
			return ErrFundsConflict
		}
		if _, ok := a.Charges[id]; ok {
			return errConflict
		}
		if available(a) <= 0 {
			return errInsufficient
		}
		if unpricedReviews(a) > 0 {
			return errReviewRequired
		}
		if a.Charges == nil {
			a.Charges = map[string]charge{}
		}
		a.Charges[id] = charge{KeepOnInterrupt: keepOnInterrupt, Active: true, ID: id, Label: label, CreatedAt: time.Now().UTC().Format(time.RFC3339), Usage: meter.Usage{Status: "pending"}}
		data[userID] = a
		return nil
	})
}
func (m *Module) Observe(ctx context.Context, userID int64, id string, u meter.Usage) error {
	return m.svc.repo.transact(ctx, []int64{userID}, func(data map[int64]account) error {
		a := data[userID]
		c, ok := a.Charges[id]
		if !ok {
			return errs.NotFound(140010, "计费记录不存在")
		}
		if c.Usage.Settled {
			return nil
		}
		c.Usage.CopyPricing(u)
		if u.CostSource != "" {
			c.Usage.CostSource = u.CostSource
		}
		if u.TaskID != "" {
			c.Usage.TaskID = u.TaskID
		}
		if u.Status != "" {
			c.Usage.Status = u.Status
		}
		if u.Tokens != nil && *u.Tokens >= 0 {
			c.Usage.Tokens = u.Tokens
		}
		if u.EstimatedCost != "" {
			if n, e := providerAmount(u.EstimatedCost); e == nil {
				c.Usage.EstimatedCost = money(n)
			}
		}
		if u.Settled {
			amount, e := providerAmount(u.ActualCost)
			if e != nil {
				return fmt.Errorf("服务商结算金额无效，需管理员核对: %w", e)
			}
			// Actual fees become known after remote execution. Preserve the full debt rather than silently clipping it.
			if a.Balance-amount < -9000000000000000 {
				return errAmount
			}
			a.Balance -= amount
			a.Entries = append(a.Entries, entry{ID: "charge_" + id, Delta: -amount, After: a.Balance, Kind: "生成消费", Reason: c.Label, Created: time.Now().UTC().Format(time.RFC3339)})
			c.Usage.ActualCost = money(amount)
			c.Usage.Settled = true
		}
		a.Charges[id] = c
		data[userID] = a
		return nil
	})
}
func (m *Module) Finish(ctx context.Context, userID int64, id string) error {
	return m.svc.repo.transact(ctx, []int64{userID}, func(data map[int64]account) error {
		a := data[userID]
		c, ok := a.Charges[id]
		if !ok {
			return errs.NotFound(140010, "计费记录不存在")
		}
		c.Active = false
		if !c.Usage.Settled {
			c.Usage.Status = "待核对"
		}
		a.Charges[id] = c
		data[userID] = a
		return nil
	})
}

// A finished, unpriced charge remains payable but no longer acts like an active
// submission. Only quoted work may be admitted until its bill is reconciled.
func unpricedReview(c charge) bool {
	return !c.Active && !c.Usage.Settled && c.Usage.Status == "待核对" && c.Usage.EstimatedCost == ""
}

func unpricedReviews(a account) int {
	count := 0
	for _, c := range a.Charges {
		if unpricedReview(c) {
			count++
		}
	}
	return count
}

// Active unknown quotes occupy all spendable funds; all known estimates reserve
// their amount, including paused work. Review never forgives or settles a debt.
func available(a account) int64 {
	free := a.Balance
	if free <= 0 {
		return free
	}
	for _, hold := range a.Funds {
		if hold.ReservedMicros < 0 || hold.ReservedMicros > free {
			return 0
		}
		free -= hold.ReservedMicros
	}
	for _, c := range a.Charges {
		if c.Usage.Settled || unpricedReview(c) {
			continue
		}
		if c.Usage.EstimatedCost == "" {
			return 0
		}
		amount, e := providerAmount(c.Usage.EstimatedCost)
		if e != nil {
			return 0
		}
		if amount >= free {
			return 0
		}
		free -= amount
	}
	return free
}
