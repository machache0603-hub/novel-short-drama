package wallet

import (
	"backend/internal/pkg/errs"
	"backend/internal/pkg/meter"
	"context"
	"fmt"
	"time"
)

// Refund 将失败任务已扣金额原额退回；未结算任务只释放占用，不按预估金额充值。
// 余额、退款流水和终态在同一事务内写入，重复调用及迟到的计费回执不会重复入账。
func (m *Module) Refund(ctx context.Context, userID int64, id string) (meter.Usage, error) {
	var usage meter.Usage
	err := m.svc.repo.transact(ctx, []int64{userID}, func(data map[int64]account) error {
		a := data[userID]
		c, ok := a.Charges[id]
		if !ok {
			return errs.NotFound(140010, "计费记录不存在")
		}
		if err := refundCharge(&a, &c); err != nil {
			return err
		}
		a.Charges[id] = c
		data[userID] = a
		usage = c.Usage
		return nil
	})
	if err != nil {
		return meter.Usage{}, fmt.Errorf("refund generation %s: %w", id, err)
	}
	return usage, nil
}

func refundCharge(a *account, c *charge) error {
	if c.Refunded {
		return nil
	}
	var amount int64
	if c.Usage.Settled {
		var err error
		amount, err = providerAmount(c.Usage.ActualCost)
		if err != nil {
			return fmt.Errorf("read charged amount for refund: %w", err)
		}
	}
	if amount > 0 {
		a.Balance += amount
		a.Entries = append(a.Entries, entry{
			ID: "refund_" + c.ID, Delta: amount, After: a.Balance,
			Kind: "生成失败退款", Reason: c.Label, Created: time.Now().UTC().Format(time.RFC3339),
		})
		c.Usage.RefundedCost = money(amount)
		c.Usage.Status = "refunded"
	} else {
		c.Usage.Status = "not_billed"
	}
	c.Active = false
	c.Refunded = true
	c.Usage.ActualCost = money(0)
	c.Usage.Settled = true
	return nil
}
