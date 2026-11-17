package wallet

import (
	"backend/internal/pkg/meter"
	"context"
	"fmt"
)

// ChargeState 是一笔扣费的当前状态（只读）。钱包是唯一账本；对话等处保存的金额只是引用与显示。
//   - settled：已按实际金额结算（ActualCost）；
//   - pending：仍预留待核对（EstimatedCost 为预留报价）；
//   - refunded：已扣金额已原额退回（RefundedCost）；not_billed：未扣费即结束。
type ChargeState struct {
	ID        string
	Status    string
	Active    bool
	Usage     meter.Usage
	CreatedAt string
}

// ChargeStates 只读查询本人指定编号的扣费；不存在的编号不返回。只读取账户，不写入，也不改变任何预留、结算或退款。
func (m *Module) ChargeStates(ctx context.Context, userID int64, ids []string) (map[string]ChargeState, error) {
	a, err := m.svc.repo.read(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("read charges: %w", err)
	}
	out := map[string]ChargeState{}
	for _, id := range ids {
		c, ok := a.Charges[id]
		if !ok {
			continue
		}
		state := ChargeState{ID: c.ID, Active: c.Active, Usage: c.Usage, CreatedAt: c.CreatedAt}
		switch {
		case c.Refunded && c.Usage.RefundedCost != "":
			state.Status = "refunded"
		case c.Refunded:
			state.Status = "not_billed"
		case c.Usage.Settled:
			state.Status = "settled"
		default:
			state.Status = "pending"
		}
		out[id] = state
	}
	return out, nil
}

// Summary 只读返回本人余额：总额、可用和预留（含待核对），与 GET /api/wallet 一致。
func (m *Module) Summary(ctx context.Context, userID int64) (BalanceDTO, error) {
	dto, err := m.svc.get(ctx, userID)
	if err != nil {
		return BalanceDTO{}, err
	}
	return BalanceDTO{Available: dto.Available, Held: dto.Held, Balance: dto.Balance, UnpricedReviewCount: dto.UnpricedReviewCount, Currency: dto.Currency}, nil
}
