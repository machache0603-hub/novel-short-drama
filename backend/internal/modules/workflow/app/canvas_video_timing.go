package app

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"backend/internal/modules/workflow/domain"
)

// 只采集服务端处理耗时；网络传输另与 nginx request_time 对照。
func (s *service) traceCanvasRequest(ctx context.Context, operation string) (context.Context, func()) {
	if domain.CanvasTiming(ctx) != nil {
		return ctx, func() {}
	}
	timing := &domain.CanvasRequestTiming{}
	ctx = domain.WithCanvasRequestTiming(ctx, timing)
	started := time.Now()
	return ctx, func() {
		elapsed := time.Since(started)
		if s.logger == nil || elapsed <= 200*time.Millisecond && s.canvasTimingSequence.Add(1)%16 != 0 {
			return
		}
		s.logger.LogAttrs(ctx, slog.LevelInfo, "canvas_worker_timing",
			slog.String("operation", operation),
			slog.Int64("canvas_wait_ms", timing.CanvasWaitNS.Load()/int64(time.Millisecond)),
			slog.Int64("workflow_wait_ms", timing.WorkflowWaitNS.Load()/int64(time.Millisecond)),
			slog.Int64("read_ms", timing.ReadNS.Load()/int64(time.Millisecond)),
			slog.Int64("write_ms", timing.WriteNS.Load()/int64(time.Millisecond)),
			slog.Int64("total_ms", elapsed.Milliseconds()),
			slog.Int64("read_count", timing.ReadCount.Load()),
			slog.Int64("write_count", timing.WriteCount.Load()),
			slog.Int64("state_bytes", timing.StateBytes.Load()),
			slog.Int64("job_count", timing.JobCount.Load()))
	}
}

func (s *service) lockCanvasTimed(ctx context.Context, mu *sync.Mutex) {
	started := time.Now()
	mu.Lock()
	if timing := domain.CanvasTiming(ctx); timing != nil {
		timing.CanvasWaitNS.Add(int64(time.Since(started)))
	}
}

func (s *service) lockCanvasWorkflowTimed(ctx context.Context, id string) func() {
	started := time.Now()
	unlock := s.lockWorkflow(ctx, id)
	if timing := domain.CanvasTiming(ctx); timing != nil {
		timing.WorkflowWaitNS.Add(int64(time.Since(started)))
	}
	return unlock
}
