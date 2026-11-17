package wallet

import (
	"context"
	"fmt"
	"maps"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"backend/internal/pkg/errs"
)

const maxFundMicros int64 = 9000000000000000

// ReserveFunds 原子建立已知金额的预留。零授权明确表示只能结算零元，不代表无限。
func (m *Module) ReserveFunds(ctx context.Context, userID int64, businessID, idempotencyKey, fingerprint, label string, amountMicros, authorizedMicros int64) error {
	return m.svc.applyFund(ctx, userID, fundAction{"reserve", businessID, idempotencyKey, fingerprint, label, amountMicros, authorizedMicros, ""})
}

// AdjustFunds 调整总预留，不改变原授权；不产生消费或退款流水。
func (m *Module) AdjustFunds(ctx context.Context, userID int64, businessID, idempotencyKey, fingerprint, label string, amountMicros, authorizedMicros int64) error {
	return m.svc.applyFund(ctx, userID, fundAction{"adjust", businessID, idempotencyKey, fingerprint, label, amountMicros, authorizedMicros, ""})
}

// DebitFunds 实际扣款只接受冻结授权以内且余额足够的整数金额，成功时释放全部剩余预留。
func (m *Module) DebitFunds(ctx context.Context, userID int64, businessID, idempotencyKey, fingerprint, label string, amountMicros, authorizedMicros int64) error {
	return m.svc.applyFund(ctx, userID, fundAction{"debit", businessID, idempotencyKey, fingerprint, label, amountMicros, authorizedMicros, ""})
}

// ReleaseFunds 仅释放未扣预留，amountMicros 必须为零；不能退回已经扣除的金额。
func (m *Module) ReleaseFunds(ctx context.Context, userID int64, businessID, idempotencyKey, fingerprint, label string, amountMicros, authorizedMicros int64) error {
	return m.svc.applyFund(ctx, userID, fundAction{"release", businessID, idempotencyKey, fingerprint, label, amountMicros, authorizedMicros, ""})
}

// RefundFunds 退回已经扣除的金额，可分次退款，但累计不能超过原扣款；不改写原消费流水。
func (m *Module) RefundFunds(ctx context.Context, userID int64, businessID, idempotencyKey, fingerprint, label string, amountMicros, authorizedMicros int64) error {
	return m.svc.applyFund(ctx, userID, fundAction{"refund", businessID, idempotencyKey, fingerprint, label, amountMicros, authorizedMicros, ""})
}

// FundsState 是按用户和业务身份隔离的只读资金快照，不查询或推断模型用量。
func (m *Module) FundsState(ctx context.Context, userID int64, businessID string) (reservedMicros, debitedMicros, refundedMicros int64, state string, err error) {
	if userID <= 0 || !fundText(businessID, 256) {
		return 0, 0, 0, "", ErrFundsAmount
	}
	a, err := m.svc.repo.read(ctx, userID)
	if err != nil {
		return 0, 0, 0, "", fmt.Errorf("read funds state: %w", err)
	}
	hold, ok := a.Funds[businessID]
	if !ok {
		return 0, 0, 0, "", errs.NotFound(140010, "计费记录不存在")
	}
	return hold.ReservedMicros, hold.DebitedMicros, hold.RefundedMicros, hold.State, nil
}

func fundText(value string, max int) bool {
	return value != "" && len(value) <= max && strings.TrimSpace(value) == value && utf8.ValidString(value) && strings.IndexFunc(value, unicode.IsControl) < 0
}

func validateFund(userID int64, action fundAction) error {
	if userID <= 0 || !fundText(action.BusinessID, 256) || !fundText(action.IdempotencyKey, 256) || !fundText(action.Fingerprint, 256) || !fundText(action.Label, 500) ||
		action.AmountMicros < 0 || action.AmountMicros > maxFundMicros || action.AuthorizedMicros < 0 || action.AuthorizedMicros > maxFundMicros {
		return ErrFundsAmount
	}
	if action.Kind == "release" && action.AmountMicros != 0 {
		return ErrFundsAmount
	}
	if action.AmountMicros > action.AuthorizedMicros {
		return ErrFundsAuthorization
	}
	return nil
}

func (s *service) applyFund(ctx context.Context, userID int64, action fundAction) error {
	if err := validateFund(userID, action); err != nil {
		return err
	}
	err := s.repo.transact(ctx, []int64{userID}, func(data map[int64]account) error {
		a := data[userID]
		if prior, exists := a.FundActions[action.IdempotencyKey]; exists {
			if !prior.same(action) {
				return ErrFundsConflict
			}
			return nil
		}
		if a.Balance < -maxFundMicros || a.Balance > maxFundMicros {
			return ErrFundsAmount
		}
		if _, legacy := a.Charges[action.BusinessID]; legacy {
			// 已存在的旧预留只能由历史兼容路径恢复，绝不再为同一任务建立第二份预留。
			return ErrFundsConflict
		}
		hold, exists := a.Funds[action.BusinessID]
		if action.Kind == "reserve" {
			if exists {
				return ErrFundsConflict
			}
			hold = fundHold{BusinessID: action.BusinessID, Label: action.Label, Fingerprint: action.Fingerprint, AuthorizedMicros: action.AuthorizedMicros,
				State: "reserved", CreatedAt: time.Now().UTC().Format(time.RFC3339Nano)}
		} else if !exists {
			return errs.NotFound(140010, "计费记录不存在")
		} else if hold.AuthorizedMicros != action.AuthorizedMicros {
			return ErrFundsAuthorization
		}
		if hold.ReservedMicros < 0 || hold.DebitedMicros < 0 || hold.RefundedMicros < 0 || hold.RefundedMicros > hold.DebitedMicros || hold.AuthorizedMicros < 0 || hold.AuthorizedMicros > maxFundMicros || hold.ReservedMicros > hold.AuthorizedMicros || hold.DebitedMicros > hold.AuthorizedMicros {
			return ErrFundsState
		}
		other := a
		other.Funds = maps.Clone(a.Funds)
		delete(other.Funds, action.BusinessID)
		var err error
		switch action.Kind {
		case "reserve", "adjust":
			if hold.State != "reserved" {
				return ErrFundsState
			}
			if action.AmountMicros > 0 && available(other) < action.AmountMicros {
				return errInsufficient
			}
			hold.ReservedMicros = action.AmountMicros
		case "debit":
			if hold.State != "reserved" {
				return ErrFundsState
			}
			if action.AmountMicros > 0 && available(other) < action.AmountMicros {
				return errInsufficient
			}
			if fundLedgerExists(a, "funds_debit_"+action.IdempotencyKey) {
				return ErrFundsConflict
			}
			// 先排除本任务自己的预留，再使用同一事务中的余额写入规则；其他任务的占用仍受保护。
			a, _, err = appendEntry(other, entry{ID: "funds_debit_" + action.IdempotencyKey, Delta: -action.AmountMicros, Kind: "模型消费", Reason: action.Label, Created: time.Now().UTC().Format(time.RFC3339Nano)})
			if err != nil {
				return err
			}
			hold.ReservedMicros, hold.DebitedMicros, hold.State = 0, action.AmountMicros, "settled"
		case "release":
			if hold.State != "reserved" {
				return ErrFundsState
			}
			hold.ReservedMicros, hold.State = 0, "released"
		case "refund":
			if hold.State != "settled" && hold.State != "partially_refunded" || action.AmountMicros > hold.DebitedMicros-hold.RefundedMicros {
				return ErrFundsState
			}
			if a.Balance > maxFundMicros-action.AmountMicros {
				return ErrFundsAmount
			}
			if fundLedgerExists(a, "funds_refund_"+action.IdempotencyKey) {
				return ErrFundsConflict
			}
			a, _, err = appendEntry(a, entry{ID: "funds_refund_" + action.IdempotencyKey, Delta: action.AmountMicros, Kind: "模型退款", Reason: action.Label, Created: time.Now().UTC().Format(time.RFC3339Nano)})
			if err != nil {
				return err
			}
			hold.RefundedMicros += action.AmountMicros
			hold.State = "partially_refunded"
			if hold.RefundedMicros == hold.DebitedMicros {
				hold.State = "refunded"
			}
		default:
			return ErrFundsState
		}
		if a.Funds == nil {
			a.Funds = map[string]fundHold{}
		}
		if a.FundActions == nil {
			a.FundActions = map[string]fundAction{}
		}
		hold.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
		action.CreatedAt = hold.UpdatedAt
		a.Funds[action.BusinessID], a.FundActions[action.IdempotencyKey] = hold, action
		data[userID] = a
		return nil
	})
	if err != nil {
		return fmt.Errorf("apply wallet funds %s: %w", action.Kind, err)
	}
	return nil
}

// 账本动作与幂等记录同事务写入；只有账本而没有动作记录意味着历史冲突，不能猜测为已执行。
func fundLedgerExists(a account, id string) bool {
	for _, prior := range a.Entries {
		if prior.ID == id {
			return true
		}
	}
	return false
}
