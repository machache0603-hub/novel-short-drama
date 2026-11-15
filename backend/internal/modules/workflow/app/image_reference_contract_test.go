package app

import (
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/ctxutil"
	"bytes"
	"context"
	"errors"
	"image"
	"image/color"
	"image/png"
	"reflect"
	"testing"
	"time"
)

type referenceContractAssets struct {
	ownerID int64
	files   map[string][]byte
	readIDs []string
}

func (a *referenceContractAssets) ReadAsset(ctx context.Context, id string) (AssetFile, error) {
	a.readIDs = append(a.readIDs, id)
	u, ok := ctxutil.CurrentUser(ctx)
	data, found := a.files[id]
	if !ok || u.ID != a.ownerID || !found {
		return AssetFile{}, errors.New("asset not accessible")
	}
	return AssetFile{Name: id + ".png", Mime: "image/png", Data: append([]byte{}, data...)}, nil
}

func newReferenceContractAssets(t *testing.T) *referenceContractAssets {
	t.Helper()
	u, _ := ctxutil.CurrentUser(testWorkflowContext())
	a := &referenceContractAssets{ownerID: u.ID, files: map[string][]byte{}}
	for i, id := range []string{"own", "connected-current", "connected-old", "current-output", "unconnected"} {
		img := image.NewRGBA(image.Rect(0, 0, 4, 3))
		img.SetRGBA(i%4, 1, color.RGBA{R: uint8(40 * i), G: 200, A: 255})
		var encoded bytes.Buffer
		if err := png.Encode(&encoded, img); err != nil {
			t.Fatal(err)
		}
		a.files[id] = encoded.Bytes()
	}
	return a
}

func referenceAttachment(id string) AttachmentDTO {
	return AttachmentDTO{AssetID: id, Name: id + ".png", Kind: "img", Mime: "image/png"}
}

func waitReferenceContractGeneration(t *testing.T, s *service, wfID, nodeID string) NodeDTO {
	t.Helper()
	for deadline := time.Now().Add(2 * time.Second); time.Now().Before(deadline); {
		node, err := s.ImageGeneration(testWorkflowContext(), wfID, nodeID)
		if err != nil {
			t.Fatal(err)
		}
		if node.ImageGeneration != nil && node.ImageGeneration.Status != "running" {
			if node.ImageGeneration.Status != "succeeded" {
				t.Fatalf("generation failed: %+v", node.ImageGeneration)
			}
			return node
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("generation did not complete")
	return NodeDTO{}
}

func TestImageReferenceSelectionSurvivesSaveRoutingAndHistory(t *testing.T) {
	for _, model := range []string{"gpt-image-2", "b/gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst"} {
		for _, kind := range []string{"text", "single-without-mention", "multi-with-mentions"} {
			t.Run(model+"/"+kind, func(t *testing.T) {
				s, captured := parameterImageService(t, imagegen.ProtocolTasks, model)
				assets := newReferenceContractAssets(t)
				s.assets = assets
				ctx := testWorkflowContext()
				wf, err := s.Create(ctx, "reference contract")
				if err != nil {
					t.Fatal(err)
				}
				prompt := "保留主体"
				n := NodeDTO{ID: "image", Role: roleImage, Title: "生成图", Model: "route-image:" + model,
					Attachments:    []AttachmentDTO{referenceAttachment("current-output")},
					ImageCurrentID: "previous-output",
					ImageHistory:   []ImageVersionDTO{{ID: "previous-output", Source: "upload", Attachment: referenceAttachment("current-output")}},
					Image:          &ImageConfigDTO{Prompt: &prompt}}
				source := NodeDTO{ID: "source", Role: roleImage, Title: "来源图", ImageDisplayOnly: true,
					Attachments:    []AttachmentDTO{referenceAttachment("connected-old")},
					ImageCurrentID: "current",
					ImageHistory: []ImageVersionDTO{
						{ID: "old", Source: "upload", Attachment: referenceAttachment("connected-old")},
						{ID: "current", Source: "upload", Attachment: referenceAttachment("connected-current")},
					}}
				unconnected := NodeDTO{ID: "unconnected", Role: roleImage, ImageDisplayOnly: true, Attachments: []AttachmentDTO{referenceAttachment("unconnected")}}
				var edges []EdgeDTO
				wantIDs := []string{}
				if kind != "text" {
					n.Image.References = []AttachmentDTO{referenceAttachment("own")}
					wantIDs = append(wantIDs, "own")
				}
				wantPrompt := prompt
				if kind == "multi-with-mentions" {
					// Duplicate explicit/direct entries still produce one original
					// per asset, in explicit-first and then connection order.
					n.Image.References = append(n.Image.References, referenceAttachment("own"))
					edges = append(edges, EdgeDTO{From: source.ID, To: n.ID})
					prompt = "把{{参考图:own}}融入{{图片:source:旧名字.png}}"
					wantPrompt = "把第1张参考图融入第2张参考图"
					wantIDs = append(wantIDs, "connected-current")
				}
				if err := s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "reference contract", Nodes: []NodeDTO{source, unconnected, n}, Edges: edges}); err != nil {
					t.Fatal(err)
				}
				before, err := s.Get(ctx, wf.Workflow.ID)
				if err != nil {
					t.Fatal(err)
				}
				for _, saved := range before.Workflow.Nodes {
					if saved.ID == n.ID && !reflect.DeepEqual(saved.Image.References, n.Image.References) {
						t.Fatal("save removed explicit references")
					}
				}
				if err := s.GenerateImage(ctx, wf.Workflow.ID, n.ID); err != nil {
					t.Fatal(err)
				}
				select {
				case request := <-captured:
					if request.Model != model || request.Prompt != wantPrompt || len(request.References) != len(wantIDs) {
						t.Fatalf("route changed image input: model=%s prompt=%s count=%d", request.Model, request.Prompt, len(request.References))
					}
					for i, id := range wantIDs {
						ref := request.References[i]
						wantName := id + ".png"
						if id == "connected-current" {
							wantName = source.Title + ".png"
						}
						if ref.Name != wantName || ref.Mime != "image/png" || !bytes.Equal(ref.Data, assets.files[id]) {
							t.Fatalf("wrong original or order at position %d", i)
						}
					}
				case <-time.After(2 * time.Second):
					t.Fatal("request not submitted")
				}
				if len(assets.readIDs) != 2*len(wantIDs) {
					t.Fatalf("read wrong reference assets: %v", assets.readIDs)
				}
				for i, id := range assets.readIDs {
					if id != wantIDs[i%len(wantIDs)] {
						t.Fatalf("read order %v, want %v", assets.readIDs, wantIDs)
					}
				}
				result := waitReferenceContractGeneration(t, s, wf.Workflow.ID, n.ID)
				snapshot := result.ImageHistory[len(result.ImageHistory)-1]
				if len(snapshot.References) != len(wantIDs) {
					t.Fatalf("history lost submitted reference snapshot: %+v", snapshot.References)
				}
				for i, id := range wantIDs {
					if snapshot.References[i].AssetID != id {
						t.Fatal("history reference order differs from submitted order")
					}
				}
			})
		}
	}
}

func TestImageReferenceAccessFailureNeverSubmitsOrCharges(t *testing.T) {
	for _, kind := range []string{"explicit", "connected", "missing-mention"} {
		t.Run(kind, func(t *testing.T) {
			s, captured := parameterImageService(t, imagegen.ProtocolTasks, "gpt-image-2")
			s.assets = newReferenceContractAssets(t)
			billing := &recordingBilling{completed: make(chan billingCompletion, 1)}
			s.billing = billing
			ctx := testWorkflowContext()
			wf, err := s.Create(ctx, "reference access")
			if err != nil {
				t.Fatal(err)
			}
			prompt := "生成图片"
			n := NodeDTO{ID: "target", Role: roleImage, Model: "route-image:gpt-image-2", Image: &ImageConfigDTO{Prompt: &prompt}}
			source := NodeDTO{ID: "source", Role: roleImage, ImageDisplayOnly: true, Attachments: []AttachmentDTO{referenceAttachment("foreign-private-asset")}}
			var edges []EdgeDTO
			switch kind {
			case "explicit":
				n.Image.References = source.Attachments
			case "connected":
				edges = []EdgeDTO{{From: source.ID, To: n.ID}}
			case "missing-mention":
				prompt = "{{参考图:foreign-private-asset}}"
			}
			if err := s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "reference access", Nodes: []NodeDTO{source, n}, Edges: edges}); err != nil {
				t.Fatal(err)
			}
			if err := s.GenerateImage(ctx, wf.Workflow.ID, n.ID); err == nil {
				t.Fatal("inaccessible or missing reference accepted")
			}
			stored, _ := s.ImageGeneration(ctx, wf.Workflow.ID, n.ID)
			if billing.begun != "" || len(captured) != 0 || stored.ImageGeneration != nil {
				t.Fatal("invalid reference created a bill or generation")
			}
		})
	}
}
