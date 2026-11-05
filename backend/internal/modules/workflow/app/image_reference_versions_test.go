package app

import (
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"testing"
	"time"
)

func TestConnectedImageUsesSelectedGeneratedVersionAfterReload(t *testing.T) {
	for _, selected := range []int{0, 1, 2} {
		for _, projection := range []string{"saved", "stale", "missing"} {
			t.Run(fmt.Sprintf("version-%d/%s", selected+1, projection), func(t *testing.T) {
				s, captured := parameterImageService(t, imagegen.ProtocolTasks, "gpt-image-2")
				assets := newReferenceContractAssets(t)
				s.assets = assets
				ctx := testWorkflowContext()
				detail, err := s.Create(ctx, "selected connected image")
				if err != nil {
					t.Fatal(err)
				}
				ids := []string{"connected-old", "connected-current", "own"}
				source := NodeDTO{ID: "source", Role: roleImage, Title: "Source",
					ImageCurrentID: "v3", Attachments: []AttachmentDTO{referenceAttachment(ids[2])},
					ImageGeneration: &ImageGenerationDTO{ID: "v3", Status: "succeeded", ResultAssetID: ids[2]}}
				for i, id := range ids {
					source.ImageHistory = append(source.ImageHistory, ImageVersionDTO{
						ID: fmt.Sprintf("v%d", i+1), Source: "generated", Attachment: referenceAttachment(id),
						Prompt: "original prompt", References: []AttachmentDTO{referenceAttachment("unconnected")},
					})
				}
				prompt := "修复{{图片:source:旧文件名.png}}，保留{{参考图:connected-old}}的主体"
				target := NodeDTO{ID: "target", Role: roleImage, Model: "route-image:gpt-image-2",
					Image: &ImageConfigDTO{Prompt: &prompt}, Attachments: []AttachmentDTO{referenceAttachment("current-output")}}
				request := SaveReq{Name: "selected connected image", Nodes: []NodeDTO{source, target}, Edges: []EdgeDTO{{From: source.ID, To: target.ID}}}
				if err := s.Save(ctx, detail.Workflow.ID, request); err != nil {
					t.Fatal(err)
				}
				// Selecting any of the three completed versions must override the
				// previous projection, including when selecting an earlier result.
				request.Nodes[0].ImageCurrentID = source.ImageHistory[selected].ID
				if err := s.Save(ctx, detail.Workflow.ID, request); err != nil {
					t.Fatal(err)
				}
				stored, err := s.loadDefinition(ctx, detail.Workflow.ID)
				if err != nil {
					t.Fatal(err)
				}
				wantID := ids[selected]
				if stored.Workflow.Nodes[0].Attachments[0].AssetID != wantID {
					t.Fatal("save did not persist the selected image")
				}
				historyBefore, _ := json.Marshal(stored.Workflow.Nodes[0].ImageHistory)
				// Reproduce legacy/imported definitions whose attachment projection
				// was not updated with ImageCurrentID. Generation must repair its
				// input view without changing the historical reference snapshots.
				if projection != "saved" {
					stored.Workflow.Nodes[0].Attachments = nil
					if projection == "stale" {
						stored.Workflow.Nodes[0].Attachments = []AttachmentDTO{referenceAttachment(ids[(selected+1)%len(ids)])}
					}
					if err := s.storeDefinition(ctx, stored); err != nil {
						t.Fatal(err)
					}
				}
				if err := s.GenerateImage(ctx, detail.Workflow.ID, target.ID); err != nil {
					t.Fatal(err)
				}
				select {
				case submitted := <-captured:
					if len(submitted.References) != 1 || !bytes.Equal(submitted.References[0].Data, assets.files[wantID]) || submitted.Prompt != "修复第1张参考图，保留第1张参考图的主体" {
						t.Fatalf("selected version did not reach the provider: prompt=%q count=%d", submitted.Prompt, len(submitted.References))
					}
				case <-time.After(2 * time.Second):
					t.Fatal("request not submitted")
				}
				// Validate before accepting, then read the same selected asset after
				// queue admission; waiting tasks do not retain full image buffers.
				if !reflect.DeepEqual(assets.readIDs, []string{wantID, wantID}) {
					t.Fatalf("read unselected history, old output, or historical references: %v", assets.readIDs)
				}
				result := waitReferenceContractGeneration(t, s, detail.Workflow.ID, target.ID)
				version := result.ImageHistory[len(result.ImageHistory)-1]
				if len(version.References) != 1 || version.References[0].AssetID != wantID {
					t.Fatal("generated version did not retain the submitted reference")
				}
				after, err := s.loadDefinition(ctx, detail.Workflow.ID)
				if err != nil {
					t.Fatal(err)
				}
				historyAfter, _ := json.Marshal(after.Workflow.Nodes[0].ImageHistory)
				if !bytes.Equal(historyBefore, historyAfter) {
					t.Fatal("source version snapshots were rewritten")
				}
			})
		}
	}
}

func TestConnectedImageInvalidSelectedVersionRejectsBeforeBilling(t *testing.T) {
	s, captured := parameterImageService(t, imagegen.ProtocolTasks, "gpt-image-2")
	s.assets = newReferenceContractAssets(t)
	billing := &recordingBilling{completed: make(chan billingCompletion, 1)}
	s.billing = billing
	ctx := testWorkflowContext()
	detail, err := s.Create(ctx, "invalid selected version")
	if err != nil {
		t.Fatal(err)
	}
	prompt := "修复参考图片"
	source := imageFixture()
	source.ImageCurrentID = "missing"
	detail.Workflow.Nodes = []NodeDTO{source, {ID: "target", Role: roleImage, Model: "route-image:gpt-image-2", Image: &ImageConfigDTO{Prompt: &prompt}}}
	detail.Workflow.Edges = []EdgeDTO{{From: source.ID, To: "target"}}
	stored, err := s.loadDefinition(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	stored.Workflow = detail.Workflow
	if err := s.storeDefinition(ctx, stored); err != nil {
		t.Fatal(err)
	}
	if err := s.GenerateImage(ctx, detail.Workflow.ID, "target"); !errors.Is(err, ErrInvalidImage) {
		t.Fatalf("invalid selected version should not fall back to another image: %v", err)
	}
	if billing.begun != "" || len(captured) != 0 {
		t.Fatal("invalid selected version was charged or submitted")
	}
}
