package billing

import (
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/rating"
	"context"
	"fmt"
	"strings"
)

func addAction(r *record, kind, suffix string, amount int64) {
	addFundAction(r, kind, suffix, r.ID, amount, r.Settlement.Quote.AuthorizedMicros)
}
func addFundAction(r *record, kind, suffix, businessID string, amount, authorized int64) {
	key := "billing_" + rating.Fingerprint([]string{r.ID, suffix})
	for _, a := range r.Actions {
		if a.Key == key {
			return
		}
	}
	r.Actions = append(r.Actions, moneyAction{Kind: kind, BusinessID: businessID, Key: key, Amount: amount, Authorized: authorized, Fingerprint: rating.Fingerprint(struct {
		Quote, Kind, BusinessID string
		Amount, Authorized      int64
	}{r.Settlement.Quote.Fingerprint, kind, businessID, amount, authorized})})
}
func hasDebit(r *record) bool {
	for _, a := range r.Actions {
		if a.Kind == "debit" && !a.Cancelled {
			return true
		}
	}
	return false
}
func authorized(r *record) int64 {
	n := r.Settlement.Quote.AuthorizedMicros
	for _, a := range r.Authorizations {
		n += a.Amount
	}
	return n
}
func scheduleDebit(r *record) error {
	result := r.Settlement.Result
	q := r.Settlement.Quote
	if result.TotalMicros > authorized(r) {
		r.Settlement.Status, r.Settlement.ReviewReason = "review", "exceeds_authorization"
		return nil
	}
	amount := result.TotalMicros
	if amount > q.AuthorizedMicros {
		amount = q.AuthorizedMicros
	}
	addAction(r, "debit", "debit:"+result.Fingerprint, amount)
	remaining := result.TotalMicros - amount
	for _, a := range r.Authorizations {
		if remaining <= 0 {
			break
		}
		n := a.Amount
		if n > remaining {
			n = remaining
		}
		addFundAction(r, "debit", "difference-debit:"+a.Key, a.BusinessID, n, a.Amount)
		remaining -= n
	}
	reconcileActionStatus(r)
	return nil
}
func scheduleRefund(r *record) error {
	r.Settlement.Eligibility = "exempt"
	funds := map[string]int64{}
	auth := map[string]int64{}
	for _, a := range r.Actions {
		if a.Kind == "reserve" && a.Done {
			id := a.BusinessID
			if id == "" {
				id = r.ID
			}
			funds[id] = 0
			auth[id] = a.Authorized
		}
	}
	debited := map[string]bool{}
	for _, a := range r.Actions {
		if a.Done && a.Kind == "debit" {
			id := a.BusinessID
			if id == "" {
				id = r.ID
			}
			funds[id] += a.Amount
			debited[id] = true
		}
	}
	for id, amount := range funds {
		kind := "release"
		if amount > 0 || debited[id] {
			kind = "refund"
		}
		addFundAction(r, kind, kind+":"+id, id, amount, auth[id])
	}
	if len(funds) == 0 {
		r.Disposition = "released"
		r.Settlement.Status = "released"
		r.Settlement.ReviewReason = ""
		return nil
	}
	r.Settlement.Status = "refund_pending"
	return nil
}
func (s *service) runActions(ctx context.Context, uid int64, id string) error {
	for step := 0; step < 128; step++ {
		r, e := s.record(ctx, uid, id)
		if e != nil {
			return e
		}
		var next *moneyAction
		for _, a := range r.Actions {
			if !a.Done && !a.Cancelled {
				copy := a
				next = &copy
				break
			}
		}
		if next == nil {
			return nil
		}
		a := *next
		if (a.Kind == "debit" || a.Kind == "adjust") && len(r.Conflicts) > 0 {
			return ErrReview
		}
		if a.Kind == "debit" {
			for _, reserve := range r.Actions {
				if reserve.Kind == "reserve" && (!reserve.Done || reserve.Cancelled) {
					return ErrReview
				}
			}
		}
		businessID := a.BusinessID
		if businessID == "" {
			businessID = id
		}
		switch a.Kind {
		case "reserve":
			e = s.money.ReserveFunds(ctx, uid, businessID, a.Key, a.Fingerprint, r.Label, a.Amount, a.Authorized)
		case "adjust":
			e = s.money.AdjustFunds(ctx, uid, businessID, a.Key, a.Fingerprint, r.Label, a.Amount, a.Authorized)
		case "debit":
			e = s.money.DebitFunds(ctx, uid, businessID, a.Key, a.Fingerprint, r.Label, a.Amount, a.Authorized)
		case "release":
			e = s.money.ReleaseFunds(ctx, uid, businessID, a.Key, a.Fingerprint, r.Label, a.Amount, a.Authorized)
		case "refund":
			e = s.money.RefundFunds(ctx, uid, businessID, a.Key, a.Fingerprint, r.Label, a.Amount, a.Authorized)
		default:
			return ErrInvalid
		}
		actionErr := e
		persist := s.updateRecord(ctx, uid, id, func(current *record) error {
			for i := range current.Actions {
				if current.Actions[i].Key != a.Key {
					continue
				}
				if actionErr != nil {
					current.Actions[i].Error = actionErr.Error()
					current.Settlement.Status, current.Settlement.ReviewReason = "review", "wallet_action_pending"
					if classifier, ok := s.money.(interface{ FundsActionRejected(error) bool }); ok && classifier.FundsActionRejected(actionErr) {
						if a.Kind == "reserve" {
							current.Actions[i].Cancelled = true
							if businessID == id && !current.DispatchIntent {
								current.Finished = true
								current.Disposition = "rejected"
								current.Settlement.Status, current.Settlement.ReviewReason, current.Settlement.Eligibility = "rejected", "reservation_rejected", "exempt"
							} else {
								current.Settlement.ReviewReason = "authorization_reservation_rejected"
							}
						}
						if a.Kind == "adjust" {
							current.Actions[i].Cancelled = true
						}
					}
				} else {
					current.Actions[i].Done = true
					current.Actions[i].Error = ""
					reconcileActionStatus(current)
				}
				return nil
			}
			return ErrConflict
		})
		if actionErr != nil {
			return actionErr
		}
		if persist != nil {
			return persist
		}
	}
	return fmt.Errorf("资金动作数量异常: %w", ErrReview)
}
func reconcileActionStatus(r *record) {
	pending, debit, refund, release := false, false, false, false
	for _, a := range r.Actions {
		if a.Cancelled {
			continue
		}
		if !a.Done {
			pending = true
		}
		if a.Done {
			debit = debit || a.Kind == "debit"
			refund = refund || a.Kind == "refund"
			release = release || a.Kind == "release"
		}
	}
	if pending {
		return
	}
	if refund || release {
		if refund {
			r.Disposition = "refunded"
		} else {
			r.Disposition = "released"
		}
		r.Settlement.Status = r.Disposition
		r.Settlement.ReviewReason = ""
		return
	}
	if debit {
		if len(r.Conflicts) == 0 {
			r.Settlement.Status = "settled"
			r.Settlement.ReviewReason = ""
		}
	}
}

// Recover 仅在启动时标记派发中断；Replay 周期性只重试本地资金动作，不碰上游或运行中任务。
func (s *service) Recover(ctx context.Context) error { return s.recover(ctx, true) }
func (s *service) Replay(ctx context.Context) error  { return s.recover(ctx, false) }
func (s *service) recover(ctx context.Context, startup bool) error {
	var docs []document
	var e error
	if pending, ok := s.repo.(interface {
		pending(context.Context) ([]document, error)
	}); ok && !startup {
		docs, e = pending.pending(ctx)
	} else {
		docs, e = s.repo.list(ctx, "record:")
	}
	if e != nil {
		return e
	}
	var first error
	for _, d := range docs {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		var r record
		if e = decode(d.Data, &r); e != nil {
			return e
		}
		lock := s.recordLock(r.UserID, r.ID)
		lock.Lock()
		if e = s.runActions(ctx, r.UserID, r.ID); e != nil && first == nil {
			first = e
		}
		if startup && !r.Finished && r.DispatchIntent {
			e = s.updateRecord(ctx, r.UserID, r.ID, func(v *record) error {
				if v.Disposition == "" && v.Settlement.Status != "settled" && v.Settlement.Status != "exempt" {
					v.Settlement.Status, v.Settlement.ReviewReason = "review", "interrupted_after_dispatch"
				}
				return nil
			})
			if e != nil && first == nil {
				first = e
			}
		}
		lock.Unlock()
	}
	return first
}
func (s *service) Review(ctx context.Context, uid int64, id string, req ReviewReq) (RecordDTO, error) {
	lock := s.recordLock(uid, id)
	lock.Lock()
	defer lock.Unlock()
	r, e := s.record(ctx, uid, id)
	if e != nil {
		return RecordDTO{}, e
	}
	if strings.TrimSpace(req.Reason) == "" || len(req.Reason) > 1000 || req.Fingerprint != publicRecord(r).Fingerprint {
		return RecordDTO{}, ErrConflict
	}
	if req.Action != "retry" && req.Action != "release" && req.Action != "refund" {
		return RecordDTO{}, ErrInvalid
	}
	actor, _ := ctxutil.CurrentUser(ctx)
	e = s.updateRecord(ctx, uid, id, func(v *record) error {
		v.Reviews = append(v.Reviews, reviewEntry{ActorID: actor.ID, Action: req.Action, Reason: req.Reason, Fingerprint: req.Fingerprint, CreatedAt: now()})
		return nil
	})
	if e != nil {
		return RecordDTO{}, e
	}
	if req.Action == "retry" {
		if r.Disposition == "rejected" || len(r.Conflicts) > 0 {
			return RecordDTO{}, ErrReview
		}
		if r.Settlement.ReviewReason == "authorization_reservation_rejected" {
			if e = s.updateRecord(ctx, uid, id, func(v *record) error {
				for i, a := range v.Actions {
					if a.Kind == "reserve" && a.BusinessID != id && !a.Done {
						v.Actions[i].Cancelled = false
					}
				}
				return nil
			}); e != nil {
				return RecordDTO{}, e
			}
		}
		if e = s.runActions(ctx, uid, id); e != nil {
			return RecordDTO{}, e
		}
		return s.Record(ctx, uid, id)
	}
	if req.Action == "release" {
		for _, a := range r.Actions {
			if a.Kind == "debit" && a.Done && a.Amount > 0 {
				return RecordDTO{}, ErrInvalid
			}
		}
	}
	if e = s.prepareDisposition(ctx, uid, id, req.Action); e != nil {
		return RecordDTO{}, e
	}
	return s.finish(ctx, uid, id, true)
}

// prepareDisposition 仅用于明确的管理员释放/退款。先查原资金，不为取消去创建缺失预留或执行未扣的debit。
func (s *service) prepareDisposition(ctx context.Context, uid int64, id, action string) error {
	r, e := s.record(ctx, uid, id)
	if e != nil {
		return e
	}
	type snapshot struct {
		debited int64
		state   string
		missing bool
	}
	snapshots := map[string]snapshot{}
	for _, a := range r.Actions {
		business := a.BusinessID
		if business == "" {
			business = id
		}
		if _, ok := snapshots[business]; ok {
			continue
		}
		_, debited, _, state, err := s.money.FundsState(ctx, uid, business)
		if err != nil && !errs.IsNotFound(err) {
			return err
		}
		if action == "release" && debited > 0 {
			return ErrConflict
		}
		snapshots[business] = snapshot{debited: debited, state: state, missing: errs.IsNotFound(err) || state == ""}
	}
	return s.updateRecord(ctx, uid, id, func(v *record) error {
		for i, a := range v.Actions {
			if a.Done {
				continue
			}
			business := a.BusinessID
			if business == "" {
				business = id
			}
			state := snapshots[business]
			switch a.Kind {
			case "reserve":
				if state.missing {
					v.Actions[i].Cancelled = true
				} else {
					v.Actions[i].Done = true
					v.Actions[i].Cancelled = false
				}
			case "adjust":
				v.Actions[i].Cancelled = true
			case "debit":
				if state.debited == 0 {
					v.Actions[i].Cancelled = true
				} else if state.debited == a.Amount {
					v.Actions[i].Done = true
					v.Actions[i].Cancelled = false
				} else {
					return ErrReview
				}
			}
		}
		return nil
	})
}

func (s *service) Authorize(ctx context.Context, uid int64, id string, req AuthorizeReq) (RecordDTO, error) {
	lock := s.recordLock(uid, id)
	lock.Lock()
	defer lock.Unlock()
	if req.AdditionalMicros <= 0 || req.AdditionalMicros > rating.MaxMoney || len(req.IdempotencyKey) < 8 || len(req.IdempotencyKey) > 128 {
		return RecordDTO{}, ErrInvalid
	}
	requestHash := rating.Fingerprint(req)
	e := s.updateRecord(ctx, uid, id, func(r *record) error {
		if r.ID == "" {
			return ErrNotFound
		}
		for _, a := range r.Authorizations {
			if a.Key == req.IdempotencyKey {
				if a.RequestFingerprint != requestHash {
					return ErrConflict
				}
				if r.Disposition == "" && r.Settlement.ReviewReason == "authorization_reservation_rejected" {
					for i, entry := range r.Actions {
						if entry.Kind == "reserve" && entry.BusinessID == a.BusinessID && !entry.Done {
							r.Actions[i].Cancelled = false
						}
					}
					r.Settlement.ReviewReason = ""
				}
				return nil
			}
		}
		if publicRecord(*r).Fingerprint != req.Fingerprint {
			return ErrConflict
		}
		b := r.Settlement
		if r.Disposition != "" || b.Payer != "site" || b.Quote == nil || b.Result == nil || b.Result.Status != "ready" || b.ReviewReason != "exceeds_authorization" {
			return ErrInvalid
		}
		difference := b.Result.TotalMicros - authorized(r)
		if req.AdditionalMicros != difference {
			return ErrConflict
		}
		fund := "difference_" + rating.Fingerprint(struct {
			User    int64
			ID, Key string
		}{uid, id, req.IdempotencyKey})[:40]
		a := authorization{Key: req.IdempotencyKey, RequestFingerprint: requestHash, ResultFingerprint: b.Result.Fingerprint, Amount: difference, BusinessID: fund, CreatedAt: now()}
		r.Authorizations = append(r.Authorizations, a)
		addFundAction(r, "reserve", "difference-reserve:"+req.IdempotencyKey, fund, difference, difference)
		r.Settlement.ReviewReason = ""
		return scheduleDebit(r)
	})
	if e != nil {
		return RecordDTO{}, e
	}
	if e = s.runActions(ctx, uid, id); e != nil {
		return RecordDTO{}, e
	}
	return s.Record(ctx, uid, id)
}
