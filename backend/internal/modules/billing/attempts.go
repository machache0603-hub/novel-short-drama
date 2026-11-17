package billing

import (
	"backend/internal/pkg/rating"
	"context"
	"fmt"
	"strconv"
)

type attemptDocument struct {
	Attempt   rating.Attempt   `json:"attempt"`
	Conflicts []rating.Attempt `json:"conflicts,omitempty"`
	CreatedAt string           `json:"createdAt"`
	UpdatedAt string           `json:"updatedAt"`
}

// RecordAttempt 在外呼前保存派发意图，失败候选的真实消耗只进入成本证据，不进入用户零售用量。
func (s *service) RecordAttempt(ctx context.Context, uid int64, a rating.Attempt) error {
	if uid <= 0 || a.ID == "" || a.OperationID == "" || a.InvocationID == "" || len(a.ID) > 1024 {
		return ErrInvalid
	}
	lock := s.recordLock(uid, a.InvocationID)
	lock.Lock()
	defer lock.Unlock()
	if a.Status != "intent" && a.Status != "succeeded" && a.Status != "failed" && a.Status != "unknown" {
		return ErrInvalid
	}
	key := "attempt:" + strconv.FormatInt(uid, 10) + ":" + a.ID
	return s.edit(ctx, key, func(d *document) error {
		var value attemptDocument
		if e := decode(d.Data, &value); e != nil {
			return e
		}
		if d.Revision == 0 {
			if a.Status != "intent" {
				return fmt.Errorf("渠道尝试缺少持久化意图: %w", ErrConflict)
			}
			value = attemptDocument{Attempt: a, CreatedAt: now(), UpdatedAt: now()}
			d.Data = encode(value)
			return nil
		}
		old := value.Attempt
		if old.OperationID != a.OperationID || old.InvocationID != a.InvocationID || old.Channel != a.Channel || old.Model != a.Model {
			return ErrConflict
		}
		if rating.Fingerprint(old.CostVersion) != rating.Fingerprint(a.CostVersion) {
			return ErrConflict
		}
		if old.Status != "intent" {
			if rating.Fingerprint(old) == rating.Fingerprint(a) || a.Status == "intent" {
				return nil
			}
			value.Conflicts = append(value.Conflicts, a)
			value.UpdatedAt = now()
			d.Data = encode(value)
			return nil
		}
		if a.Status == "intent" {
			return nil
		}
		if len(a.Facts) > 0 {
			v := rating.Version{Legacy: true}
			if a.CostVersion != nil {
				v = *a.CostVersion
			}
			if _, e := rating.QuantitiesFor(v, a.Facts, a.OperationID, a.InvocationID, a.ID); e != nil {
				return fmt.Errorf("渠道成本事实: %w: %v", ErrInvalid, e)
			}
		}
		// 参考价或计算规则只能形成预计成本；只有明确币种的上游实际金额可称为实际成本。
		if a.Cost != nil && a.Cost.ActualMicros != nil && (a.Cost.Currency != "CNY" || *a.Cost.ActualMicros < 0) {
			return ErrInvalid
		}
		value.Attempt = a
		value.UpdatedAt = now()
		d.Data = encode(value)
		return nil
	})
}
