package billing

import (
	"context"
	"fmt"
	"hash/fnv"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"backend/internal/pkg/rating"
)

func recordKey(uid int64, id string) string { return "record:" + strconv.FormatInt(uid, 10) + ":" + id }
func now() string                           { return time.Now().UTC().Format(time.RFC3339Nano) }
func (s *service) recordLock(uid int64, id string) *sync.Mutex {
	h := fnv.New32a()
	_, _ = h.Write([]byte(recordKey(uid, id)))
	return &s.locks[h.Sum32()%uint32(len(s.locks))]
}

func publicRecord(r record) RecordDTO {
	out := RecordDTO{ID: r.ID, UserID: r.UserID, Label: r.Label, Settlement: r.Settlement, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt, DispatchIntent: r.DispatchIntent, Finished: r.Finished}
	seenFunds := map[string]bool{}
	for _, a := range r.Actions {
		if a.Kind == "reserve" && (!a.Cancelled || a.Done) {
			id := a.BusinessID
			if id == "" {
				id = r.ID
			}
			if !seenFunds[id] {
				seenFunds[id] = true
				out.FundingIDs = append(out.FundingIDs, id)
			}
		}
	}
	for _, a := range r.Actions {
		if !a.Done && !a.Cancelled {
			out.PendingActions++
		}
	}
	for _, a := range r.Authorizations {
		out.Authorizations = append(out.Authorizations, AuthorizationDTO{AmountMicros: a.Amount, CreatedAt: a.CreatedAt})
	}
	if r.Settlement.Quote != nil {
		out.EffectiveAuthorizedMicros = authorized(&r)
		if result := r.Settlement.Result; result != nil && result.TotalMicros > out.EffectiveAuthorizedMicros {
			out.AdditionalRequiredMicros = result.TotalMicros - out.EffectiveAuthorizedMicros
		}
	}
	// 指纹基于内部审计记录，用户投影隐藏成本后仍携带服务器颁发的同一指纹。
	out.Fingerprint = rating.Fingerprint(r)
	return out
}
func (s *service) record(ctx context.Context, uid int64, id string) (record, error) {
	d, e := s.repo.load(ctx, recordKey(uid, id))
	if e != nil {
		return record{}, e
	}
	if d.Revision == 0 {
		return record{}, ErrNotFound
	}
	var r record
	if e = decode(d.Data, &r); e != nil {
		return r, e
	}
	if r.UserID != uid || r.ID != id {
		return r, ErrForbidden
	}
	return r, nil
}
func (s *service) Record(ctx context.Context, uid int64, id string) (RecordDTO, error) {
	r, e := s.record(ctx, uid, id)
	return publicRecord(r), e
}
func (s *service) Records(ctx context.Context, uid int64) ([]RecordDTO, error) {
	prefix := "record:"
	if uid > 0 {
		prefix += strconv.FormatInt(uid, 10) + ":"
	}
	docs, e := s.repo.list(ctx, prefix)
	if e != nil {
		return nil, e
	}
	out := []RecordDTO{}
	for _, d := range docs {
		var r record
		if e = decode(d.Data, &r); e != nil {
			return nil, e
		}
		out = append(out, publicRecord(r))
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].CreatedAt != out[j].CreatedAt {
			return out[i].CreatedAt > out[j].CreatedAt
		}
		return out[i].ID > out[j].ID
	})
	return out, nil
}
func (s *service) updateRecord(ctx context.Context, uid int64, id string, fn func(*record) error) error {
	return s.edit(ctx, recordKey(uid, id), func(d *document) error {
		var r record
		if e := decode(d.Data, &r); e != nil {
			return e
		}
		if d.Revision > 0 && (r.ID != id || r.UserID != uid) {
			return ErrForbidden
		}
		before := rating.Fingerprint(r)
		if e := fn(&r); e != nil {
			return e
		}
		r.HasPendingActions = false
		for _, a := range r.Actions {
			r.HasPendingActions = r.HasPendingActions || !a.Done && !a.Cancelled
		}
		if before != rating.Fingerprint(r) {
			r.UpdatedAt = now()
		}
		d.Data = encode(r)
		return nil
	})
}
func quoteFingerprint(q rating.Quote) string {
	q.Fingerprint = ""
	q.ID = ""
	return rating.Fingerprint(q)
}

func (s *service) Begin(ctx context.Context, uid int64, id, label string, b rating.Settlement) (RecordDTO, error) {
	lock := s.recordLock(uid, id)
	lock.Lock()
	defer lock.Unlock()
	if uid <= 0 || strings.TrimSpace(id) == "" || len(id) > 240 || b.Quote == nil {
		return RecordDTO{}, ErrInvalid
	}
	q := rating.CloneQuote(*b.Quote)
	if e := rating.Validate(q.Version); e != nil {
		return RecordDTO{}, fmt.Errorf("报价方案: %w: %v", ErrInvalid, e)
	}
	if q.ReservedMicros < 0 || q.AuthorizedMicros < q.ReservedMicros || q.AuthorizedMicros > rating.MaxMoney {
		return RecordDTO{}, ErrInvalid
	}
	q.OperationID = b.OperationID
	if q.OperationID == "" {
		q.OperationID = id
	}
	q.InvocationID = id
	b.OperationID, b.InvocationID = q.OperationID, id
	if b.Payer == "" {
		b.Payer = "site"
	}
	if b.Purpose == "" {
		b.Purpose = "user"
	}
	if b.Payer != "site" && b.Payer != "platform" && b.Payer != "user_owned" {
		return RecordDTO{}, ErrInvalid
	}
	// 未知预算由统一运行时在首次受理时显式冻结；0不代表无限，不能放行未知的付费请求。
	if !q.EstimateKnown && b.Payer == "site" && !rating.IsFree(q.Version) && q.AuthorizedMicros == 0 {
		return RecordDTO{}, ErrReview
	}
	q.Fingerprint = quoteFingerprint(q)
	q.ID = "quote:" + id
	b.Quote = &q
	b.Status = "reservation_intent"
	b.Eligibility = "undetermined"
	b.UsageStatus = "missing"
	original := rating.Fingerprint(struct{ ID, Label, Payer, Purpose, Quote string }{id, label, b.Payer, b.Purpose, q.Fingerprint})
	e := s.updateRecord(ctx, uid, id, func(r *record) error {
		if r.ID != "" {
			if r.OriginalFingerprint != original {
				return ErrConflict
			}
			return nil
		}
		*r = record{ID: id, UserID: uid, Label: label, Settlement: b, OriginalFingerprint: original, CreatedAt: now()}
		if b.Payer == "site" {
			addAction(r, "reserve", "reserve", q.ReservedMicros)
		}
		return nil
	})
	if e != nil {
		return RecordDTO{}, e
	}
	if e = s.runActions(ctx, uid, id); e != nil {
		return RecordDTO{}, e
	}
	allowed := false
	e = s.updateRecord(ctx, uid, id, func(r *record) error {
		allowed = false
		if r.DispatchIntent || r.Finished {
			return nil
		}
		allowed = true
		r.DispatchIntent = true
		r.Settlement.Status = "dispatched"
		return nil
	})
	if e != nil {
		return RecordDTO{}, e
	}
	out, e := s.Record(ctx, uid, id)
	out.DispatchAllowed = allowed
	return out, e
}

func (s *service) Requote(ctx context.Context, uid int64, id string, q rating.Quote) (RecordDTO, error) {
	lock := s.recordLock(uid, id)
	lock.Lock()
	defer lock.Unlock()
	e := s.updateRecord(ctx, uid, id, func(r *record) error {
		if r.ID == "" {
			return ErrNotFound
		}
		old := r.Settlement.Quote
		if old == nil {
			return ErrInvalid
		}
		if !old.Version.Legacy {
			if q.Version.ID != old.Version.ID || rating.Fingerprint(q.Specification) != rating.Fingerprint(old.Specification) {
				return ErrConflict
			}
			return nil
		}
		if r.Finished || r.Settlement.Result != nil && r.Settlement.Result.Status == "ready" {
			return ErrConflict
		}
		q = rating.CloneQuote(q)
		q.OperationID, q.InvocationID, q.AuthorizedMicros = old.OperationID, old.InvocationID, old.AuthorizedMicros
		if q.ReservedMicros > q.AuthorizedMicros {
			return ErrReview
		}
		q.Fingerprint = quoteFingerprint(q)
		q.ID = old.ID
		r.Settlement.Quote = &q
		if r.Settlement.Payer == "site" {
			addAction(r, "adjust", "adjust:"+q.Fingerprint, q.ReservedMicros)
		}
		return nil
	})
	if e != nil {
		return RecordDTO{}, e
	}
	if e = s.runActions(ctx, uid, id); e != nil {
		return RecordDTO{}, e
	}
	return s.Record(ctx, uid, id)
}

func (s *service) Observe(ctx context.Context, uid int64, id string, b rating.Settlement) (RecordDTO, error) {
	lock := s.recordLock(uid, id)
	lock.Lock()
	defer lock.Unlock()
	e := s.updateRecord(ctx, uid, id, func(r *record) error {
		if r.ID == "" || r.Settlement.Quote == nil {
			return ErrNotFound
		}
		q := r.Settlement.Quote
		if b.Quote != nil && rating.Fingerprint(b.Quote.Version) != rating.Fingerprint(q.Version) {
			return ErrConflict
		}
		attempt := b.AttemptID
		if attempt == "" {
			attempt = r.Settlement.AttemptID
		}
		if attempt == "" {
			attempt = id + ":direct"
		}
		facts := compactFacts(append(append([]rating.Fact(nil), r.Settlement.Facts...), b.Facts...))
		if len(r.Conflicts) > 0 {
			r.Settlement.Status, r.Settlement.ReviewReason = "review", "receipt_conflict_requires_review"
			return nil
		}
		if _, err := rating.QuantitiesFor(q.Version, facts, r.Settlement.OperationID, id, attempt); err != nil {
			r.Conflicts = append(r.Conflicts, b)
			r.Settlement.Status, r.Settlement.ReviewReason = "review", err.Error()
			return nil
		}
		status := r.Settlement.ExecutionStatus
		if b.ExecutionStatus != "" {
			status = b.ExecutionStatus
		}
		result, err := rating.EvaluateInvocationFacts(q.Version, q.Specification, facts, r.Settlement.OperationID, id, attempt, status)
		if err != nil {
			r.Settlement.Status, r.Settlement.ReviewReason = "review", err.Error()
			return nil
		}
		// 已终结资金处置后只保留迟到证据，不能复活扣款。
		if r.Disposition != "" {
			if r.Settlement.Result == nil || r.Settlement.Result.Fingerprint != result.Fingerprint {
				r.Conflicts = append(r.Conflicts, b)
				r.Settlement.ReviewReason = "late_receipt_after_" + r.Disposition
			}
			return nil
		}
		if r.Settlement.Result != nil && r.Settlement.Result.Fingerprint != result.Fingerprint && hasDebit(r) {
			r.Conflicts = append(r.Conflicts, b)
			r.Settlement.Status, r.Settlement.ReviewReason = "review", "receipt_conflict_after_wallet_intent"
			return nil
		}
		r.Settlement.Facts = facts
		r.Settlement.AttemptID = attempt
		r.Settlement.ExecutionStatus = status
		if b.Cost != nil {
			r.Settlement.Cost = b.Cost
		}
		r.Settlement.Result = &result
		r.Settlement.Status = result.Status
		r.Settlement.ReviewReason = ""
		r.Settlement.UsageStatus = "complete"
		r.Settlement.Eligibility = "eligible"
		if result.Status == "review" {
			r.Settlement.UsageStatus = "incomplete"
			r.Settlement.ReviewReason = strings.Join(result.Reasons, ",")
			if len(result.Reasons) == 1 && result.Reasons[0] == "execution_outcome_unknown" && executionInProgress(status) {
				r.Settlement.Status = "dispatched"
				r.Settlement.ReviewReason = ""
				r.Settlement.Eligibility = "undetermined"
			}
			return nil
		}
		if r.Settlement.Payer != "site" {
			r.Settlement.Eligibility = "platform_or_owned"
			r.Settlement.Status = "exempt"
			return nil
		}
		if result.Status == "exempt" {
			r.Settlement.Eligibility = "exempt"
		}
		return scheduleDebit(r)
	})
	if e != nil {
		return RecordDTO{}, e
	}
	if current, err := s.record(ctx, uid, id); err != nil {
		return RecordDTO{}, err
	} else if len(current.Conflicts) > 0 {
		return publicRecord(current), nil
	}
	if e = s.runActions(ctx, uid, id); e != nil {
		return RecordDTO{}, e
	}
	return s.Record(ctx, uid, id)
}

func executionInProgress(status string) bool {
	switch status {
	case "", "pending", "queued", "running", "in_progress", "processing", "created", "submitted", "accepted", "submitting", "waiting", "paused", "downloading":
		return true
	default:
		return false
	}
}
func compactFacts(facts []rating.Fact) []rating.Fact {
	out := []rating.Fact{}
	seen := map[string]bool{}
	for _, f := range facts {
		key := rating.Fingerprint(f)
		if !seen[key] {
			seen[key] = true
			out = append(out, f)
		}
	}
	return out
}

func (s *service) Finish(ctx context.Context, uid int64, id string, refund bool) (RecordDTO, error) {
	lock := s.recordLock(uid, id)
	lock.Lock()
	defer lock.Unlock()
	return s.finish(ctx, uid, id, refund)
}
func (s *service) finish(ctx context.Context, uid int64, id string, refund bool) (RecordDTO, error) {
	// 先恢复钱包可能已提交但本地未确认的动作，再决定释放还是退回已扣金额。
	if e := s.runActions(ctx, uid, id); e != nil {
		return RecordDTO{}, e
	}
	e := s.updateRecord(ctx, uid, id, func(r *record) error {
		if r.ID == "" {
			return ErrNotFound
		}
		r.Finished = true
		if r.Settlement.Quote == nil {
			return ErrInvalid
		}
		if r.Settlement.Payer != "site" {
			r.Settlement.Status = "exempt"
			return nil
		}
		if r.Disposition != "" {
			return nil
		}
		if refund {
			return scheduleRefund(r)
		}
		if r.Settlement.Status != "settled" {
			r.Settlement.Status = "review"
			if r.Settlement.ReviewReason == "" {
				r.Settlement.ReviewReason = "final_usage_missing"
			}
		}
		return nil
	})
	if e != nil {
		return RecordDTO{}, e
	}
	if e = s.runActions(ctx, uid, id); e != nil {
		return RecordDTO{}, e
	}
	return s.Record(ctx, uid, id)
}
