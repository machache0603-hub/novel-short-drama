package app

import (
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/meter"
	"context"
	"testing"
	"time"
)

func assertPublishedImageProgress(t *testing.T, n NodeDTO) {
	t.Helper()
	s := n.ImageGeneration
	if s == nil || s.Status != "succeeded" || s.Progress != 100 || s.ProgressKind != "stage" || s.Phase != "completed" || s.ResultAssetID == "" || s.Notice != "" {
		t.Fatalf("missing published progress: %+v", s)
	}
	if n.ImageCurrentID != s.ID || len(n.Attachments) != 1 || n.Attachments[0].AssetID != s.ResultAssetID {
		t.Fatalf("completed before canvas selected new asset: %+v", n)
	}
	for _, version := range n.ImageHistory {
		if version.ID == s.ID && version.Attachment.AssetID == s.ResultAssetID {
			return
		}
	}
	t.Fatal("completed result missing from history")
}

func TestImageProgressDoesNotInventIntermediateOrCompletedMilestones(t *testing.T) {
	state := &ImageGenerationDTO{ID: "img_1", Status: "running", Phase: "saving", Notice: "old delivery notice"}
	if advanceImagePhase(state, "submitting") || state.Phase != "saving" {
		t.Fatal("legacy delivery progress moved backwards")
	}
	if !advanceImagePhase(state, "saving") || state.Progress != 90 || state.ProgressKind != "stage" || state.Notice != "" {
		t.Fatal("legacy milestone was not normalized")
	}
	if advanceImagePhase(state, "completed") || advanceImagePhase(state, "unknown") || state.Progress == 100 {
		t.Fatal("presentation-only update completed a task")
	}
	state.Status = "succeeded"
	if advanceImagePhase(state, "publishing") {
		t.Fatal("terminal task was downgraded")
	}
}

type stagedImageGenerator struct {
	ready chan struct{}
	next  chan struct{}
}

func (g stagedImageGenerator) Generate(ctx context.Context, _ imagegen.RequestDTO) (imagegen.MediaDTO, error) {
	for _, status := range []string{"", "running"} {
		if status != "" {
			if err := meter.Observe(ctx, meter.Usage{TaskID: "imgtask_progress", Status: status}); err != nil {
				return imagegen.MediaDTO{}, err
			}
		}
		g.ready <- struct{}{}
		select {
		case <-g.next:
		case <-ctx.Done():
			return imagegen.MediaDTO{}, ctx.Err()
		}
	}
	return imagegen.MediaDTO{Name: "original.png", Mime: "image/png", Data: []byte("original")}, nil
}

func TestImageProgressFollowsAcceptedProviderStateAndPersistsWithResult(t *testing.T) {
	s := deliveryService(t)
	ctx := testWorkflowContext()
	g := stagedImageGenerator{ready: make(chan struct{}, 2), next: make(chan struct{})}
	t.Cleanup(func() { close(g.next) })
	s.imageFactory = func(string, string) (imagegen.Generator, error) { return g, nil }
	wf, _ := s.Create(ctx, "progress")
	prompt := "生成图片"
	n := NodeDTO{ID: "image", Role: roleImage, IO: true, Model: "route-image:gpt-image-2", Image: &ImageConfigDTO{Prompt: &prompt}}
	if err := s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "progress", Nodes: []NodeDTO{n}}); err != nil {
		t.Fatal(err)
	}
	if err := s.GenerateImage(ctx, wf.Workflow.ID, n.ID); err != nil {
		t.Fatal(err)
	}
	for _, progress := range []int{10, 30} {
		select {
		case <-g.ready:
		case <-time.After(3 * time.Second):
			t.Fatal("provider did not enter expected stage")
		}
		state, err := s.ImageGeneration(ctx, wf.Workflow.ID, n.ID)
		if err != nil || state.ImageGeneration.Status != "running" || state.ImageGeneration.Progress != progress || state.ImageGeneration.ProgressKind != "stage" || state.ImageGeneration.ResultAssetID != "" {
			t.Fatalf("wrong provider milestone: %+v %v", state.ImageGeneration, err)
		}
		g.next <- struct{}{}
	}
	result := waitDelivered(t, s, wf.Workflow.ID, n.ID)
	assertPublishedImageProgress(t, result)
	// A stale canvas autosave cannot forge 100% or swap the completed asset.
	n.ImageGeneration = &ImageGenerationDTO{ID: result.ImageGeneration.ID, Status: "succeeded", Progress: 100, ResultAssetID: "forged"}
	if err := s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "stale", Nodes: []NodeDTO{n}}); err != nil {
		t.Fatal(err)
	}
	saved, err := s.ImageGeneration(ctx, wf.Workflow.ID, n.ID)
	if err != nil {
		t.Fatal(err)
	}
	assertPublishedImageProgress(t, saved)
}
