package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/filedownload"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/publicerr"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestImageDeliveryRecoveryCooldownHonorsCancellation(t *testing.T) {
	for _, failure := range []error{
		fmt.Errorf("download: %w", &filedownload.Error{Code: "authorization", Permanent: true}),
		&filedownload.Error{Code: "busy", RetryAfter: time.Hour},
	} {
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan bool, 1)
		go func() { done <- (&service{}).waitImageDelivery(ctx, 0, failure) }()
		select {
		case <-done:
			cancel()
			t.Fatal("download cooldown was ignored")
		case <-time.After(10 * time.Millisecond):
		}
		cancel()
		select {
		case resumed := <-done:
			if resumed {
				t.Fatal("cancelled delivery restarted download")
			}
		case <-time.After(time.Second):
			t.Fatal("long retry cooldown blocked shutdown")
		}
	}
}

type deliveredImageGenerator struct{ calls *atomic.Int32 }

type retryDeliveryAssetSink struct {
	calls  atomic.Int32
	onSave func()
}

func (s *retryDeliveryAssetSink) SaveAsset(context.Context, string, string, []byte) (string, string, error) {
	if s.onSave != nil {
		s.onSave()
	}
	if s.calls.Add(1) == 1 {
		return "", "", errors.New("temporary local save failure")
	}
	return "as_delivered", "原图.png", nil
}

func (g deliveredImageGenerator) Generate(ctx context.Context, _ imagegen.RequestDTO) (imagegen.MediaDTO, error) {
	g.calls.Add(1)
	source := contract.ImageDeliverySource{Protocol: "xuetianai", Base: "https://images.example.com", URL: "https://cdn.example.com/original.png?token=signed", Credential: "private-download-key"}
	deferred, err := contract.CheckpointImageDelivery(ctx, source)
	if err != nil {
		return imagegen.MediaDTO{}, err
	}
	if !deferred {
		return imagegen.MediaDTO{}, errors.New("durable delivery missing")
	}
	if err = meter.Observe(ctx, meter.Usage{Status: "succeeded", ActualCost: "0.1", Settled: true}); err != nil {
		return imagegen.MediaDTO{}, err
	}
	return imagegen.MediaDTO{Delivery: &source}, nil
}

func deliveryService(t *testing.T) *service {
	t.Helper()
	s := newTestService(t)
	var err error
	s.imageDeliveries, err = repository.NewImageDeliveryStore(context.Background(), t.TempDir(), nil)
	if err != nil {
		t.Fatal(err)
	}
	s.imageDeliveryDelay = time.Millisecond
	s.routes = &routeRegistry{Path: t.TempDir() + "/routes.json", Groups: []modelRoute{{Name: "图片", Kind: "image", Model: "gpt-image-2", Enabled: true, Members: []routeMember{{Provider: "p"}}}}}
	s.imageModels = &imageModelRegistry{managed: []managedImageProvider{{ID: "p", Base: "https://images.example.com", Key: "secret", Enabled: true, Models: []string{"gpt-image-2"}}}}
	s.assets = &imageTestAssets{}
	s.assetSink = &versionAssetSink{}
	t.Cleanup(func() { s.imageDeliveryCancel(); s.imageDeliveryWG.Wait() })
	return s
}

func waitDelivered(t *testing.T, s *service, wf, node string) NodeDTO {
	t.Helper()
	for end := time.Now().Add(3 * time.Second); time.Now().Before(end); {
		n, err := s.ImageGeneration(testWorkflowContext(), wf, node)
		if err == nil && n.ImageGeneration != nil && n.ImageGeneration.Status == "succeeded" {
			return n
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("image delivery did not finish")
	return NodeDTO{}
}

func TestImageDeliveryRetriesSameResultWithoutRegenerationOrRefund(t *testing.T) {
	s := deliveryService(t)
	ctx := testWorkflowContext()
	billing := &recordingBilling{completed: make(chan billingCompletion, 8)}
	s.billing = billing
	sink := &retryDeliveryAssetSink{}
	s.assetSink = sink
	var posts, gets atomic.Int32
	s.imageFactory = func(string, string) (imagegen.Generator, error) { return deliveredImageGenerator{&posts}, nil }
	gate := make(chan struct{})
	started := make(chan struct{}, 1)
	s.imageDownload = func(ctx context.Context, src domain.ImageDeliverySource) (imagegen.MediaDTO, error) {
		if src.URL != "https://cdn.example.com/original.png?token=signed" {
			t.Error("changed original image URL")
		}
		attempt := gets.Add(1)
		if attempt <= 2 {
			return imagegen.MediaDTO{}, context.DeadlineExceeded
		}
		started <- struct{}{}
		select {
		case <-gate:
		case <-ctx.Done():
			return imagegen.MediaDTO{}, ctx.Err()
		}
		return imagegen.MediaDTO{Name: "original.png", Mime: "image/png", Data: []byte("original")}, nil
	}
	wf, _ := s.Create(ctx, "delivery")
	prompt := "图片提示词"
	n := NodeDTO{ID: "image", Title: "原图", Role: roleImage, IO: true, Model: "route-image:gpt-image-2", Image: &ImageConfigDTO{Prompt: &prompt}}
	sink.onSave = func() {
		state, err := s.ImageGeneration(ctx, wf.Workflow.ID, n.ID)
		if err != nil || state.ImageGeneration.Status != "running" || state.ImageGeneration.Progress != 90 || state.ImageGeneration.Phase != "saving" || state.ImageGeneration.ResultAssetID != "" {
			t.Errorf("asset save retry was shown as complete: %+v %v", state.ImageGeneration, err)
		}
	}
	if err := s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "delivery", Nodes: []NodeDTO{n}}); err != nil {
		t.Fatal(err)
	}
	if err := s.GenerateImage(ctx, wf.Workflow.ID, n.ID); err != nil {
		t.Fatal(err)
	}
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("download was not retried")
	}
	now, _ := s.ImageGeneration(ctx, wf.Workflow.ID, n.ID)
	if now.ImageGeneration.Status != "running" || now.ImageGeneration.Phase != "downloading" || now.ImageGeneration.Error != "" || now.ImageGeneration.Progress != 80 || now.ImageGeneration.ProgressKind != "stage" || now.ImageGeneration.Notice != publicerr.ImageMessage("download_failed") || now.ImageGeneration.ResultAssetID != "" {
		t.Fatalf("local timeout marked generation failed: %+v", now.ImageGeneration)
	}
	data, _ := json.Marshal(now)
	if strings.Contains(string(data), "signed") || strings.Contains(string(data), "private-download-key") {
		t.Fatal("private delivery data leaked")
	}
	if err := s.GenerateImage(ctx, wf.Workflow.ID, n.ID); !errors.Is(err, ErrAlreadyRun) {
		t.Fatal("duplicate generation accepted", err)
	}
	close(gate)
	result := waitDelivered(t, s, wf.Workflow.ID, n.ID)
	assertPublishedImageProgress(t, result)
	if posts.Load() != 1 || gets.Load() != 3 || len(result.ImageHistory) != 1 || result.ImageGeneration.Model != n.Model {
		t.Fatalf("regenerated or lost history: %d %d %+v", posts.Load(), gets.Load(), result.ImageHistory)
	}
	if sink.calls.Load() != 2 {
		t.Fatal("asset save was not retried")
	}
	billing.mu.Lock()
	refunds := billing.refundAttempts
	billing.mu.Unlock()
	if refunds != 0 {
		t.Fatal("download interruption refunded successful generation")
	}
	s.imageDeliveryWG.Wait()
	items, _ := s.imageDeliveries.List(ctx)
	if len(items) != 0 {
		t.Fatal("completed checkpoint retained")
	}
	// A cleanup retry or an older worker must not replace the published result
	// with an earlier delivery milestone for the same job.
	s.updateImagePhase(ctx, wf.Workflow.ID, n.ID, result.ImageGeneration.ID, "downloading")
	after, _ := s.ImageGeneration(ctx, wf.Workflow.ID, n.ID)
	assertPublishedImageProgress(t, after)
}

func TestImageDeliveryResumesAfterRestartAndPublishesOnce(t *testing.T) {
	s := deliveryService(t)
	ctx := testWorkflowContext()
	wf, _ := s.Create(ctx, "restart")
	job := "img_resume"
	n := NodeDTO{ID: "image", Title: "原图", Role: roleImage, IO: true, ImageGeneration: &ImageGenerationDTO{ID: job, Status: "running", Phase: "downloading"}}
	// Generation state is server-owned, so seed it through the repository.
	f, _ := s.loadDefinition(ctx, wf.Workflow.ID)
	f.Workflow.Nodes = []NodeDTO{n}
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	r := domain.ImageDelivery{ValidationPolicy: 1, ID: job, OwnerID: 1, WorkflowID: wf.Workflow.ID, NodeID: n.ID, Title: n.Title, Source: domain.ImageDeliverySource{Protocol: "xuetianai", URL: "https://cdn.example.com/original.png"}, Version: ImageVersionDTO{ID: job, Source: "generated", Prompt: "原始提示词"}}
	if err := s.imageDeliveries.Save(ctx, r); err != nil {
		t.Fatal(err)
	}
	started := make(chan struct{}, 1)
	s.imageDownload = func(ctx context.Context, _ domain.ImageDeliverySource) (imagegen.MediaDTO, error) {
		started <- struct{}{}
		<-ctx.Done()
		return imagegen.MediaDTO{}, ctx.Err()
	}
	s.resumeImageDeliveries()
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("no initial download")
	}
	s.imageDeliveryCancel()
	s.imageDeliveryWG.Wait()
	interrupted, err := s.ImageGeneration(ctx, wf.Workflow.ID, n.ID)
	if err != nil || interrupted.ImageGeneration.Status != "running" || interrupted.ImageGeneration.Progress != 80 {
		t.Fatalf("delivery restart changed progress to failed or complete: %+v %v", interrupted.ImageGeneration, err)
	}
	items, _ := s.imageDeliveries.List(ctx)
	if len(items) != 1 {
		t.Fatal("restart lost original download")
	}
	restarted := deliveryService(t)
	restarted.repo = s.repo
	restarted.imageDeliveries = s.imageDeliveries
	var gets atomic.Int32
	restarted.imageDownload = func(context.Context, domain.ImageDeliverySource) (imagegen.MediaDTO, error) {
		gets.Add(1)
		return imagegen.MediaDTO{Name: "original.png", Mime: "image/png", Data: []byte("original")}, nil
	}
	restarted.resumeImageDeliveries()
	result := waitDelivered(t, restarted, wf.Workflow.ID, n.ID)
	assertPublishedImageProgress(t, result)
	restarted.imageDeliveryWG.Wait()
	if gets.Load() != 1 || len(result.ImageHistory) != 1 || result.ImageHistory[0].Prompt != "原始提示词" {
		t.Fatal("resume regenerated or changed snapshot")
	}
	restarted.resumeImageDeliveries()
	restarted.imageDeliveryWG.Wait()
	if gets.Load() != 1 {
		t.Fatal("completed delivery repeated")
	}
}

type persistedDeliveryAssetSink struct {
	path  string
	calls atomic.Int32
}

func (s *persistedDeliveryAssetSink) SaveAsset(_ context.Context, _, _ string, data []byte) (string, string, error) {
	s.calls.Add(1)
	if err := os.WriteFile(s.path, data, 0600); err != nil {
		return "", "", err
	}
	return "as_persisted_original", "已保存的原图.png", nil
}

func TestImageDeliveryKeepsServerOriginalBeforeCanvasPublishAndRestart(t *testing.T) {
	s := deliveryService(t)
	ctx := testWorkflowContext()
	checkpointRoot := t.TempDir()
	var err error
	s.imageDeliveries, err = repository.NewImageDeliveryStore(ctx, checkpointRoot, nil)
	if err != nil {
		t.Fatal(err)
	}
	wf, err := s.Create(ctx, "先保存原图再更新画布")
	if err != nil {
		t.Fatal(err)
	}
	job := "img_saved_before_canvas"
	n := NodeDTO{ID: "image", Title: "场景原图", Role: roleImage, IO: true, ImageGeneration: &ImageGenerationDTO{ID: job, Status: "running", Phase: "downloading"}}
	f, err := s.loadDefinition(ctx, wf.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	f.Workflow.Nodes = []NodeDTO{n}
	if err = s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	r := domain.ImageDelivery{ValidationPolicy: 1, ID: job, OwnerID: 1, WorkflowID: wf.Workflow.ID, NodeID: n.ID, RequestID: "original_request", Title: n.Title, Source: domain.ImageDeliverySource{Protocol: "xuetianai", URL: "https://cdn.example.com/expiring-original.png"}, Version: ImageVersionDTO{ID: job, Source: "generated", Prompt: "原始生成输入"}}
	if err = s.imageDeliveries.Save(ctx, r); err != nil {
		t.Fatal(err)
	}
	originalRepo := s.repo
	// Only the final canvas result write fails; download and asset persistence
	// remain available, independently of whether the browser is open.
	s.repo = failingBillingWorkflowStore{Repository: originalRepo}
	serverFile := filepath.Join(t.TempDir(), "original.png")
	sink := &persistedDeliveryAssetSink{path: serverFile}
	s.assetSink = sink
	originalBytes := []byte("original image bytes retained on the server")
	var downloads atomic.Int32
	s.imageDownload = func(context.Context, domain.ImageDeliverySource) (imagegen.MediaDTO, error) {
		downloads.Add(1)
		return imagegen.MediaDTO{Name: "original.png", Mime: "image/png", Data: originalBytes}, nil
	}
	s.resumeImageDeliveries()
	var saved domain.ImageDelivery
	for end := time.Now().Add(3 * time.Second); time.Now().Before(end); {
		items, e := s.imageDeliveries.List(ctx)
		if e == nil && len(items) == 1 && items[0].Attachment != nil && items[0].Attempts >= 2 {
			saved = items[0]
			break
		}
		time.Sleep(time.Millisecond)
	}
	if saved.Attachment == nil {
		t.Fatal("server asset was not checkpointed before canvas publish")
	}
	state, err := originalRepo.Load(ctx, wf.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	if state.Workflow.Nodes[0].ImageGeneration.Status != "running" || state.Workflow.Nodes[0].ImageGeneration.Progress != 95 || state.Workflow.Nodes[0].ImageGeneration.Phase != "publishing" || state.Workflow.Nodes[0].ImageGeneration.ResultAssetID != "" || len(state.Workflow.Nodes[0].ImageHistory) != 0 {
		t.Fatal("canvas displayed result before durable publish")
	}
	s.imageDeliveryCancel()
	s.imageDeliveryWG.Wait()
	interrupted, err := s.ImageGeneration(ctx, wf.Workflow.ID, n.ID)
	if err != nil || interrupted.ImageGeneration.Status != "running" || interrupted.ImageGeneration.Progress != 95 {
		t.Fatalf("persisted original awaiting canvas was marked interrupted: %+v %v", interrupted.ImageGeneration, err)
	}
	bytes, err := os.ReadFile(serverFile)
	if err != nil || string(bytes) != string(originalBytes) {
		t.Fatal("server original was lost after canvas error", err)
	}
	if downloads.Load() != 1 || sink.calls.Load() != 1 {
		t.Fatal("canvas error repeated remote download or asset save")
	}

	restarted := deliveryService(t)
	restarted.repo = originalRepo
	restarted.imageDeliveries, err = repository.NewImageDeliveryStore(ctx, checkpointRoot, nil)
	if err != nil {
		t.Fatal(err)
	}
	// The upstream result is now unavailable: recovery must use only the already
	// saved local asset and its durable task association.
	restarted.imageDownload = func(context.Context, domain.ImageDeliverySource) (imagegen.MediaDTO, error) {
		t.Error("restart unnecessarily contacted upstream")
		return imagegen.MediaDTO{}, errors.New("upstream image expired")
	}
	restarted.assetSink = sink
	restarted.resumeImageDeliveries()
	result := waitDelivered(t, restarted, wf.Workflow.ID, n.ID)
	assertPublishedImageProgress(t, result)
	restarted.imageDeliveryWG.Wait()
	if result.Attachments[0].AssetID != "as_persisted_original" || result.ImageHistory[0].Prompt != "原始生成输入" || sink.calls.Load() != 1 {
		t.Fatal("restart did not reuse original server asset")
	}
	bytes, err = os.ReadFile(serverFile)
	if err != nil || string(bytes) != string(originalBytes) {
		t.Fatal("recovery changed original bytes", err)
	}
}
