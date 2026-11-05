package app

import (
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/meter"
	"context"
	"encoding/json"
	"reflect"
	"testing"
	"time"
)

type parameterImageGenerator chan imagegen.RequestDTO

func (g parameterImageGenerator) Generate(ctx context.Context, r imagegen.RequestDTO) (imagegen.MediaDTO, error) {
	g <- r
	if err := meter.Report(ctx, "imgtask_params", "succeeded", meter.Billing{Status: "settled", Actual: json.Number("0.03")}, meter.TokenUsage{}); err != nil {
		return imagegen.MediaDTO{}, err
	}
	return imagegen.MediaDTO{Name: "image.png", Mime: "image/png", Data: []byte("image")}, nil
}

func parameterImageService(t *testing.T, protocol, model string) (*service, parameterImageGenerator) {
	t.Helper()
	s := newTestService(t)
	s.routes = &routeRegistry{Groups: []modelRoute{{Name: model, Kind: "image", Model: model, Enabled: true, Members: []routeMember{{Provider: "p"}}}}}
	s.imageModels = &imageModelRegistry{managed: []managedImageProvider{{ID: "p", Base: "https://images.example.com", Key: "secret", Protocol: protocol, UnitPrice: "0.123456", Enabled: true, Models: []string{model}, Prices: map[string]modelPrice{model: {Mode: "per_request", UnitPrice: "0.123456"}}}}}
	s.assets, s.assetSink = &imageTestAssets{}, &versionAssetSink{}
	captured := make(parameterImageGenerator, 1)
	s.imageFactory = func(string, string) (imagegen.Generator, error) { return captured, nil }
	return s, captured
}

func TestImageQualityNewSnapshotsMatchCanonicalRequestPreservingHistoryAndPrice(t *testing.T) {
	for _, protocol := range []string{imagegen.ProtocolTasks, imagegen.ProtocolXuetian} {
		for quality, expected := range map[string]string{"standard": "medium", "hd": "high", "auto": "auto"} {
			t.Run(protocol+"/"+quality, func(t *testing.T) {
				s, captured := parameterImageService(t, protocol, "gpt-image-2")
				ctx := testWorkflowContext()
				wf, _ := s.Create(ctx, "quality snapshot")
				n := imageFixture()
				n.Model = "route-image:gpt-image-2"
				prompt := "生成图片"
				n.Image = &ImageConfigDTO{Prompt: &prompt, Quality: quality, AspectRatio: "16:9", Resolution: "2K"}
				n.ImageHistory[0].Params = &ImageConfigDTO{Quality: quality}
				oldHistory, _ := json.Marshal(n.ImageHistory)
				oldPrices, _ := json.Marshal(s.imageModels.managed[0].Prices)
				if err := s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "quality snapshot", Nodes: []NodeDTO{n}}); err != nil {
					t.Fatal(err)
				}
				if err := s.GenerateImage(ctx, wf.Workflow.ID, n.ID); err != nil {
					t.Fatal(err)
				}
				select {
				case request := <-captured:
					if request.Quality != expected || request.AspectRatio != "16:9" || request.Resolution != "2K" {
						t.Fatal("non-canonical request", request)
					}
				case <-time.After(2 * time.Second):
					t.Fatal("request not submitted")
				}
				var result NodeDTO
				for deadline := time.Now().Add(2 * time.Second); time.Now().Before(deadline); {
					result, _ = s.ImageGeneration(ctx, wf.Workflow.ID, n.ID)
					if result.ImageGeneration != nil && result.ImageGeneration.Status == "succeeded" {
						break
					}
					time.Sleep(time.Millisecond)
				}
				if len(result.ImageHistory) != len(n.ImageHistory)+1 || result.ImageGeneration == nil || result.ImageGeneration.Status != "succeeded" {
					t.Fatal("missing result", result.ImageGeneration)
				}
				newSnapshot := result.ImageHistory[len(n.ImageHistory)].Params
				if newSnapshot == nil || newSnapshot.Quality != expected {
					t.Fatal("history does not match submitted quality", newSnapshot)
				}
				preservedHistory, _ := json.Marshal(result.ImageHistory[:len(n.ImageHistory)])
				newPrices, _ := json.Marshal(s.imageModels.managed[0].Prices)
				if string(oldHistory) != string(preservedHistory) || string(oldPrices) != string(newPrices) || result.ImageGeneration.Usage == nil || result.ImageGeneration.Usage.ActualCost != "0.123456" {
					t.Fatal("quality changed previous history, price configuration, or charge", result.ImageGeneration.Usage)
				}
			})
		}
	}
}

func TestImageParametersRejectBeforeWalletAndRequest(t *testing.T) {
	for _, tc := range []struct{ protocol, quality, ratio string }{
		{imagegen.ProtocolTasks, "unsupported", "16:9"},
		{imagegen.ProtocolXuetian, "low", "16:9"},
		{imagegen.ProtocolXuetian, "medium", "21:9"},
	} {
		s, captured := parameterImageService(t, tc.protocol, "gpt-image-2")
		billing := &recordingBilling{completed: make(chan billingCompletion, 1)}
		s.billing = billing
		ctx := testWorkflowContext()
		wf, _ := s.Create(ctx, "invalid quality")
		prompt := "生成图片"
		n := NodeDTO{ID: "image", Role: roleImage, Model: "route-image:gpt-image-2", Image: &ImageConfigDTO{Prompt: &prompt, Quality: tc.quality, AspectRatio: tc.ratio}}
		if err := s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "invalid quality", Nodes: []NodeDTO{n}}); err != nil {
			t.Fatal(err)
		}
		if err := s.GenerateImage(ctx, wf.Workflow.ID, n.ID); err == nil {
			t.Fatal("invalid parameters accepted", tc)
		}
		stored, _ := s.ImageGeneration(ctx, wf.Workflow.ID, n.ID)
		if billing.begun != "" || stored.ImageGeneration != nil || len(captured) != 0 || stored.Image.Quality != tc.quality {
			t.Fatal("invalid parameters charged, submitted, or modified")
		}
	}
}

func TestMixedImageProtocolsPublishSafeCanonicalChoices(t *testing.T) {
	s, _ := parameterImageService(t, imagegen.ProtocolTasks, "gpt-image-2")
	s.routes.Groups[0].Members = append(s.routes.Groups[0].Members, routeMember{Provider: "sync"})
	p := s.imageModels.managed[0]
	p.ID, p.Protocol = "sync", imagegen.ProtocolXuetian
	s.imageModels.managed = append(s.imageModels.managed, p)
	list, err := s.ImageModels(testWorkflowContext())
	if err != nil || len(list.List) != 1 {
		t.Fatal(err)
	}
	c := list.List[0].Capabilities
	if c == nil || !reflect.DeepEqual(c.Qualities, []string{"auto", "medium", "high"}) || len(c.AspectRatios) != 7 || c.DefaultQuality != "auto" {
		t.Fatal("unsafe mixed-protocol options", c)
	}
}
