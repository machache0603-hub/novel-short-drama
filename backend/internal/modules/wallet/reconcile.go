package wallet

import (
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
	"context"
	"net/http"
	"strings"
	"time"
)

func (m *Module) reconcile(w http.ResponseWriter, r *http.Request) {
	id, ok := target(w, r)
	if !ok {
		return
	}
	actor, err := admin(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	var req struct {
		Amount string `json:"amount"`
		Reason string `json:"reason"`
	}
	if !decode(w, r, &req) {
		return
	}
	amount, err := providerAmount(req.Amount)
	if err != nil || strings.TrimSpace(req.Reason) == "" || len(req.Reason) > 500 {
		response.Error(w, errs.ErrBadRequestBody)
		return
	}
	err = m.svc.repo.transact(r.Context(), []int64{id}, func(data map[int64]account) error {
		a := data[id]
		c, exists := a.Charges[r.PathValue("chargeID")]
		if !exists {
			return errs.NotFound(140010, "计费记录不存在")
		}
		if c.Usage.Settled {
			prior, e := providerAmount(c.Usage.ActualCost)
			if e != nil || prior != amount {
				return errConflict
			}
			return nil
		}
		if c.Usage.Status != "待核对" {
			return errs.Conflict(140011, "任务仍在运行，请等待结束后核对")
		}
		a.Balance -= amount
		a.Entries = append(a.Entries, entry{ID: "charge_" + c.ID, Delta: -amount, After: a.Balance, Kind: "人工结算", Reason: c.Label + "：" + strings.TrimSpace(req.Reason), Actor: actor, Created: time.Now().UTC().Format(time.RFC3339)})
		c.Usage.ActualCost = money(amount)
		c.Usage.Settled = true
		c.Usage.Status = "人工结算"
		a.Charges[c.ID] = c
		data[id] = a
		return nil
	})
	if err != nil {
		response.Error(w, err)
		return
	}
	out, err := m.svc.get(r.Context(), id)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, out)
}

// 新版任务持久化执行标记，重启中断后退费；旧版缺少结果依据的记录仍待人工核对。
func (m *Module) MarkInterrupted(ctx context.Context, resumable ...func(int64, string) bool) error {
	s := m.svc.repo.(*store)
	ids := []int64{}
	if s.pool != nil {
		rows, e := s.pool.Query(ctx, `SELECT user_id FROM wallet_accounts WHERE user_id>0`)
		if e != nil {
			return e
		}
		defer rows.Close()
		for rows.Next() {
			var id int64
			if e := rows.Scan(&id); e != nil {
				return e
			}
			ids = append(ids, id)
		}
		if e := rows.Err(); e != nil {
			return e
		}
	} else {
		for id := range s.data {
			if id > 0 {
				ids = append(ids, id)
			}
		}
	}
	for _, id := range ids {
		if e := s.transact(ctx, []int64{id}, func(data map[int64]account) error {
			a := data[id]
			for k, c := range a.Charges {
				keep := false
				for _, check := range resumable {
					if check != nil && check(id, k) {
						keep = true
						break
					}
				}
				if keep {
					continue
				}
				if c.Active && c.KeepOnInterrupt {
					c.Active = false
					if !c.Usage.Settled {
						c.Usage.Status = "待核对"
					}
					a.Charges[k] = c
				} else if c.Active {
					if err := refundCharge(&a, &c); err != nil {
						return err
					}
					a.Charges[k] = c
				} else if !c.Usage.Settled {
					c.Usage.Status = "待核对"
					a.Charges[k] = c
				}
			}
			data[id] = a
			return nil
		}); e != nil {
			return e
		}
	}
	return nil
}
