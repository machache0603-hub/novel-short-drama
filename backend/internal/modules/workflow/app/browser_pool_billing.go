package app

import (
	"context"
	"errors"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/meter"
)

func (s *service) reserveBrowserPoolBilling(ctx context.Context, j *domain.BrowserVideoJob) error {
	if !j.Pool || j.Billing == nil || j.Billing.Ready {
		return nil
	}
	if j.OwnerID <= 0 {
		return poolOwnerError()
	}
	b, ok := s.billing.(interface {
		EnsureQuoted(context.Context, int64, string, string, meter.Usage) (meter.Usage, error)
	})
	if !ok {
		return browserError("网站账号池计费暂不可用")
	}
	p := modelPrice{Mode: "per_request", UnitPrice: j.Billing.Price}
	quote := p.Receipt(meter.Usage{Status: "pending"})
	u, err := b.EnsureQuoted(ctx, j.OwnerID, j.ID, j.Title, quote)
	if err != nil {
		return err
	}
	j.Billing.Ready, j.Billing.Usage = true, &u
	st := j.Run.States[j.NodeID]
	st.Usage = &u
	j.Run.States[j.NodeID] = st
	return nil
}

func (s *service) failPoolBilling(j *domain.BrowserVideoJob) {
	j.Phase, j.ErrorCode, j.Run.Status, j.Run.FinishedAt = "failed", "pool_billing", "failed", nowStr()
	j.Revision++
	st := j.Run.States[j.NodeID]
	st.Status, st.Error, st.VideoProgress, st.Queue = "failed", browserMessages[j.ErrorCode], nil, nil
	j.Run.States[j.NodeID] = st
}

// 成片保存后按任务最初报价结算；失败/停止释放预占。失败的账务保存阻止发布，恢复只结算原任务。
func (s *service) finishBrowserPoolBilling(ctx context.Context, j *domain.BrowserVideoJob) error {
	if !j.Pool || j.Billing == nil || j.Billing.Finalized {
		return nil
	}
	if s.billing == nil {
		return browserError("网站账号池计费暂不可用")
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	var usage meter.Usage
	var err error
	if j.Phase == "done" {
		price := modelPrice{Mode: "per_request", UnitPrice: j.Billing.Price}
		usage = price.Receipt(meter.Usage{Status: "succeeded"})
		if err = s.billing.Observe(ctx, j.OwnerID, j.ID, usage); err != nil {
			return err
		}
		if err = s.billing.Finish(ctx, j.OwnerID, j.ID); err != nil {
			return err
		}
	} else {
		usage, err = s.billing.Refund(ctx, j.OwnerID, j.ID)
		if err != nil {
			var e *errs.Error
			if j.Billing.Ready || !errors.As(err, &e) || e.Code != 140010 {
				return err
			}
			usage = meter.Usage{Status: "not_billed", Settled: true, ActualCost: "0", PricingMode: "per_request", UnitPrice: j.Billing.Price, CostSource: "configured_price"}
		}
	}
	j.Billing.Usage, j.Billing.Finalized = &usage, true
	st := j.Run.States[j.NodeID]
	st.Usage = &usage
	j.Run.States[j.NodeID] = st
	return nil
}

// 启动后及运行期间修复账务/发布，不触碰网页，不重新提交生成。
func (s *service) repairBrowserPool(ctx context.Context) error {
	s.browserMu.Lock()
	state, err := s.browserVideos.Load(ctx, 0)
	s.browserMu.Unlock()
	if err != nil {
		return err
	}
	for _, old := range state.Jobs {
		if old.OwnerID <= 0 || old.Billing == nil || old.Published || !browserTerminal(old) && old.Billing.Ready {
			continue
		}
		ownerCtx := ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: old.OwnerID})
		unlock := s.lockWorkflow(ownerCtx, old.WorkflowID)
		s.browserMu.Lock()
		latest, e := s.browserVideos.Load(ctx, 0)
		if e == nil {
			i := browserJobIndex(latest, old.ID, "")
			if i >= 0 {
				j := &latest.Jobs[i]
				if !browserTerminal(*j) && j.Billing != nil && !j.Billing.Ready {
					if e = s.reserveBrowserPoolBilling(ownerCtx, j); e != nil {
						var business *errs.Error
						if errors.As(e, &business) && business.Code == 140002 {
							s.failPoolBilling(j)
							e = nil
						}
					}
				}
				if e == nil {
					e = s.saveBrowserState(ownerCtx, 0, latest)
				}
				if e == nil && browserTerminal(*j) && !j.Published {
					e = s.publishBrowserVideo(ownerCtx, j)
					if e == nil {
						e = s.saveBrowserState(ownerCtx, 0, latest)
					}
				}
			}
		}
		s.browserMu.Unlock()
		unlock()
		if e != nil {
			return e
		}
	}
	return nil
}

func (s *service) resumeBrowserPool() {
	if s.browserVideos == nil {
		return
	}
	s.startImageBackground(func() {
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()
		for {
			ctx, cancel := context.WithTimeout(s.imageDeliveryCtx, 20*time.Second)
			err := s.repairBrowserPool(ctx)
			if err == nil {
				err = s.reconcileBrowserUsage(ctx)
			}
			cancel()
			if err != nil && s.logger != nil {
				s.logger.Error("网站账号池状态恢复失败，将继续重试", "error", err)
			}
			select {
			case <-s.imageDeliveryCtx.Done():
				return
			case <-ticker.C:
			}
		}
	})
}
