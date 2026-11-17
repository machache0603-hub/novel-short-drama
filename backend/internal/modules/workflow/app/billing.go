package app

import (
	"backend/internal/pkg/meter"
	"context"
	"time"
)

// finishGenerationBilling 在任务的最终结果确定后结算；取消/超时不能取消退款。
func (s *service) finishGenerationBilling(ctx context.Context, userID int64, id string, usage *meter.Usage, failed bool) *meter.Usage {
	if s.billing == nil {
		return usage
	}
	if failed && usage != nil && usage.Billing != nil && usage.Billing.Quote != nil && !usage.Billing.Quote.Version.Legacy {
		plan := usage.Billing.Quote.Version
		if usage.Status == "succeeded" || usage.Status == "succeeded_storage_failed" {
			copy := *usage
			copy.Status = "succeeded_storage_failed"
			copy = (modelPrice{Plan: &plan}).Receipt(copy)
			usage = &copy
			failed = plan.Policy.StorageFailure == "refund"
		} else if usage.Status != "failed" && usage.Status != "expired" && usage.Status != "cancelled" {
			failed = false
		}
	}
	finishCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	var err error
	for attempt := 0; attempt < 3; attempt++ {
		if failed {
			var receipt meter.Usage
			receipt, err = s.billing.Refund(finishCtx, userID, id)
			if err == nil {
				return s.committedBillingUsage(finishCtx, userID, id, &receipt)
			}
		} else {
			err = s.billing.Finish(finishCtx, userID, id)
			if err == nil {
				break
			}
		}
		if finishCtx.Err() != nil {
			break
		}
		if attempt < 2 {
			select {
			case <-time.After(time.Duration(attempt+1) * 100 * time.Millisecond):
			case <-finishCtx.Done():
			}
		}
	}
	if usage == nil {
		usage = &meter.Usage{}
	} else {
		copy := *usage
		usage = &copy
	}
	if err != nil {
		s.logger.Error("保存生成任务结算失败", "generationID", id, "refund", failed, "error", err)
		if failed {
			usage.Status = "退款待处理"
			return usage
		}
	}
	if !usage.Settled {
		usage.Status = "待核对"
	}
	return s.committedBillingUsage(finishCtx, userID, id, usage)
}

func (s *service) committedBillingUsage(ctx context.Context, userID int64, id string, usage *meter.Usage) *meter.Usage {
	reader, ok := s.billing.(interface {
		Receipt(context.Context, int64, string) (meter.Usage, error)
	})
	if !ok {
		return usage
	}
	committed, err := reader.Receipt(ctx, userID, id)
	if err != nil {
		if usage != nil {
			copy := *usage
			copy.Settled = false
			copy.Status = "待核对"
			return &copy
		}
		return usage
	}
	merged := meter.Usage{}
	if usage != nil {
		merged = *usage
	}
	merged.CopyPricing(committed)
	merged.Settled, merged.ActualCost, merged.RefundedCost = committed.Settled, committed.ActualCost, committed.RefundedCost
	merged.EstimatedCost = committed.EstimatedCost
	if committed.Billing != nil {
		merged.Billing = committed.Billing
	}
	if committed.Status != "" {
		merged.Status = committed.Status
	}
	return &merged
}
