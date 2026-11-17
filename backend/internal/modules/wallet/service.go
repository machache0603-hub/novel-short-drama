package wallet

import (
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/rating"
	"context"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

var decimalPattern = regexp.MustCompile(`^-?[0-9]{1,7}(\.[0-9]{1,6})?$`)
var requestPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{16,100}$`)

func parseAmount(s string) (int64, error) {
	s = strings.TrimSpace(s)
	if !decimalPattern.MatchString(s) {
		return 0, errAmount
	}
	negative := strings.HasPrefix(s, "-")
	s = strings.TrimPrefix(s, "-")
	p := strings.SplitN(s, ".", 2)
	whole, _ := strconv.ParseInt(p[0], 10, 64)
	fraction := ""
	if len(p) == 2 {
		fraction = p[1]
	}
	fraction += strings.Repeat("0", 6-len(fraction))
	part, _ := strconv.ParseInt(fraction, 10, 64)
	value := whole*1000000 + part
	if value == 0 || value > 1000000*1000000 {
		return 0, errAmount
	}
	if negative {
		value = -value
	}
	return value, nil
}
func money(n int64) string {
	prefix := ""
	if n < 0 {
		prefix = "-"
		n = -n
	}
	return fmt.Sprintf("%s%d.%06d", prefix, n/1000000, n%1000000)
}

type service struct {
	limiter    redeemLimiter
	repo       repository
	userExists func(context.Context, int64) error
}

// balances 返回用户余额快照，供管理员用户列表批量展示使用。
// 不做权限判断：调用方 admin 模块已完成管理员鉴权，wallet 仍是唯一余额存储入口。
func (s *service) balances(ctx context.Context, ids []int64) (map[int64]string, error) {
	out := make(map[int64]string, len(ids))
	for _, id := range ids {
		if id <= 0 {
			continue
		}
		a, err := s.repo.read(ctx, id)
		if err != nil {
			return nil, err
		}
		out[id] = money(a.Balance)
	}
	return out, nil
}

// balance 只计算余额数字，供推送使用。
func (s *service) balance(ctx context.Context, id int64) (BalanceDTO, error) {
	a, err := s.repo.read(ctx, id)
	if err != nil {
		return BalanceDTO{}, err
	}
	free := available(a)
	return BalanceDTO{Available: money(free), Held: money(a.Balance - free), Balance: money(a.Balance), UnpricedReviewCount: unpricedReviews(a), Currency: "CNY"}, nil
}
func (s *service) get(ctx context.Context, id int64) (AccountDTO, error) {
	a, err := s.repo.read(ctx, id)
	if err != nil {
		return AccountDTO{}, err
	}
	free := available(a)
	out := AccountDTO{Available: money(free), Held: money(a.Balance - free), UnpricedReviewCount: unpricedReviews(a), Charges: []ChargeDTO{}, Balance: money(a.Balance), Currency: "CNY", Entries: []EntryDTO{}}
	for i := len(a.Entries) - 1; i >= 0 && len(out.Entries) < 100; i-- {
		e := a.Entries[i]
		out.Entries = append(out.Entries, EntryDTO{e.ID, money(e.Delta), money(e.After), e.Kind, e.Reason, e.Actor, e.Created})
	}
	viewer, _ := ctxutil.CurrentUser(ctx)
	for _, c := range a.Charges {
		usage := c.Usage
		if viewer.Role != "admin" {
			usage.Billing = rating.PublicSettlement(usage.Billing)
		}
		out.Charges = append(out.Charges, ChargeDTO{c.ID, c.Label, usage, c.CreatedAt})
	}
	sort.Slice(out.Charges, func(i, j int) bool { return out.Charges[i].CreatedAt > out.Charges[j].CreatedAt })
	if len(out.Charges) > 100 {
		out.Charges = out.Charges[:100]
	}
	for _, hold := range a.Funds {
		out.Funds = append(out.Funds, FundsDTO{BusinessID: hold.BusinessID, Label: hold.Label, AuthorizedMicros: hold.AuthorizedMicros,
			ReservedMicros: hold.ReservedMicros, DebitedMicros: hold.DebitedMicros, RefundedMicros: hold.RefundedMicros, State: hold.State, CreatedAt: hold.CreatedAt})
	}
	sort.Slice(out.Funds, func(i, j int) bool {
		if out.Funds[i].CreatedAt == out.Funds[j].CreatedAt {
			return out.Funds[i].BusinessID > out.Funds[j].BusinessID
		}
		return out.Funds[i].CreatedAt > out.Funds[j].CreatedAt
	})
	if len(out.Funds) > 100 {
		out.Funds = out.Funds[:100]
	}
	return out, nil
}
func (s *service) adjust(ctx context.Context, id int64, req AdjustReq) (AccountDTO, error) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.Role != "admin" {
		return AccountDTO{}, errs.Forbidden(140004, "无权限操作余额")
	}
	if err := s.userExists(ctx, id); err != nil {
		return AccountDTO{}, err
	}
	delta, err := parseAmount(req.Amount)
	if err != nil {
		return AccountDTO{}, err
	}
	reason := strings.TrimSpace(req.Reason)
	if len(reason) == 0 || len(reason) > 500 || !requestPattern.MatchString(req.RequestID) {
		return AccountDTO{}, errs.ErrBadRequestBody
	}
	kind := "充值"
	if delta < 0 {
		kind = "管理员扣减"
	}
	err = s.repo.change(ctx, id, entry{ID: req.RequestID, Delta: delta, Kind: kind, Reason: reason, Actor: u.ID, Created: time.Now().UTC().Format(time.RFC3339)})
	if err != nil {
		return AccountDTO{}, err
	}
	return s.get(ctx, id)
}
