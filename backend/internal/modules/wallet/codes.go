package wallet

import (
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"sort"
	"strings"
	"time"
)

type redeemCode struct {
	ID        string `json:"id"`
	BatchID   string `json:"batchId"`
	Last4     string `json:"last4"`
	Amount    int64  `json:"amount"`
	Label     string `json:"label"`
	CreatedAt string `json:"createdAt"`
	ExpiresAt string `json:"expiresAt,omitempty"`
	CreatedBy int64  `json:"createdBy"`
	UsedBy    int64  `json:"usedBy,omitempty"`
	UsedAt    string `json:"usedAt,omitempty"`
	Disabled  bool   `json:"disabled"`
}
type CodeDTO struct {
	ID        string `json:"id"`
	Code      string `json:"code,omitempty"`
	Last4     string `json:"last4"`
	Amount    string `json:"amount"`
	Label     string `json:"label"`
	CreatedAt string `json:"createdAt"`
	ExpiresAt string `json:"expiresAt,omitempty"`
	UsedBy    int64  `json:"usedBy,omitempty"`
	UsedAt    string `json:"usedAt,omitempty"`
	Disabled  bool   `json:"disabled"`
}
type CreateCodesReq struct {
	Amount    string `json:"amount"`
	Count     int    `json:"count"`
	Label     string `json:"label"`
	ExpiresAt string `json:"expiresAt"`
	RequestID string `json:"requestId"`
}

func codeView(c redeemCode) CodeDTO {
	return CodeDTO{ID: c.ID, Last4: c.Last4, Amount: money(c.Amount), Label: c.Label, CreatedAt: c.CreatedAt, ExpiresAt: c.ExpiresAt, UsedBy: c.UsedBy, UsedAt: c.UsedAt, Disabled: c.Disabled}
}
func hashCode(raw string) string {
	sum := sha256.Sum256([]byte(strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(raw), "-", ""))))
	return hex.EncodeToString(sum[:])
}
func admin(ctx context.Context) (int64, error) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.Role != "admin" {
		return 0, errs.Forbidden(140004, "无权限操作余额")
	}
	return u.ID, nil
}
func (s *service) createCodes(ctx context.Context, req CreateCodesReq) ([]CodeDTO, error) {
	req.Label = strings.TrimSpace(req.Label)
	actor, err := admin(ctx)
	if err != nil {
		return nil, err
	}
	amount, err := parseAmount(req.Amount)
	if err != nil || amount <= 0 {
		return nil, errAmount
	}
	if req.Count < 1 || req.Count > 100 || len(req.Label) > 100 || !requestPattern.MatchString(req.RequestID) {
		return nil, errs.ErrBadRequestBody
	}
	if req.ExpiresAt != "" {
		expiry, e := time.Parse(time.RFC3339, req.ExpiresAt)
		if e != nil || !expiry.After(time.Now()) {
			return nil, errs.InvalidParam(140006, "有效期必须晚于当前时间")
		}
	}
	out := []CodeDTO{}
	err = s.repo.transact(ctx, []int64{0}, func(data map[int64]account) error {
		registry := data[0]
		if registry.Codes == nil {
			registry.Codes = map[string]redeemCode{}
		}
		for _, c := range registry.Codes {
			if c.BatchID == req.RequestID {
				if c.Amount != amount || c.Label != req.Label || c.ExpiresAt != req.ExpiresAt || c.CreatedBy != actor {
					return errConflict
				}
				out = append(out, codeView(c))
			}
		}
		if len(out) > 0 {
			if len(out) != req.Count {
				return errConflict
			}
			return nil
		}
		for i := 0; i < req.Count; i++ {
			b := make([]byte, 20)
			if _, e := rand.Read(b); e != nil {
				return e
			}
			raw := strings.ToUpper(hex.EncodeToString(b))
			c := redeemCode{ID: "rc_" + hashCode(raw)[:24], BatchID: req.RequestID, Last4: raw[len(raw)-4:], Amount: amount, Label: strings.TrimSpace(req.Label), CreatedAt: time.Now().UTC().Format(time.RFC3339), ExpiresAt: req.ExpiresAt, CreatedBy: actor}
			registry.Codes[hashCode(raw)] = c
			dto := codeView(c)
			dto.Code = raw
			out = append(out, dto)
		}
		data[0] = registry
		return nil
	})
	return out, err
}
func (s *service) listCodes(ctx context.Context) ([]CodeDTO, error) {
	if _, err := admin(ctx); err != nil {
		return nil, err
	}
	a, err := s.repo.read(ctx, 0)
	if err != nil {
		return nil, err
	}
	out := []CodeDTO{}
	for _, c := range a.Codes {
		out = append(out, codeView(c))
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt > out[j].CreatedAt })
	return out, nil
}
func (s *service) disableCode(ctx context.Context, id string) error {
	if _, err := admin(ctx); err != nil {
		return err
	}
	return s.repo.transact(ctx, []int64{0}, func(data map[int64]account) error {
		a := data[0]
		for hash, c := range a.Codes {
			if c.ID == id {
				if c.UsedBy != 0 {
					return errs.Conflict(140007, "已兑换，不能停用")
				}
				c.Disabled = true
				a.Codes[hash] = c
				data[0] = a
				return nil
			}
		}
		return errs.NotFound(140008, "兑换码不存在")
	})
}
func (s *service) redeem(ctx context.Context, id int64, raw string) (AccountDTO, error) {
	if len(raw) < 16 || len(raw) > 100 {
		return AccountDTO{}, errs.InvalidParam(140009, "兑换码无效或不可用")
	}
	hash := hashCode(raw)
	err := s.repo.transact(ctx, []int64{0, id}, func(data map[int64]account) error {
		registry := data[0]
		c, ok := registry.Codes[hash]
		if ok && c.UsedBy == id {
			return nil
		} // Response loss may be retried by the same user.
		if !ok || c.Disabled || c.UsedBy != 0 {
			return errs.InvalidParam(140009, "兑换码无效或不可用")
		}
		if c.ExpiresAt != "" {
			expiry, e := time.Parse(time.RFC3339, c.ExpiresAt)
			if e != nil || !expiry.After(time.Now()) {
				return errs.InvalidParam(140009, "兑换码无效或不可用")
			}
		}
		now := time.Now().UTC().Format(time.RFC3339)
		a, _, e := appendEntry(data[id], entry{ID: c.ID, Delta: c.Amount, Kind: "兑换码充值", Reason: "兑换码尾号 " + c.Last4, Actor: id, Created: now})
		if e != nil {
			return e
		}
		c.UsedBy = id
		c.UsedAt = now
		registry.Codes[hash] = c
		data[0] = registry
		data[id] = a
		return nil
	})
	if err != nil {
		return AccountDTO{}, err
	}
	return s.get(ctx, id)
}
