package app

import (
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"bytes"
	"context"
	"errors"
	"testing"
	"time"
)

type testImageGenerator struct{ wait chan struct{} }

func (g testImageGenerator) Generate(ctx context.Context, r imagegen.RequestDTO) (imagegen.MediaDTO, error) {
	select {
	case <-g.wait:
	case <-ctx.Done():
		return imagegen.MediaDTO{}, ctx.Err()
	}
	return imagegen.MediaDTO{Name: "成品.png", Mime: "image/png", Data: []byte("result")}, nil
}
func TestGeneratedImageHistoryAndDuplicateProtection(t *testing.T) {
	s := newTestService(t)
	s.routes = &routeRegistry{Groups: []modelRoute{{Name: "测试模型", Kind: "image", Model: "gpt-image-2", Enabled: true, Members: []routeMember{{Provider: "p"}}}}}
	ctx := testWorkflowContext()
	s.assets = &imageTestAssets{}
	sink := &imageNameSink{requested: make(chan string, 1)}
	s.assetSink = sink
	gate := make(chan struct{})
	s.imageFactory = func(string, string) (imagegen.Generator, error) { return testImageGenerator{gate}, nil }
	s.imageModels = &imageModelRegistry{managed: []managedImageProvider{{ID: "p", Base: "https://images.example.com", Key: "secret", Enabled: true, Models: []string{"gpt-image-2"}}}}
	detail, _ := s.Create(ctx, "image")
	n := imageFixture()
	n.Title = "云天宗山门"
	n.Model = "managed-image:p:gpt-image-2"
	prompt := "生成图片"
	n.Image = &ImageConfigDTO{Prompt: &prompt}
	if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "image", Nodes: []NodeDTO{n}}); err != nil {
		t.Fatal(err)
	}
	if err := s.GenerateImage(ctx, detail.Workflow.ID, n.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.GenerateImage(ctx, detail.Workflow.ID, n.ID); !errors.Is(err, ErrAlreadyRun) {
		t.Fatal("duplicate allowed", err)
	}
	close(gate)
	var result NodeDTO
	for deadline := time.Now().Add(time.Second); time.Now().Before(deadline); {
		result, _ = s.ImageGeneration(ctx, detail.Workflow.ID, n.ID)
		if result.ImageGeneration.Status == "succeeded" {
			break
		}
		time.Sleep(time.Millisecond)
	}
	if result.ImageGeneration.Status != "succeeded" || len(result.ImageHistory) != 3 || result.ImageCurrentID == n.ImageCurrentID {
		t.Fatalf("missing generated history: %+v", result.ImageGeneration)
	}
	select {
	case name := <-sink.requested:
		if name != "云天宗山门.png" {
			t.Fatalf("provider name used instead of task title: %q", name)
		}
	default:
		t.Fatal("asset not saved")
	}
	attachment := result.ImageHistory[len(result.ImageHistory)-1].Attachment
	if attachment.Name != "云天宗山门 (2).png" || attachment.AssetID != "as_renamed" {
		t.Fatalf("history does not use actual asset name: %+v", attachment)
	}
	if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "stale", Nodes: []NodeDTO{n}}); err != nil {
		t.Fatal(err)
	}
	saved, _ := s.ImageGeneration(ctx, detail.Workflow.ID, n.ID)
	if len(saved.ImageHistory) != 3 || saved.ImageCurrentID != result.ImageCurrentID {
		t.Fatal("stale autosave lost output")
	}
	if _, err := s.ImageGeneration(context.Background(), detail.Workflow.ID, n.ID); err == nil {
		t.Fatal("unauthenticated access")
	}
}

func TestImageGenerationAllowsDifferentNodesConcurrently(t *testing.T) {
	s := newTestService(t)
	s.routes = &routeRegistry{Groups: []modelRoute{{Name: "测试模型", Kind: "image", Model: "gpt-image-2", Enabled: true, Members: []routeMember{{Provider: "p"}}}}}
	ctx := testWorkflowContext()
	s.assets = &imageTestAssets{}
	s.assetSink = &versionAssetSink{}
	gate := make(chan struct{})
	s.imageFactory = func(string, string) (imagegen.Generator, error) { return testImageGenerator{gate}, nil }
	s.imageModels = &imageModelRegistry{managed: []managedImageProvider{{ID: "p", Base: "https://images.example.com", Key: "secret", Enabled: true, Models: []string{"gpt-image-2"}}}}
	detail, _ := s.Create(ctx, "并发图片")
	first := imageFixture()
	first.ID = "first"
	first.Model = "managed-image:p:gpt-image-2"
	firstPrompt := "生成第一张图片"
	first.Image = &ImageConfigDTO{Prompt: &firstPrompt}
	second := imageFixture()
	second.ID = "second"
	second.Model = "managed-image:p:gpt-image-2"
	secondPrompt := "生成第二张图片"
	second.Image = &ImageConfigDTO{Prompt: &secondPrompt}
	if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "并发图片", Nodes: []NodeDTO{first, second}}); err != nil {
		t.Fatal(err)
	}
	if err := s.GenerateImage(ctx, detail.Workflow.ID, first.ID); err != nil {
		t.Fatalf("first image rejected: %v", err)
	}
	if err := s.GenerateImage(ctx, detail.Workflow.ID, second.ID); err != nil {
		t.Fatalf("second image rejected while first is running: %v", err)
	}
	if err := s.GenerateImage(ctx, detail.Workflow.ID, first.ID); !errors.Is(err, ErrAlreadyRun) {
		t.Fatalf("duplicate generation on one node was allowed: %v", err)
	}
	close(gate)
	for _, nodeID := range []string{first.ID, second.ID} {
		deadline := time.Now().Add(time.Second)
		for time.Now().Before(deadline) {
			node, _ := s.ImageGeneration(ctx, detail.Workflow.ID, nodeID)
			if node.ImageGeneration != nil && node.ImageGeneration.Status == "succeeded" {
				break
			}
			time.Sleep(time.Millisecond)
		}
		node, _ := s.ImageGeneration(ctx, detail.Workflow.ID, nodeID)
		if node.ImageGeneration == nil || node.ImageGeneration.Status != "succeeded" {
			t.Fatalf("node %s did not finish: %+v", nodeID, node.ImageGeneration)
		}
	}
}

type captureImageGenerator chan imagegen.RequestDTO

func (g captureImageGenerator) Generate(_ context.Context, r imagegen.RequestDTO) (imagegen.MediaDTO, error) {
	g <- r
	return imagegen.MediaDTO{Name: "结果.png", Mime: "image/png", Data: []byte("image")}, nil
}
func TestImageGenerationConsumesConnectedCurrentImage(t *testing.T) {
	s := newTestService(t)
	s.routes = &routeRegistry{Groups: []modelRoute{{Name: "测试模型", Kind: "image", Model: "gpt-image-2", Enabled: true, Members: []routeMember{{Provider: "p"}}}}}
	ctx := testWorkflowContext()
	assets := newReferenceContractAssets(t)
	assets.files["a"], assets.files["b"] = assets.files["connected-old"], assets.files["connected-current"]
	s.assets = assets
	s.assetSink = &versionAssetSink{}
	captured := make(captureImageGenerator, 1)
	s.imageFactory = func(string, string) (imagegen.Generator, error) { return captured, nil }
	s.imageModels = &imageModelRegistry{managed: []managedImageProvider{{ID: "p", Base: "https://images.example.com", Key: "test", Enabled: true, Models: []string{"gpt-image-2"}}}}
	detail, _ := s.Create(ctx, "连线参考")
	source := imageFixture()
	source.ID = "source"
	prompt := "{{图片:source:旧图.png}}"
	target := NodeDTO{ID: "target", Role: roleImage, IO: true, Model: "managed-image:p:gpt-image-2", Image: &ImageConfigDTO{Prompt: &prompt}}
	if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "连线参考", Nodes: []NodeDTO{source, target}, Edges: []EdgeDTO{{From: "source", To: "target"}}}); err != nil {
		t.Fatal(err)
	}
	if err := s.GenerateImage(ctx, detail.Workflow.ID, "target"); err != nil {
		t.Fatal(err)
	}
	select {
	case req := <-captured:
		if req.Prompt != "第1张参考图" || len(req.References) != 1 || req.References[0].Name != source.Title+".png" || !bytes.Equal(req.References[0].Data, assets.files["b"]) {
			t.Fatalf("wrong current reference: %+v", req.References)
		}
	case <-time.After(time.Second):
		t.Fatal("no generation")
	}
	for end := time.Now().Add(time.Second); time.Now().Before(end); {
		node, _ := s.ImageGeneration(ctx, detail.Workflow.ID, "target")
		if node.ImageGeneration.Status == "succeeded" {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("generation unfinished")
}

// Simulate a collision resolved by the asset library.
type imageNameSink struct{ requested chan string }

func (s *imageNameSink) SaveAsset(_ context.Context, _, name string, _ []byte) (string, string, error) {
	s.requested <- name
	return "as_renamed", "云天宗山门 (2).png", nil
}
