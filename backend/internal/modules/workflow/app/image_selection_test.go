package app

import (
	"errors"
	"reflect"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/ctxutil"
)

func orphanImageFixture() NodeDTO {
	return NodeDTO{ID: "old", Role: roleImage, Input: "keep draft", ImageHistory: []ImageVersionDTO{{ID: "old-result", Source: "generated", Prompt: "original prompt", Attachment: AttachmentDTO{AssetID: "saved-asset", Kind: "img", Mime: "image/png"}}}}
}

func TestLateImageDeliveryCannotBreakRestoredOrSupersedingNode(t *testing.T) {
	for _, mode := range []string{"restored-empty", "new-running-empty", "different-role", "existing-selection", "new-running-with-selection", "removed"} {
		t.Run(mode, func(t *testing.T) {
			s := newTestService(t)
			ctx := testWorkflowContext()
			detail, _ := s.Create(ctx, "late delivery")
			f, _ := s.loadDefinition(ctx, detail.Workflow.ID)
			n := NodeDTO{ID: "old", Role: roleImage, Input: "new draft"}
			wantHistory := 0
			if mode == "existing-selection" || mode == "new-running-with-selection" {
				n = imageFixture()
				n.ID = "old"
				wantHistory = 3
			}
			if mode == "new-running-empty" || mode == "new-running-with-selection" {
				n.ImageGeneration = &ImageGenerationDTO{ID: "new-run", Status: "running"}
			}
			if mode == "different-role" {
				n.Role = "work"
			}
			f.Workflow.Nodes = []NodeDTO{n}
			if mode == "removed" {
				f.Workflow.Nodes = nil
			}
			if err := s.storeDefinition(ctx, f); err != nil {
				t.Fatal(err)
			}
			r := domain.ImageDelivery{ID: "late", WorkflowID: detail.Workflow.ID, NodeID: "old", Version: ImageVersionDTO{ID: "late", Source: "generated"}, Attachment: &AttachmentDTO{AssetID: "late-asset", Kind: "img"}}
			for range 2 {
				if err := s.publishImageDelivery(ctx, r); err != nil {
					t.Fatal(err)
				}
			}
			got, _ := s.loadDefinition(ctx, detail.Workflow.ID)
			if mode == "removed" {
				if len(got.Workflow.Nodes) != 0 {
					t.Fatal("deleted node revived")
				}
				return
			}
			out := got.Workflow.Nodes[0]
			if len(out.ImageHistory) != wantHistory || out.ImageCurrentID != n.ImageCurrentID || out.Input != n.Input || !reflect.DeepEqual(out.ImageGeneration, n.ImageGeneration) {
				t.Fatal("late delivery overwrote selection/runtime/draft", out)
			}
			if err := normalizeImageNodes(got.Workflow.Nodes); err != nil {
				t.Fatal("late delivery persisted invalid history", err)
			}
			if mode == "restored-empty" {
				if err := s.GenerateImage(ctx, detail.Workflow.ID, "old"); !errors.Is(err, ErrImageModelUnavailable) {
					t.Fatal("empty node blocked by stale history", err)
				}
			}
		})
	}
}

func TestOrphanSelectionRecoveryIsNarrowAndReadOnlySafe(t *testing.T) {
	for _, mode := range []string{"recover", "ambiguous", "explicit-missing", "new-runtime", "invalid-asset", "upload", "readonly"} {
		t.Run(mode, func(t *testing.T) {
			s := newTestService(t)
			ctx := testWorkflowContext()
			detail, _ := s.Create(ctx, "repair")
			n := orphanImageFixture()
			switch mode {
			case "ambiguous":
				other := n.ImageHistory[0]
				other.ID = "other"
				n.ImageHistory = append(n.ImageHistory, other)
			case "explicit-missing":
				n.ImageCurrentID = "missing"
			case "new-runtime":
				n.ImageGeneration = &ImageGenerationDTO{ID: "new-run", Status: "running"}
			case "invalid-asset":
				n.ImageHistory[0].Attachment.AssetID = ""
			case "upload":
				n.ImageHistory[0].Source = "upload"
			}
			f, _ := s.loadDefinition(ctx, detail.Workflow.ID)
			f.Workflow.Nodes = []NodeDTO{n}
			if err := s.storeDefinition(ctx, f); err != nil {
				t.Fatal(err)
			}
			readCtx := ctx
			if mode == "readonly" {
				readCtx = ctxutil.WithReadOnly(ctx, true)
			}
			out, err := s.GetCanvas(readCtx, detail.Workflow.ID)
			if err != nil {
				t.Fatal(err)
			}
			stored, _ := s.loadDefinition(ctx, detail.Workflow.ID)
			if mode == "recover" || mode == "readonly" {
				if out.Workflow.Nodes[0].ImageCurrentID != "old-result" || len(out.Workflow.Nodes[0].Attachments) != 1 {
					t.Fatal("not repaired")
				}
				if mode == "recover" && stored.Workflow.Nodes[0].ImageCurrentID != "old-result" {
					t.Fatal("not persisted")
				}
				if mode == "readonly" && !reflect.DeepEqual(stored.Workflow.Nodes[0], n) {
					t.Fatal("readonly view mutated data")
				}
				if repairOrphanedImageSelections(out.Workflow.Nodes) {
					t.Fatal("repair not idempotent")
				}
			} else if !reflect.DeepEqual(stored.Workflow.Nodes[0], n) {
				t.Fatal("ambiguous/user selection changed")
			}
		})
	}
}

func TestRecoveredOrphanDoesNotBlockAnotherImageSubmission(t *testing.T) {
	s, captured := parameterImageService(t, imagegen.ProtocolTasks, "gpt-image-2")
	ctx := testWorkflowContext()
	detail, _ := s.Create(ctx, "other image")
	f, _ := s.loadDefinition(ctx, detail.Workflow.ID)
	f.Workflow.Nodes = []NodeDTO{orphanImageFixture(), {ID: "new", Role: roleImage, Model: "route-image:gpt-image-2", Input: "local fake generation", Image: &ImageConfigDTO{AspectRatio: "16:9", Resolution: "2K"}}}
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	if err := s.GenerateImage(ctx, detail.Workflow.ID, "new"); err != nil {
		t.Fatal(err)
	}
	select {
	case <-captured:
	case <-time.After(2 * time.Second):
		t.Fatal("unrelated node did not reach fake provider")
	}
	_ = waitReferenceContractGeneration(t, s, detail.Workflow.ID, "new")
	got, _ := s.loadDefinition(ctx, detail.Workflow.ID)
	if got.Workflow.Nodes[0].ImageCurrentID != "old-result" || got.Workflow.Nodes[0].ImageHistory[0].Prompt != "original prompt" {
		t.Fatal("repair lost original result")
	}
}

func TestEmptyAutosaveRetainsValidSelectionAfterServerHistoryMerge(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	detail, _ := s.Create(ctx, "empty autosave")
	n := imageFixture()
	n.ImageHistory[0].Source = "generated"
	f, _ := s.loadDefinition(ctx, detail.Workflow.ID)
	f.Workflow.Nodes = []NodeDTO{n}
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "empty autosave", Nodes: []NodeDTO{{ID: n.ID, Role: roleImage, Input: "new draft"}}}); err != nil {
		t.Fatal(err)
	}
	got, _ := s.loadDefinition(ctx, detail.Workflow.ID)
	out := got.Workflow.Nodes[0]
	if out.ImageCurrentID != "v2" || len(out.ImageHistory) != 2 || out.Attachments[0].AssetID != "b" || out.Input != "new draft" {
		t.Fatal("merge left invalid selection or changed draft", out)
	}
	invalid := out
	invalid.ImageCurrentID = "missing"
	if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "bad", Nodes: []NodeDTO{invalid}}); !errors.Is(err, ErrInvalidImage) {
		t.Fatal("accepted invalid client selection", err)
	}
}
