package app

import (
	"encoding/json"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
)

// 同一夹具可注入阶段 0 冻结源码，比较真实调用的读写次数和应用耗时。
func TestCanvasRequestCostFixture(t *testing.T) {
	s, owner, token, device := canvasFixture(t, "electron")
	enableUsage(t, s)
	_, id := canvasWorkflow(t, s, owner, device)
	if _, err := s.ClaimCanvasVideo(owner, token); err != nil {
		t.Fatal(err)
	}
	s.imageDeliveryWG.Wait()
	cp := &domain.CanvasVideoCheckpoint{SchemaVersion: 1, JobID: id, Attempt: 1, Phase: "preparing", Stage: "create_intent", Submission: "none", DeadlineAt: time.Now().Add(20 * time.Minute).UnixMilli()}
	for _, operation := range []string{"changed_event", "identical_event", "active_claim"} {
		metrics := &domain.CanvasRequestTiming{}
		ctx := domain.WithCanvasRequestTiming(domain.WithCanvasAttempt(owner, 1), metrics)
		started := time.Now()
		if operation == "active_claim" {
			if _, err := s.ClaimCanvasVideo(ctx, token); err != nil {
				t.Fatal(err)
			}
		} else if err := s.UpdateCanvasVideo(ctx, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: cp}); err != nil {
			t.Fatal(err)
		}
		elapsed := time.Since(started)
		s.imageDeliveryWG.Wait()
		value := map[string]any{"operation": operation, "readCount": metrics.ReadCount.Load(), "writeCount": metrics.WriteCount.Load(), "elapsedUs": elapsed.Microseconds(), "stateBytes": metrics.StateBytes.Load(), "jobCount": metrics.JobCount.Load()}
		data, _ := json.Marshal(value)
		t.Log("CANVAS_COST_FIXTURE " + string(data))
	}
}
