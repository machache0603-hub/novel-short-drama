package domain

import (
	"context"
	"sync/atomic"
	"time"
)

type canvasTimingKey struct{}

// CanvasRequestTiming 仅收集本次请求的数字，不进入任务、检查点或响应。
type CanvasRequestTiming struct {
	CanvasWaitNS   atomic.Int64
	WorkflowWaitNS atomic.Int64
	ReadNS         atomic.Int64
	WriteNS        atomic.Int64
	ReadCount      atomic.Int64
	WriteCount     atomic.Int64
	StateBytes     atomic.Int64
	JobCount       atomic.Int64
}

func WithCanvasRequestTiming(ctx context.Context, timing *CanvasRequestTiming) context.Context {
	return context.WithValue(ctx, canvasTimingKey{}, timing)
}

func CanvasTiming(ctx context.Context) *CanvasRequestTiming {
	timing, _ := ctx.Value(canvasTimingKey{}).(*CanvasRequestTiming)
	return timing
}

func RecordCanvasStateTiming(ctx context.Context, write bool, started time.Time, size, jobs int) {
	if timing := CanvasTiming(ctx); timing != nil {
		if write {
			timing.WriteNS.Add(int64(time.Since(started)))
			timing.WriteCount.Add(1)
		} else {
			timing.ReadNS.Add(int64(time.Since(started)))
			timing.ReadCount.Add(1)
		}
		timing.StateBytes.Store(int64(size))
		timing.JobCount.Store(int64(jobs))
	}
}
