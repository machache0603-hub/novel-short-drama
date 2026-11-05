package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/execution"
	"context"
	"testing"
	"testing/synctest"
)

func TestQueueRunIncrementalUpdatesAndImageProjection(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := newTestService(t)
		s.slots = newExecutionSlots(RunLimitsDTO{PerUser: 1, PerProvider: 1})
		r := &liveRun{id: "run", wfID: "wf", ownerID: 1, status: "running", states: map[string]*NodeRunDTO{"video": {Status: "queued"}}}
		s.runs[r.id] = r
		hold, _ := s.slots.Acquire(context.Background(), 1, "p")
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		videoCtx := withRunQueue(ctx, r, "video")
		go func() {
			release, err := s.slots.Acquire(videoCtx, 1, "p")
			if err == nil {
				release()
			}
		}()
		synctest.Wait()
		before, err := s.RunUpdates(testWorkflowContext(), "wf", "run", 0, 0)
		if err != nil || before.States["video"].Queue == nil || before.States["video"].Queue.Position != 1 {
			t.Fatalf("missing run queue: %+v %v", before, err)
		}
		imageCtx := s.withImageQueue(ctx, "img")
		go func() {
			release, err := s.slots.Acquire(imageCtx, 1, "p")
			if err == nil {
				release()
			}
		}()
		synctest.Wait()
		after, err := s.RunUpdates(testWorkflowContext(), "wf", "run", before.Version, before.LogOffset)
		if err != nil || after.States["video"].Queue == nil || after.States["video"].Queue.Total != 2 {
			t.Fatal("queue-only change missing from incremental poll", after, err)
		}
		if before.States["video"].Queue.Total != 1 {
			t.Fatal("previous snapshot mutated")
		}
		node := NodeDTO{ImageGeneration: &ImageGenerationDTO{ID: "img", Status: "running"}}
		projected := s.projectImageQueue(node)
		if projected.ImageGeneration.Queue == nil || *projected.ImageGeneration.Queue != (domain.QueueStatusDTO{Position: 2, Total: 2}) || node.ImageGeneration.Queue != nil {
			t.Fatal("image queue missing or persisted into definition")
		}
		other := s.projectImageQueue(NodeDTO{ImageGeneration: &ImageGenerationDTO{ID: "different", Status: "running"}})
		if other.ImageGeneration.Queue != nil {
			t.Fatal("queue leaked across generations")
		}
		cancel()
		synctest.Wait()
		hold()
		if r.states["video"].Queue != nil || s.projectImageQueue(node).ImageGeneration.Queue != nil {
			t.Fatal("cancellation left queue numbers")
		}
	})
}

func TestQueueIgnoresTerminalImageAndRun(t *testing.T) {
	s := newTestService(t)
	s.imageQueue.Store("img", domain.QueueStatusDTO{Position: 1, Total: 3})
	for _, st := range []ImageGenerationDTO{{ID: "img", Status: "failed"}, {ID: "img", Status: "succeeded"}, {ID: "img", Status: "running", Paused: true}} {
		if s.projectImageQueue(NodeDTO{ImageGeneration: &st}).ImageGeneration.Queue != nil {
			t.Fatal("stale image rank shown")
		}
	}
	r := &liveRun{status: "done", states: map[string]*NodeRunDTO{"v": {Status: "done"}}}
	ctx := withRunQueue(context.Background(), r, "v")
	slots := execution.NewSlots(execution.Limits{PerUser: 1, PerProvider: 1})
	release, err := slots.Acquire(ctx, 1, "")
	if err != nil {
		t.Fatal(err)
	}
	release()
	if r.version != 0 || r.states["v"].Queue != nil {
		t.Fatal("terminal run changed")
	}
}
