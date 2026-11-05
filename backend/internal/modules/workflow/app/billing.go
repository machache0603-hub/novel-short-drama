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
	finishCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	var err error
	for attempt := 0; attempt < 3; attempt++ {
		if failed {
			var receipt meter.Usage
			receipt, err = s.billing.Refund(finishCtx, userID, id)
			if err == nil {
				return &receipt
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
	return usage
}
