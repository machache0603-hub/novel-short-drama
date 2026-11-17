package wallet

import (
	"context"
	"fmt"
)

// FundsSnapshots 一次读取本人账户的多个资金身份，不查询模型用量、不更改预留或流水。
func (m *Module) FundsSnapshots(ctx context.Context, userID int64, ids []string) (map[string]FundsDTO, error) {
	if userID <= 0 || len(ids) > 500 {
		return nil, ErrFundsAmount
	}
	for _, id := range ids {
		if !fundText(id, 256) {
			return nil, ErrFundsAmount
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	out := make(map[string]FundsDTO, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	a, err := m.svc.repo.read(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("read funds snapshots: %w", err)
	}
	for _, id := range ids {
		hold, exists := a.Funds[id]
		if !exists {
			continue
		}
		if hold.BusinessID != id || hold.ReservedMicros < 0 || hold.DebitedMicros < 0 || hold.RefundedMicros < 0 || hold.RefundedMicros > hold.DebitedMicros || hold.AuthorizedMicros < 0 || hold.AuthorizedMicros > maxFundMicros || hold.ReservedMicros > hold.AuthorizedMicros || hold.DebitedMicros > hold.AuthorizedMicros {
			return nil, ErrFundsState
		}
		out[id] = FundsDTO{BusinessID: id, Label: hold.Label, AuthorizedMicros: hold.AuthorizedMicros, ReservedMicros: hold.ReservedMicros,
			DebitedMicros: hold.DebitedMicros, RefundedMicros: hold.RefundedMicros, State: hold.State, CreatedAt: hold.CreatedAt}
	}
	return out, nil
}
